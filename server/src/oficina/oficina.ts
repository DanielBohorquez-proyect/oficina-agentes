/**
 * La oficina: chat, permisos con botones, encargos del Coordinador, modelo y
 * «guardar y empezar limpio». Todo sobre el Claude Code interactivo de siempre:
 * se lee su transcripción, se escribe en su terminal, y sus permisos y preguntas
 * llegan por ganchos HTTP que solo existen en esa sesión (`--settings`).
 */

import * as crypto from 'crypto';
import type { FastifyInstance } from 'fastify';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { isRecord } from '../../../core/src/isRecord.js';
import {
  type EstadoAgente,
  MODELOS,
  type Pendiente,
  type PreguntaAgente,
} from '../../../core/src/oficina.js';
import type { AgentStateStore } from '../agentStateStore.js';
import { MESSAGE_SUBMIT_DELAY_MS, PIXEL_AGENTS_DIR } from '../constants.js';
import { canonicalJson } from '../mcp/canonicalJson.js';
import { pause } from '../pause.js';
import { type AgentTerminals, typeInto } from '../terminal/agentTerminals.js';
import type { AgentState } from '../types.js';
import { bearerTokenValid } from '../wsAuth.js';
import { cambioDe, Conversacion, describirAccion } from './conversacion.js';
import {
  BLOQUES,
  carpetaDelicada,
  clave,
  edicionLibre,
  estadoReglas,
  guardarConfig,
  leerConfig,
  motivoDelicado,
  permisosDeSesion,
  reglaParaClaude,
  reglaSiempre,
  tocaLaOficina,
} from './reglas.js';

const RUTA_GANCHO = '/api/oficina/gancho';
const CADA_MS = 400;
/** Lo que tarda el proceso en soltar su conversación al cerrarse. */
const ESPERA_CIERRE_MS = 800;
const ESPERA_ARRANQUE_MS = 60_000;
/** Un permiso puede esperar un día entero; después sigue el diálogo de la terminal. */
const ESPERA_GANCHO_S = 86_400;
const MAX_CUERPO = 20_000_000;
const ESFUERZO = /^(low|medium|high|xhigh)$/;

/** Lo que se añade a las instrucciones de cada agente abierto aquí. */
const INSTRUCCIONES = `El usuario te habla desde una oficina visual con un chat, a veces dictando por voz. Responde en español claro y breve, sin tecnicismos innecesarios.
Cuando termines un trabajo que haya cambiado algo, cierra con dos líneas: «**Hecho:** …» y «**Falta:** …» (o «nada»).
Acaba siempre tu último mensaje de cada turno con una línea aparte <siguiente>…</siguiente>: la respuesta breve y concreta que el usuario te daría con más probabilidad para seguir, escrita como si la escribiera él (por ejemplo: <siguiente>Sí, usa la opción 2 y sigue con el formulario</siguiente>). Que nunca apruebe por su cuenta borrar, enviar, publicar o pagar. El usuario no ve la etiqueta: no la menciones.`;

export const TEXTO_GUARDAR =
  'Antes de empezar un chat nuevo: guarda en el archivo de estado del proyecto lo hecho, lo que falta, las decisiones y el siguiente paso, breve y sin duplicar. No empieces nada más.';

type Respuesta = Record<string, unknown>;
interface Esperando {
  pendiente: Pendiente;
  entrada: Record<string, unknown>;
  herramienta: string;
  contestar(r: Respuesta): void;
}
interface Sesion {
  token: string;
  /** La carpeta en la que se abrió: un `cd` posterior no la cambia. */
  cwd: string;
  archivos: string[];
}

export interface PiezasOficina {
  store: AgentStateStore;
  terminals: AgentTerminals;
  /** Abre un agente en una carpeta (o retoma una conversación suya). */
  abrir(p: {
    carpeta: string;
    modelo?: string;
    sesion?: string;
  }): Promise<{ ok: true; id: number } | { ok: false; reason: string }>;
  cerrar(id: number): void;
  /** Las carpetas de los agentes, con su nombre. */
  carpetas(): Array<{ name: string; path: string }>;
}

const permiso = (evento: string, resto: Respuesta): Respuesta => ({
  hookSpecificOutput: { hookEventName: evento, ...resto },
});
const texto = (v: unknown): string => (typeof v === 'string' ? v : '');

