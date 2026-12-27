/**
 * La conversación de un agente, leída de su transcripción (`.jsonl`) según
 * crece, como la lista de elementos que pinta el chat.
 */

import * as fs from 'fs';
import * as path from 'path';

import { isRecord } from '../../../core/src/isRecord.js';
import {
  type Cambio,
  type ClaseAccion,
  diffSimple,
  type ElementoChat,
  type LineaDiff,
  MAX_LINEAS_DIFF,
  separarSiguiente,
} from '../../../core/src/oficina.js';

/** De una transcripción larga solo se lee el final. */
const MAX_BYTES_INICIO = 3_000_000;
const MAX_ELEMENTOS = 400;
const MAX_SALIDA = 4_000;

const texto = (v: unknown): string => (typeof v === 'string' ? v : '');
const corto = (s: string, n = 90): string => {
  const l = s.replace(/\s+/g, ' ').trim();
  return l.length > n ? `${l.slice(0, n - 1)}…` : l;
};
const nombre = (ruta: unknown): string =>
  path.basename(texto(ruta).replace(/\\/g, '/')) || 'un archivo';

/** Una herramienta de Claude, dicha en español llano. */
export function describirAccion(
  herramienta: string,
  entrada: Record<string, unknown>,
): { clase: ClaseAccion; titulo: string; detalle?: string } {
  switch (herramienta) {
    case 'Read':
      return {
        clase: 'leer',
        titulo: `Leer ${nombre(entrada.file_path)}`,
        detalle: texto(entrada.file_path),
      };
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit': {
      const ruta = entrada.file_path ?? entrada.notebook_path;
      return { clase: 'cambiar', titulo: `Cambiar ${nombre(ruta)}`, detalle: texto(ruta) };
    }
    case 'Write':
      return {
        clase: 'cambiar',
        titulo: `Escribir ${nombre(entrada.file_path)}`,
        detalle: texto(entrada.file_path),
      };
    case 'Bash':
    case 'PowerShell':
      return {
        clase: 'ejecutar',
        titulo: corto(texto(entrada.description) || texto(entrada.command)),
        detalle: texto(entrada.command),
      };
    case 'Grep':
    case 'Glob':
      return {
        clase: 'buscar',
        titulo: `Buscar «${corto(texto(entrada.pattern), 50)}»`,
        detalle: texto(entrada.path) || undefined,
      };
    case 'WebSearch':
      return { clase: 'web', titulo: `Buscar en internet «${corto(texto(entrada.query), 60)}»` };
    case 'WebFetch':
      return {
        clase: 'web',
        titulo: `Abrir ${corto(texto(entrada.url), 70)}`,
        detalle: texto(entrada.url),
      };
    case 'Agent':
    case 'Task':
      return {
        clase: 'ayuda',
        titulo: `Pedir ayuda: ${corto(texto(entrada.description), 60)}`,
        detalle: corto(texto(entrada.prompt), 600),
      };
    case 'Skill':
      return { clase: 'otro', titulo: `Usar la skill ${texto(entrada.skill)}` };
    case 'AskUserQuestion':
      return { clase: 'otro', titulo: 'Preguntarte' };
    case 'ExitPlanMode':
      return { clase: 'otro', titulo: 'Enseñarte el plan' };
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return { clase: 'otro', titulo: 'Actualizar su lista de tareas' };
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(herramienta);
  if (mcp) {
    return {
      clase: 'otro',
      titulo: `${mcp[2].replace(/[_-]+/g, ' ')} (${mcp[1]})`,
      detalle: corto(JSON.stringify(entrada), 600),
    };
  }
  return { clase: 'otro', titulo: herramienta };
}

/** El cambio que haría (o hizo) una herramienta de edición, según lo que pide. */
export function cambioDe(
  herramienta: string,
  entrada: Record<string, unknown>,
): Cambio | undefined {
  const archivo = texto(entrada.file_path);
  if (!archivo) return undefined;
  if (herramienta === 'Edit') {
    return diffSimple(archivo, texto(entrada.old_string), texto(entrada.new_string));
  }
  if (herramienta === 'Write') return diffSimple(archivo, '', texto(entrada.content));
  if (herramienta === 'MultiEdit' && Array.isArray(entrada.edits)) {
    const partes = entrada.edits
      .filter(isRecord)
      .map((e) => diffSimple(archivo, texto(e.old_string), texto(e.new_string)));
    return {
      archivo,
      lineas: partes.flatMap((p) => p.lineas).slice(0, MAX_LINEAS_DIFF),
      mas: partes.reduce((n, p) => n + p.mas, 0),
      menos: partes.reduce((n, p) => n + p.menos, 0),
    };
  }
  return undefined;
}