export class Oficina {
  private endpoint: string | null = null;
  private readonly dir: string;
  private readonly sesiones = new Map<number, Sesion>();
  private readonly esperando = new Map<string, Esperando>();
  private readonly charlas = new Map<number, Conversacion>();
  private readonly estados = new Map<number, EstadoAgente>();
  /** Encargos que el usuario acaba de aprobar, de un solo uso. */
  private readonly vistosBuenos = new Map<number, string[]>();
  private readonly escribiendo = new Map<number, Promise<unknown>>();
  /** Esfuerzo pedido para el próximo agente que se abra en una carpeta. */
  private readonly esfuerzoAlAbrir = new Map<string, string>();
  /** Modelo pedido al abrir cada agente: la conversación no lo dice hasta que contesta.
   *  shortcut: no se entera de un `/model` escrito en la terminal; leer la barra de estado si se usa. */
  private readonly modeloPedido = new Map<number, string>();
  private readonly reloj: NodeJS.Timeout;

  constructor(private readonly p: PiezasOficina) {
    this.dir = path.join(
      os.homedir(),
      PIXEL_AGENTS_DIR,
      'oficina',
      `${String(process.pid)}-${crypto.randomBytes(4).toString('hex')}`,
    );
    p.store.on('agentRemoved', this.alIrse);
    p.store.on('broadcast', this.alDifundir);
    this.reloj = setInterval(() => this.leerCharlas(), CADA_MS);
    this.reloj.unref();
  }

  setEndpoint(url: string): void {
    this.endpoint = url;
  }

  dispose(): void {
    clearInterval(this.reloj);
    this.p.store.off('agentRemoved', this.alIrse);
    this.p.store.off('broadcast', this.alDifundir);
    for (const e of [...this.esperando.values()]) e.contestar({});
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  // ── Abrir ───────────────────────────────────────────────────

  esCoordinador(cwd: string): boolean {
    const { coordinador } = leerConfig();
    return coordinador !== undefined && clave(coordinador) === clave(cwd);
  }

  /** Por qué no se abre un agente en una carpeta, o null. */
  motivoNoAbrir(carpeta: string): string | null {
    return carpetaDelicada(carpeta, leerConfig())
      ? 'Ahí no se abren agentes: es la carpeta de un cliente y no tiene guardias. Se trabaja desde la carpeta del agente.'
      : null;
  }

  /** Los archivos con los que arranca un agente: sus ganchos y permisos, y sus instrucciones. */
  sesionPara(
    agentId: number,
    cwd: string,
  ): { ajustes: string; instrucciones: string; esfuerzo?: string } | null {
    if (!this.endpoint) return null;
    this.olvidarSesion(agentId);
    const token = crypto.randomBytes(32).toString('base64url');
    const gancho = (matcher: string, cerrar = false) => [
      {
        matcher,
        hooks: [
          {
            type: 'http',
            url: `${this.endpoint ?? ''}${RUTA_GANCHO}/${String(agentId)}`,
            headers: { Authorization: `Bearer ${token}` },
            timeout: ESPERA_GANCHO_S,
            // Si la oficina no contesta, la herramienta no se ejecuta.
            ...(cerrar ? { onFailure: 'block' } : {}),
          },
        ],
      },
    ];
    const esfuerzo = this.esfuerzoAlAbrir.get(clave(cwd));
    const ajustes = {
      permissions: permisosDeSesion(
        leerConfig(),
        cwd,
        this.p.carpetas().map((d) => d.path),
        this.esCoordinador(cwd),
      ),
      hooks: {
        PreToolUse: gancho(
          'AskUserQuestion|Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell|Read|mcp__.*',
          true,
        ),
        PermissionRequest: gancho(''),
        UserPromptSubmit: gancho(''),
        Stop: gancho(''),
      },
    };
    const base = path.join(this.dir, `agente-${String(agentId)}-${token.slice(0, 6)}`);
    const archivos = [`${base}.json`, `${base}.txt`];
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(archivos[0], JSON.stringify(ajustes, null, 2), { mode: 0o600 });
    fs.writeFileSync(archivos[1], INSTRUCCIONES, { mode: 0o600 });
    this.sesiones.set(agentId, { token, cwd, archivos });
    if (esfuerzo) this.estado(agentId).esfuerzo = esfuerzo;
    return { ajustes: archivos[0], instrucciones: archivos[1], esfuerzo };
  }

  async abrir(p: {
    carpeta: string;
    texto?: string;
    modelo?: string;
    esfuerzo?: string;
    sesion?: string;
  }): Promise<{ ok: true; id: number } | { ok: false; reason: string }> {
    const no = this.motivoNoAbrir(p.carpeta);
    if (no) return { ok: false, reason: no };
    if (p.esfuerzo && ESFUERZO.test(p.esfuerzo)) {
      this.esfuerzoAlAbrir.set(clave(p.carpeta), p.esfuerzo);
    }
    const abierto = await this.p.abrir({ carpeta: p.carpeta, modelo: p.modelo, sesion: p.sesion });
    if (abierto.ok && p.modelo) this.modeloPedido.set(abierto.id, p.modelo);
    if (abierto.ok && p.texto?.trim()) void this.escribir(abierto.id, p.texto);
    return abierto;
  }

  /**
   * Cambia modelo o esfuerzo cerrando el agente y retomando su conversación.
   * Escribir `/model` o `/effort` los guardaría como predeterminados en los
   * ajustes globales del usuario; las opciones de arranque valen solo aquí.
   */
  private async cambiarMotor(
    id: number,
    pedido: { modelo?: string; esfuerzo?: string },
  ): ReturnType<Oficina['abrir']> {
    const agente = this.p.store.get(id);
    const carpeta = this.sesiones.get(id)?.cwd;
    if (!agente || !carpeta) return { ok: false, reason: 'Este agente no se abrió aquí.' };
    if (this.estados.get(id)?.limpiando || this.pendientesDe(id).length > 0) {
      return { ok: false, reason: 'Está a medias. Cámbialo cuando termine.' };
    }
    const c = this.charla(id, agente);
    c.leer();
    const sesion = c.elementos.length > 0 ? path.basename(c.archivo, '.jsonl') : undefined;
    const modelo =
      pedido.modelo ??
      this.modeloPedido.get(id) ??
      MODELOS.find((x) => c.modelo?.includes(x.id))?.id;
    const esfuerzo = pedido.esfuerzo ?? this.estado(id).esfuerzo;
    this.p.cerrar(id);
    await pause(ESPERA_CIERRE_MS);
    return this.abrir({ carpeta, modelo, esfuerzo, sesion });
  }

  // ── Encargos del Coordinador ────────────────────────────────

  /** Gasta el visto bueno que el usuario dio a este encargo exacto. */
  usarVistoBueno(agentId: number, encargo: Record<string, unknown>): boolean {
    const lista = this.vistosBuenos.get(agentId) ?? [];
    const i = lista.indexOf(canonicalJson(encargo));
    if (i === -1) return false;
    lista.splice(i, 1);
    return true;
  }

  async pasarEncargo(
    de: number,
    agente: string,
    encargo: string,
  ): Promise<{ ok: true; id: number; nuevo: boolean } | { ok: false; reason: string }> {
    const origen = this.p.store.get(de);
    const carpetas = this.p.carpetas();
    const destino = carpetas.find((d) => d.name.toLowerCase() === agente.trim().toLowerCase());
    if (!destino || (origen?.cwd && clave(origen.cwd) === clave(destino.path))) {
      const otros = carpetas.filter((d) => !origen?.cwd || clave(d.path) !== clave(origen.cwd));
      return { ok: false, reason: `Agentes disponibles: ${otros.map((d) => d.name).join(', ')}.` };
    }
    const abierto = [...this.p.store.entries()].find(
      ([id, a]) => this.p.terminals.has(id) && a.cwd && clave(a.cwd) === clave(destino.path),
    );
    if (!abierto) {
      const r = await this.abrir({ carpeta: destino.path, texto: encargo });
      return r.ok ? { ...r, nuevo: true } : r;
    }
    if (this.pendientesDe(abierto[0]).length > 0) {
      return {
        ok: false,
        reason: `${destino.name} está esperando una respuesta del usuario. Inténtalo cuando la tenga.`,
      };
    }
    void this.escribir(abierto[0], encargo);
    return { ok: true, id: abierto[0], nuevo: false };
  }

  // ── Escribir en la terminal ─────────────────────────────────

  /** Escribe como si lo tecleara el usuario. Espera a que Claude esté listo. */
  escribir(agentId: number, mensaje: string): Promise<void> {
    const turno = (this.escribiendo.get(agentId) ?? Promise.resolve())
      .then(() => this.teclear(agentId, mensaje))
      .catch((err: unknown) => this.avisar(agentId, `No he podido escribirle: ${String(err)}`));
    this.escribiendo.set(agentId, turno);
    return turno;
  }

  private async teclear(agentId: number, mensaje: string): Promise<void> {
    const limite = Date.now() + ESPERA_ARRANQUE_MS;
    let avisado = false;
    for (;;) {
      const pantalla = await this.p.terminals.screen(agentId);
      if (!pantalla) throw new Error('su terminal se ha cerrado');
      const previo = /trust this folder|do you trust|resume from summary/i.test(pantalla.text);
      if (pantalla.bracketedPaste && !previo) {
        if (avisado) this.avisar(agentId, undefined);
        const escribir = (b: string) => this.p.terminals.write(agentId, b);
        await typeInto(escribir, { text: mensaje }, pantalla);
        await pause(MESSAGE_SUBMIT_DELAY_MS);
        await typeInto(escribir, { keys: ['enter'] }, pantalla);
        return;
      }
      if (previo && !avisado) {
        avisado = true;
        this.avisar(agentId, 'Claude pregunta algo antes de empezar. Contéstale en la terminal.');
      }
      if (Date.now() > limite && !previo) throw new Error('no ha terminado de arrancar');
      await pause(300);
    }
  }

  // ── Estado ──────────────────────────────────────────────────

  private estado(agentId: number): EstadoAgente {
    let e = this.estados.get(agentId);
    if (!e) this.estados.set(agentId, (e = { agentId, terminado: false }));
    return e;
  }

  private cambiar(agentId: number, cambio: Partial<EstadoAgente>): void {
    const e = this.estado(agentId);
    const nuevo = { ...e, ...cambio };
    if (canonicalJson(nuevo) === canonicalJson(e)) return;
    this.estados.set(agentId, nuevo);
    if (this.p.store.has(agentId)) this.difundir({ type: 'oficinaEstado', estado: nuevo });
  }

  private avisar(agentId: number, aviso: string | undefined): void {
    this.cambiar(agentId, { aviso });
  }

  private difundir(m: Record<string, unknown>): void {
    this.p.store.broadcast(m);
  }

  private readonly alDifundir = (m: Record<string, unknown>): void => {
    if (m.type !== 'agentStatus' || typeof m.id !== 'number') return;
    if (m.status === 'waiting' && m.awaitingInput !== true) this.cambiar(m.id, { terminado: true });
    else if (m.status === 'active') this.cambiar(m.id, { terminado: false });
  };

  private readonly alIrse = (id: number): void => {
    this.olvidarSesion(id);
    this.charlas.delete(id);
    this.estados.delete(id);
    this.vistosBuenos.delete(id);
    this.modeloPedido.delete(id);
    this.escribiendo.delete(id);
    for (const e of this.pendientesDe(id)) e.contestar({});
  };

  private olvidarSesion(id: number): void {
    for (const f of this.sesiones.get(id)?.archivos ?? []) fs.rmSync(f, { force: true });
    this.sesiones.delete(id);
  }

  // ── Conversación ────────────────────────────────────────────

  private charla(id: number, agente: AgentState): Conversacion {
    let c = this.charlas.get(id);
    if (!c || c.archivo !== agente.jsonlFile) {
      const cambiada = c !== undefined;
      this.charlas.set(id, (c = new Conversacion(agente.jsonlFile)));
      if (cambiada) this.difundir({ type: 'oficinaChat', agentId: id, desde: 0, elementos: [] });
    }
    return c;
  }

  private leerCharlas(): void {
    for (const [id, agente] of this.p.store.entries()) {
      const c = this.charla(id, agente);
      const desde = c.leer();
      if (desde === null) continue;
      this.difundir({
        type: 'oficinaChat',
        agentId: id,
        desde,
        elementos: c.elementos.slice(desde),
      });
      this.cambiar(id, { modelo: this.modeloPedido.get(id) ?? c.modelo, siguiente: c.siguiente });
    }
  }

  // ── Ganchos ─────────────────────────────────────────────────

  registrarRutas(app: FastifyInstance): void {
    app.post<{ Params: { id: string }; Body: unknown }>(
      `${RUTA_GANCHO}/:id`,
      { bodyLimit: MAX_CUERPO },
      async (request, reply) => {
        const id = Number(request.params.id);
        const sesion = this.sesiones.get(id);
        if (!sesion || !bearerTokenValid(request.headers.authorization, sesion.token)) {
          return reply.code(401).send({});
        }
        const evento = isRecord(request.body) ? request.body : {};
        const cancelar = new AbortController();
        reply.raw.on('close', () => cancelar.abort());
        return reply.send(await this.gancho(id, evento, cancelar.signal));
      },
    );
  }

  /** Lo que se contesta a un gancho de Claude. `{}` = que siga su curso. */
  async gancho(
    id: number,
    evento: Record<string, unknown>,
    cancelado: AbortSignal,
  ): Promise<Respuesta> {
    const herramienta = texto(evento.tool_name);
    const entrada = isRecord(evento.tool_input) ? evento.tool_input : {};
    // Las órdenes corren donde la sesión esté ahora; las ediciones se miden contra su carpeta.
    const cwd =
      (/^(Bash|PowerShell)$/.test(herramienta) ? texto(evento.cwd) : this.sesiones.get(id)?.cwd) ||
      texto(evento.cwd);
    switch (evento.hook_event_name) {
      case 'UserPromptSubmit': {
        const limpiando = texto(evento.prompt).trim() === TEXTO_GUARDAR;
        this.cambiar(id, { terminado: false, siguiente: undefined, aviso: undefined, limpiando });
        return {};
      }
      case 'Stop':
        // Un permiso que siguiera abierto ya no tiene sentido: el turno acabó.
        for (const e of this.pendientesDe(id)) e.contestar({});
        if (this.estado(id).limpiando) void this.empezarLimpio(id);
        return {};
      case 'PreToolUse':
        return this.antesDeUsar(id, herramienta, entrada, cwd, cancelado);
      case 'PermissionRequest':
        if (herramienta === 'AskUserQuestion') return {};
        return this.preguntar(id, this.pendienteDe(id, herramienta, entrada, evento, cwd), {
          entrada,
          herramienta,
          cancelado,
        });
      default:
        return {};
    }
  }

  private async antesDeUsar(
    id: number,
    herramienta: string,
    entrada: Record<string, unknown>,
    cwd: string,
    cancelado: AbortSignal,
  ): Promise<Respuesta> {
    if (herramienta === 'AskUserQuestion') {
      const preguntas = Array.isArray(entrada.questions)
        ? (entrada.questions.filter(isRecord) as unknown as PreguntaAgente[])
        : [];
      if (preguntas.length === 0) return {};
      return this.preguntar(
        id,
        {
          id: crypto.randomUUID(),
          agentId: id,
          tipo: 'pregunta',
          titulo: preguntas[0].question,
          preguntas,
        },
        { entrada, herramienta, cancelado },
      );
    }
    if (/^(Bash|PowerShell)$/.test(herramienta) && tocaLaOficina(texto(entrada.command))) {
      return permiso('PreToolUse', {
        permissionDecision: 'deny',
        permissionDecisionReason:
          'Los archivos internos de la oficina no se tocan desde un agente. Pídeselo al usuario.',
      });
    }
    const config = leerConfig();
    const motivo = motivoDelicado(herramienta, entrada, cwd, config);
    const ruta = texto(entrada.file_path);
    if (/^(Edit|Write|MultiEdit)$/.test(herramienta) && (await edicionLibre(ruta, cwd, config))) {
      return permiso('PreToolUse', {
        permissionDecision: 'allow',
        permissionDecisionReason: 'Archivo ya guardado en Git',
      });
    }
    return motivo
      ? permiso('PreToolUse', { permissionDecision: 'ask', permissionDecisionReason: motivo })
      : {};
  }

  private pendienteDe(
    id: number,
    herramienta: string,
    entrada: Record<string, unknown>,
    evento: Record<string, unknown>,
    cwd: string,
  ): Pendiente {
    if (herramienta === 'ExitPlanMode') {
      return {
        id: crypto.randomUUID(),
        agentId: id,
        tipo: 'plan',
        titulo: '¿Sigo con este plan?',
        detalle: texto(entrada.plan),
      };
    }
    const accion = describirAccion(herramienta, entrada);
    const encargo = /^mcp__.+__pasar_encargo$/.test(herramienta);
    const delicado = motivoDelicado(herramienta, entrada, cwd, leerConfig()) ?? undefined;
    return {
      id: crypto.randomUUID(),
      agentId: id,
      tipo: 'permiso',
      titulo: encargo ? `Pasar un encargo a ${texto(entrada.agente)}` : accion.titulo,
      detalle: encargo ? texto(entrada.encargo) : accion.detalle,
      cambio: cambioDe(herramienta, entrada),
      delicado,
      regla: delicado
        ? undefined
        : reglaSiempre(herramienta, entrada, evento.permission_suggestions, cwd),
    };
  }

  private preguntar(
    agentId: number,
    pendiente: Pendiente,
    p: { entrada: Record<string, unknown>; herramienta: string; cancelado: AbortSignal },
  ): Promise<Respuesta> {
    return new Promise((resolver) => {
      const contestar = (r: Respuesta): void => {
        if (!this.esperando.delete(pendiente.id)) return;
        this.difundirPendientes();
        resolver(r);
      };
      this.esperando.set(pendiente.id, {
        pendiente,
        entrada: p.entrada,
        herramienta: p.herramienta,
        contestar,
      });
      // Contestado en la terminal, o interrumpido: Claude corta la petición.
      p.cancelado.addEventListener('abort', () => contestar({}));
      if (p.cancelado.aborted) contestar({});
      else {
        this.cambiar(agentId, { terminado: false });
        this.difundirPendientes();
      }
    });
  }

  private pendientesDe(agentId: number): Esperando[] {
    return [...this.esperando.values()].filter((e) => e.pendiente.agentId === agentId);
  }

  private difundirPendientes(): void {
    this.difundir(this.mensajePendientes());
  }
  private mensajePendientes(): Record<string, unknown> {
    return {
      type: 'oficinaPendientes',
      pendientes: [...this.esperando.values()].map((e) => e.pendiente),
    };
  }

  /** La respuesta del usuario a algo pendiente. */
  responder(
    id: string,
    r: { accion: string; texto?: string; respuestas?: Record<string, string> },
  ): void {
    const e = this.esperando.get(id);
    if (!e) return;
    const { pendiente, entrada } = e;
    if (pendiente.tipo === 'pregunta') {
      const answers = Object.fromEntries(
        (pendiente.preguntas ?? []).map((q) => [
          q.question,
          r.respuestas?.[q.question] ?? r.texto ?? 'Sin respuesta',
        ]),
      );
      e.contestar(
        permiso('PreToolUse', {
          permissionDecision: 'allow',
          updatedInput: { ...entrada, answers },
        }),
      );
      return;
    }
    const decision = (d: Respuesta): void =>
      e.contestar(permiso('PermissionRequest', { decision: d }));
    if (r.accion === 'si') {
      if (/^mcp__.+__pasar_encargo$/.test(e.herramienta)) {
        const lista = this.vistosBuenos.get(pendiente.agentId) ?? [];
        lista.push(canonicalJson(entrada));
        this.vistosBuenos.set(pendiente.agentId, lista);
      }
      decision({ behavior: 'allow' });
    } else if (r.accion === 'siempre' && pendiente.regla) {
      this.guardarRegla(pendiente.agentId, pendiente.regla);
      decision({
        behavior: 'allow',
        updatedPermissions: [
          {
            type: 'addRules',
            rules: [reglaParaClaude(pendiente.regla)],
            behavior: 'allow',
            destination: 'session',
          },
        ],
      });
    } else {
      const motivo = r.texto?.trim();
      decision({
        behavior: 'deny',
        message:
          r.accion === 'sencillo'
            ? 'Antes de decidir, el usuario quiere entenderlo: explícale en dos frases sencillas qué hace esto, para qué y qué riesgo tiene. Después vuelve a pedir permiso.'
            : motivo
              ? `El usuario dice que no, y añade: ${motivo}`
              : 'El usuario dice que no. No lo intentes por otra vía: pregúntale cómo seguir.',
      });
    }
  }

  // ── Reglas ──────────────────────────────────────────────────

  private guardarRegla(agentId: number, regla: string): void {
    const carpeta = this.sesiones.get(agentId)?.cwd;
    if (!carpeta) return;
    const c = leerConfig();
    if (!c.siempre.some((r) => r.regla === regla && clave(r.carpeta) === clave(carpeta))) {
      c.siempre.push({ regla, carpeta, fecha: new Date().toISOString().slice(0, 10) });
      guardarConfig(c);
    }
    this.difundirReglas();
  }

  private difundirReglas(): void {
    this.difundir({ type: 'oficinaReglas', reglas: estadoReglas(leerConfig()) });
  }

  // ── Guardar y empezar limpio ────────────────────────────────

  private async empezarLimpio(id: number): Promise<void> {
    this.cambiar(id, { limpiando: false, siguiente: undefined });
    await pause(600);
    await this.escribir(id, '/clear');
  }

  // ── Mensajes de la pantalla ─────────────────────────────────

  /** Lo que recibe una pantalla con permiso al conectar. */
  instantanea(enviar: (m: Record<string, unknown>) => void): void {
    enviar(this.mensajePendientes());
    enviar({ type: 'oficinaReglas', reglas: estadoReglas(leerConfig()) });
    for (const [id, estado] of this.estados) {
      if (this.p.store.has(id)) enviar({ type: 'oficinaEstado', estado });
    }
  }

  /** true si el mensaje era de la oficina. Solo llega de pantallas con permiso. */
  mensaje(m: Record<string, unknown>, enviar: (m: Record<string, unknown>) => void): boolean {
    const id = typeof m.agentId === 'number' ? m.agentId : -1;
    const agente = this.p.store.get(id);
    switch (m.type) {
      case 'oficinaAbrirChat': {
        if (!agente) return true;
        const c = this.charla(id, agente);
        c.leer();
        enviar({
          type: 'oficinaChat',
          agentId: id,
          desde: 0,
          elementos: c.elementos,
          entero: true,
        });
        this.cambiar(id, { modelo: this.modeloPedido.get(id) ?? c.modelo, siguiente: c.siguiente });
        return true;
      }
      case 'oficinaVisto':
        this.cambiar(id, { terminado: false });
        return true;
      case 'oficinaEscribir': {
        const mensaje = texto(m.texto).trim();
        if (!agente || !mensaje) return true;
        // Con algo pendiente, lo escrito es la respuesta: nunca se teclea sobre un diálogo.
        const primero = this.pendientesDe(id)[0];
        if (primero) this.responder(primero.pendiente.id, { accion: 'no', texto: mensaje });
        else void this.escribir(id, mensaje);
        return true;
      }
      case 'oficinaResponder':
        this.responder(texto(m.id), {
          accion: texto(m.accion),
          texto: texto(m.texto) || undefined,
          respuestas: isRecord(m.respuestas)
            ? Object.fromEntries(Object.entries(m.respuestas).map(([k, v]) => [k, texto(v)]))
            : undefined,
        });
        return true;
      case 'oficinaParar':
        if (agente && this.p.terminals.has(id)) this.p.terminals.write(id, '\x1b');
        return true;
      case 'oficinaLimpiar':
        if (agente) void this.escribir(id, TEXTO_GUARDAR);
        return true;
      case 'oficinaAbrir': {
        const carpeta = texto(m.carpeta);
        if (!this.p.carpetas().some((d) => clave(d.path) === clave(carpeta))) return true;
        const motor = {
          modelo: MODELOS.find((x) => x.id === m.modelo)?.id,
          esfuerzo: ESFUERZO.test(texto(m.esfuerzo)) ? texto(m.esfuerzo) : undefined,
        };
        void (
          agente
            ? this.cambiarMotor(id, motor)
            : this.abrir({
                carpeta,
                texto: texto(m.texto),
                ...motor,
                sesion: texto(m.sesion) || undefined,
              })
        ).then((r) =>
          enviar(
            r.ok
              ? { type: 'oficinaAbierto', carpeta, agentId: r.id }
              : { type: 'oficinaAbierto', carpeta, error: r.reason },
          ),
        );
        return true;
      }
      case 'oficinaPropuesta': {
        const bloque = BLOQUES.find((b) => b === m.bloque);
        if (!bloque) return true;
        const c = leerConfig();
        c.propuesta[bloque] = m.activo === true;
        guardarConfig(c);
        this.difundirReglas();
        return true;
      }
      case 'oficinaQuitarRegla': {
        const c = leerConfig();
        c.siempre = c.siempre.filter((r) => !(r.regla === m.regla && r.carpeta === m.carpeta));
        guardarConfig(c);
        this.difundirReglas();
        return true;
      }
      default:
        return false;
    }
  }
}

/** La oficina de este servidor (uno por proceso); null en VS Code. */
let actual: Oficina | null = null;
export const oficina = (): Oficina | null => actual;
export function ponerOficina(o: Oficina | null): void {
  actual = o;
}