/** El cambio real que apunta la transcripción al acabar una edición. */
function cambioHecho(resultado: unknown): Cambio | undefined {
  if (!isRecord(resultado) || !Array.isArray(resultado.structuredPatch)) return undefined;
  const archivo = texto(resultado.filePath);
  if (!archivo) return undefined;
  const nuevo = resultado.type === 'create';
  const lineas: LineaDiff[] = resultado.structuredPatch.filter(isRecord).flatMap((h) =>
    Array.isArray(h.lines)
      ? h.lines.map(texto).flatMap((l): LineaDiff[] => {
          const t = l[0];
          return t === '+' || t === '-' || t === ' ' ? [{ t, x: l.slice(1) }] : [];
        })
      : [],
  );
  if (lineas.length === 0) {
    return nuevo ? { ...diffSimple(archivo, '', texto(resultado.content)), nuevo } : undefined;
  }
  return {
    archivo,
    lineas: lineas.slice(0, MAX_LINEAS_DIFF),
    mas: lineas.filter((l) => l.t === '+').length,
    menos: lineas.filter((l) => l.t === '-').length,
    nuevo,
  };
}

function textoDeResultado(contenido: unknown): string {
  if (typeof contenido === 'string') return contenido;
  if (!Array.isArray(contenido)) return '';
  return contenido
    .filter(isRecord)
    .map((c) => texto(c.text))
    .filter(Boolean)
    .join('\n');
}

/** Lo que el usuario escribió, sin las etiquetas que añade la herramienta; null = no es suyo. */
function mensajeDelUsuario(crudo: string): string | null {
  const orden = /<command-name>\s*\/?([^<]*)<\/command-name>/.exec(crudo);
  if (orden) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(crudo)?.[1].trim();
    // /model, /effort y /clear los manda la oficina: no son conversación.
    if (/^(model|effort|clear|compact|config)$/.test(orden[1].trim())) return null;
    return `/${orden[1].trim()}${args ? ` ${args}` : ''}`;
  }
  const limpio = crudo
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<(local-command-[a-z]+|ide_[a-z_]+|task-notification)>[\s\S]*?<\/\1>/g, '')
    .replace(/<\/?pasted_content[^>]*>/g, '')
    .trim();
  if (!limpio || limpio.startsWith('[Request interrupted')) return null;
  return limpio;
}

export class Conversacion {
  elementos: ElementoChat[] = [];
  modelo?: string;
  siguiente?: string;
  private pos = 0;
  private resto: Buffer = Buffer.alloc(0);
  private readonly acciones = new Map<string, number>();
  private contador = 0;

  constructor(readonly archivo: string) {}

  /** Lee lo nuevo. Devuelve el primer elemento cambiado, o null si no hay nada. */
  leer(): number | null {
    let tam: number;
    try {
      tam = fs.statSync(this.archivo).size;
    } catch {
      return null;
    }
    if (tam === this.pos) return null;
    if (tam < this.pos) {
      // Reescrita: se empieza de cero.
      this.elementos = [];
      this.acciones.clear();
      this.pos = 0;
      this.resto = Buffer.alloc(0);
    }
    let saltaPrimera = false;
    if (this.pos === 0 && tam > MAX_BYTES_INICIO) {
      this.pos = tam - MAX_BYTES_INICIO;
      saltaPrimera = true;
    }
    const trozo = Buffer.alloc(tam - this.pos);
    let leidos = 0;
    try {
      const fd = fs.openSync(this.archivo, 'r');
      try {
        leidos = fs.readSync(fd, trozo, 0, trozo.length, this.pos);
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return null;
    }
    this.pos += leidos;
    const todo = Buffer.concat([this.resto, trozo.subarray(0, leidos)]);
    const corte = todo.lastIndexOf(10);
    this.resto = todo.subarray(corte + 1);
    let desde: number | null = null;
    const lineas = todo
      .subarray(0, corte + 1)
      .toString('utf8')
      .split('\n');
    if (saltaPrimera) lineas.shift();
    for (const linea of lineas) {
      if (!linea.trim()) continue;
      let registro: unknown;
      try {
        registro = JSON.parse(linea);
      } catch {
        continue;
      }
      const i = this.apuntar(registro);
      if (i !== null) desde = desde === null ? i : Math.min(desde, i);
    }
    if (this.elementos.length > MAX_ELEMENTOS * 1.5) {
      const quitar = this.elementos.length - MAX_ELEMENTOS;
      this.elementos.splice(0, quitar);
      for (const [id, i] of this.acciones) {
        if (i < quitar) this.acciones.delete(id);
        else this.acciones.set(id, i - quitar);
      }
      desde = 0;
    }
    return desde;
  }

  private poner(e: ElementoChat): number {
    this.elementos.push(e);
    return this.elementos.length - 1;
  }

  /** Un registro de la transcripción. Devuelve el índice que cambió. */
  private apuntar(r: unknown): number | null {
    if (!isRecord(r) || r.isSidechain === true) return null;
    const id = texto(r.uuid) || `e${String(this.contador++)}`;
    const hora = texto(r.timestamp) || undefined;
    if (r.type === 'system' && r.subtype === 'compact_boundary') {
      return this.poner({ k: 'aviso', id, texto: 'Conversación resumida para ahorrar espacio' });
    }
    const mensaje = isRecord(r.message) ? r.message : undefined;
    if (!mensaje) return null;
    if (r.type === 'user') return this.delUsuario(r, mensaje, id, hora);
    if (r.type === 'assistant') return this.delAgente(r, mensaje, id, hora);
    return null;
  }

  private delUsuario(
    r: Record<string, unknown>,
    mensaje: Record<string, unknown>,
    id: string,
    hora: string | undefined,
  ): number | null {
    let desde: number | null = null;
    const partes = Array.isArray(mensaje.content) ? mensaje.content.filter(isRecord) : [];
    for (const p of partes) {
      if (p.type !== 'tool_result') continue;
      const i = this.acciones.get(texto(p.tool_use_id));
      const accion = i === undefined ? undefined : this.elementos[i];
      if (i === undefined || accion?.k !== 'accion') continue;
      const salida = textoDeResultado(p.content);
      const fallo = p.is_error === true;
      this.elementos[i] = {
        ...accion,
        estado: fallo ? 'error' : 'ok',
        cambio: fallo ? undefined : (cambioHecho(r.toolUseResult) ?? accion.cambio),
        // Lo leído y lo buscado no se enseña: solo pesa.
        salida:
          fallo || accion.clase === 'ejecutar' || accion.titulo === 'Preguntarte'
            ? salida.slice(0, MAX_SALIDA)
            : undefined,
      };
      desde = desde === null ? i : Math.min(desde, i);
    }
    if (desde !== null || r.isMeta === true || r.isCompactSummary === true) return desde;
    const crudo =
      typeof mensaje.content === 'string'
        ? mensaje.content
        : partes.map((p) => (p.type === 'text' ? texto(p.text) : '')).join('\n');
    const suyo = mensajeDelUsuario(crudo);
    if (suyo === null) return null;
    this.siguiente = undefined;
    return this.poner({ k: 'yo', id, texto: suyo, hora });
  }

  private delAgente(
    r: Record<string, unknown>,
    mensaje: Record<string, unknown>,
    id: string,
    hora: string | undefined,
  ): number | null {
    const modelo = texto(mensaje.model);
    if (modelo && modelo !== '<synthetic>') this.modelo = modelo;
    if (!Array.isArray(mensaje.content)) return null;
    let desde: number | null = null;
    for (const [n, p] of mensaje.content.filter(isRecord).entries()) {
      let i: number | null = null;
      if (p.type === 'text' && texto(p.text).trim()) {
        const s = separarSiguiente(texto(p.text));
        if (s.siguiente) this.siguiente = s.siguiente;
        if (s.texto) {
          i = this.poner(
            r.isApiErrorMessage === true
              ? { k: 'aviso', id: `${id}-${String(n)}`, texto: s.texto }
              : { k: 'agente', id: `${id}-${String(n)}`, texto: s.texto, hora },
          );
        }
      } else if (p.type === 'tool_use') {
        const entrada = isRecord(p.input) ? p.input : {};
        const herramienta = texto(p.name);
        i = this.poner({
          k: 'accion',
          id: texto(p.id) || `${id}-${String(n)}`,
          ...describirAccion(herramienta, entrada),
          estado: 'en-curso',
          cambio: cambioDe(herramienta, entrada),
        });
        this.acciones.set(texto(p.id), i);
      }
      if (i !== null && desde === null) desde = i;
    }
    return desde;
  }
}
