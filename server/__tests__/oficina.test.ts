import Fastify from 'fastify';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { archivosDelTurno, diffSimple, separarSiguiente } from '../../core/src/oficina.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { pasarEncargo } from '../src/mcp/tools/pasarEncargo.js';
import { Conversacion } from '../src/oficina/conversacion.js';
import { Oficina, ponerOficina } from '../src/oficina/oficina.js';
import {
  type ConfigOficina,
  guardarConfig,
  leerConfig,
  motivoDelicado,
  permisosDeSesion,
  reglaSiempre,
  tocaLaOficina,
} from '../src/oficina/reglas.js';
import { limpiarDictado } from '../src/oficina/voz.js';
import type { AgentState } from '../src/types.js';
import { removeTempDir } from './helpers/removeTempDir.js';

let raiz: string;
let coordinador: string;
let frontend: string;
let clientes: string;
const config = (): ConfigOficina => ({
  coordinador,
  carpetasDelicadas: [clientes],
  propuesta: { leer: false, pruebas: false, editar: false, clientes: false },
  siempre: [],
});

beforeEach(() => {
  raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'oficina-')));
  [coordinador, frontend, clientes] = ['Coordinador', 'Frontend', 'Clientes'].map((n) => {
    const d = path.join(raiz, n);
    fs.mkdirSync(d);
    return d;
  });
  guardarConfig(config());
});
afterEach(() => {
  ponerOficina(null);
  removeTempDir(raiz);
});

function montar() {
  const store = new AgentStateStore();
  const enviado: Array<Record<string, unknown>> = [];
  store.on('broadcast', (m) => enviado.push(m as Record<string, unknown>));
  const tecleado: string[] = [];
  const abrir = vi.fn(async () => ({ ok: true as const, id: 9 }));
  const cerrar = vi.fn((id: number) => void store.delete(id));
  const o = new Oficina({
    store,
    cerrar,
    terminals: {
      has: () => true,
      write: (_id: number, b: string) => void tecleado.push(b),
      screen: async () => ({ text: '', bracketedPaste: true }),
    } as never,
    abrir,
    carpetas: () => [
      { name: 'Coordinador', path: coordinador },
      { name: 'Frontend', path: frontend },
    ],
  });
  o.setEndpoint('http://127.0.0.1:1');
  const agente = (id: number, cwd: string) => {
    store.set(id, {
      id,
      cwd,
      jsonlFile: path.join(raiz, `${String(id)}.jsonl`),
      sessionId: String(id),
    } as unknown as AgentState);
    return o.sesionPara(id, cwd)!;
  };
  agente(1, coordinador);
  agente(2, frontend);
  ponerOficina(o);
  return { o, store, enviado, tecleado, abrir, cerrar, agente };
}
const nunca = new AbortController().signal;
const pendiente = (enviado: Array<Record<string, unknown>>) =>
  (
    enviado.filter((m) => m.type === 'oficinaPendientes').at(-1)?.pendientes as Array<{
      id: string;
      regla?: string;
      delicado?: string;
    }>
  )[0];

describe('modelo y esfuerzo', () => {
  it('cambian retomando la conversación, sin escribir /model ni /effort (tocan los ajustes globales)', async () => {
    const { o, abrir, cerrar, tecleado } = montar();
    fs.writeFileSync(
      path.join(raiz, '2.jsonl'),
      JSON.stringify({ type: 'user', uuid: 'u', message: { role: 'user', content: 'Hola' } }) +
        '\n',
    );
    o.mensaje({ type: 'oficinaAbrir', carpeta: frontend, agentId: 2, modelo: 'sonnet' }, () => {});
    await vi.waitFor(() => expect(abrir).toHaveBeenCalled(), { timeout: 3000 });
    expect(cerrar).toHaveBeenCalledWith(2);
    expect(abrir).toHaveBeenCalledWith({ carpeta: frontend, modelo: 'sonnet', sesion: '2' });
    expect(tecleado).toEqual([]);
    o.dispose();
  });
});

describe('quién puede escribir a otros', () => {
  it('solo el Coordinador recibe la herramienta; los demás tienen vetado escribir a nadie', () => {
    const { o } = montar();
    expect(o.esCoordinador(coordinador)).toBe(true);
    expect(o.esCoordinador(frontend)).toBe(false);
    expect(permisosDeSesion(leerConfig(), frontend, [], false).deny).toContain('SendMessage');
    expect(permisosDeSesion(leerConfig(), coordinador, [], true).ask).toContain(
      'mcp__pixel-office',
    );
    o.dispose();
  });

  it('sin coordinador configurado, nadie lo es', () => {
    const { o } = montar();
    guardarConfig({ ...config(), coordinador: undefined });
    expect(o.esCoordinador(coordinador)).toBe(false);
    o.dispose();
  });

  it('un encargo sin el sí del usuario se rechaza, y el sí vale una vez y para ese texto', async () => {
    const { o, enviado, abrir, store } = montar();
    store.delete(2); // Frontend está cerrado: el encargo lo abre.
    const showMessage = vi.fn();
    const correr = (args: Record<string, string>) =>
      pasarEncargo.run(
        args as never,
        { caller: 1, office: { messaging: { showMessage } } } as never,
      );
    const encargo = { agente: 'Frontend', encargo: 'Pinta el botón', resumen: 'Botón' };
    expect(JSON.stringify(await correr(encargo))).toContain('Falta el sí');
    expect(abrir).not.toHaveBeenCalled();

    const gancho = o.gancho(
      1,
      {
        hook_event_name: 'PermissionRequest',
        tool_name: 'mcp__pixel-office__pasar_encargo',
        tool_input: encargo,
        cwd: coordinador,
      },
      nunca,
    );
    expect(pendiente(enviado).delicado).toBeTruthy();
    expect(pendiente(enviado).regla).toBeUndefined(); // Nunca «Permitir siempre».
    o.responder(pendiente(enviado).id, { accion: 'si' });
    expect(JSON.stringify(await gancho)).toContain('"allow"');

    expect(JSON.stringify(await correr({ ...encargo, encargo: 'Otra cosa' }))).toContain(
      'Falta el sí',
    );
    expect(JSON.stringify(await correr(encargo))).toContain('entregado');
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(await correr(encargo))).toContain('Falta el sí');
    o.dispose();
  });

  it('no abre agentes en la carpeta de un cliente', async () => {
    const { o, abrir } = montar();
    const r = await o.abrir({ carpeta: path.join(clientes, 'demo') });
    expect(r.ok).toBe(false);
    expect(abrir).not.toHaveBeenCalled();
    o.dispose();
  });

  it('el gancho de un agente no vale para otro', async () => {
    const { o, agente } = montar();
    const app = Fastify();
    o.registrarRutas(app);
    const { ajustes } = agente(2, frontend);
    const llave = (
      JSON.parse(fs.readFileSync(ajustes, 'utf8')) as {
        hooks: { Stop: Array<{ hooks: Array<{ headers: { Authorization: string } }> }> };
      }
    ).hooks.Stop[0].hooks[0].headers.Authorization;
    const pedir = (id: number, authorization?: string) =>
      app.inject({
        method: 'POST',
        url: `/api/oficina/gancho/${String(id)}`,
        headers: authorization ? { authorization } : {},
        payload: { hook_event_name: 'Stop' },
      });
    expect((await pedir(2, llave)).statusCode).toBe(200);
    expect((await pedir(1, llave)).statusCode).toBe(401);
    expect((await pedir(2)).statusCode).toBe(401);
    await app.close();
    o.dispose();
  });
});

describe('permisos', () => {
  it('lo delicado pregunta siempre; lo corriente, no se marca', () => {
    const m = (orden: string) => motivoDelicado('Bash', { command: orden }, frontend, config());
    for (const o of [
      'rm -rf dist',
      'cd x && del a.txt',
      'git push origin x',
      'git reset --hard',
      'gh pr create',
      'vercel deploy',
      'npm publish',
      'npm install left-pad',
      'curl https://x.test',
      'claude -p hola',
      `node ${clientes}/demo/x.js`,
    ]) {
      expect(m(o), o).toBeTruthy();
    }
    for (const o of ['git status', 'npm test', 'git commit -m "x"', 'ls -la']) {
      expect(m(o), o).toBeNull();
    }
  });

  it('ni barreras, ni clientes, ni fuera de su carpeta', () => {
    const e = (ruta: string) => motivoDelicado('Edit', { file_path: ruta }, frontend, config());
    expect(e(path.join(frontend, 'src/a.ts'))).toBeNull();
    expect(e(path.join(frontend, '.claude/settings.json'))).toBeTruthy();
    expect(e(path.join(clientes, 'demo/a.ts'))).toBeTruthy();
    expect(e(path.join(raiz, 'otro/a.ts'))).toBeTruthy();
    expect(e(path.join(frontend, '../Clientes/demo/a.ts'))).toBeTruthy();
  });

  it('«Permitir siempre» nunca guarda una regla que lo abra todo', () => {
    const r = (command: string, ruleContent?: string) =>
      reglaSiempre(
        'Bash',
        { command },
        ruleContent
          ? [
              {
                type: 'addRules',
                behavior: 'allow',
                rules: [{ toolName: 'Bash', ruleContent }],
              },
            ]
          : [],
        frontend,
      );
    expect(r('npm run build', 'npm run build')).toBe('Bash(npm run build)');
    expect(r('node x.js', 'node *')).toBe('Bash(node x.js)');
    expect(r('ls *.md')).toBeUndefined();
    expect(r('a\nb')).toBeUndefined();
  });

  it('guarda la regla solo para su carpeta y la aplica al abrir otra vez', async () => {
    const { o, enviado } = montar();
    const g = o.gancho(
      2,
      {
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
        tool_input: { command: 'npm run build' },
        cwd: frontend,
      },
      nunca,
    );
    o.responder(pendiente(enviado).id, { accion: 'siempre' });
    expect(JSON.stringify(await g)).toContain('addRules');
    expect(permisosDeSesion(leerConfig(), frontend, [], false).allow).toEqual([
      'Bash(npm run build)',
    ]);
    expect(permisosDeSesion(leerConfig(), coordinador, [], true).allow).toEqual([]);
    o.dispose();
  });

  it('la propuesta está apagada hasta que el usuario la activa', () => {
    fs.rmSync(path.join(os.homedir(), '.pixel-agents', 'oficina.json'));
    expect(Object.values(leerConfig().propuesta)).toEqual([false, false, false, false]);
    expect(permisosDeSesion(leerConfig(), frontend, [frontend], false).allow).toEqual([]);
  });

  it('un agente no toca las llaves de la oficina', async () => {
    expect(tocaLaOficina('cat ~/.pixel-agents/standalone-token')).toBe(true);
    const { o } = montar();
    const r = await o.gancho(
      2,
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'type %USERPROFILE%\\.pixel-agents\\standalone-token' },
      },
      nunca,
    );
    expect(JSON.stringify(r)).toContain('"deny"');
    o.dispose();
  });
});

describe('chat', () => {
  it('una pregunta se contesta con la opción elegida', async () => {
    const { o, enviado } = montar();
    const pregunta = { question: '¿Color?', options: [{ label: 'Verde' }, { label: 'Azul' }] };
    const g = o.gancho(
      2,
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'AskUserQuestion',
        tool_input: { questions: [pregunta] },
      },
      nunca,
    );
    o.responder(pendiente(enviado).id, { accion: 'si', respuestas: { '¿Color?': 'Verde' } });
    expect(await g).toMatchObject({
      hookSpecificOutput: { updatedInput: { answers: { '¿Color?': 'Verde' } } },
    });
    o.dispose();
  });

  it('lee la transcripción: mensajes, cambios y respuesta sugerida', () => {
    const f = path.join(raiz, 'c.jsonl');
    const linea = (x: unknown) => `${JSON.stringify(x)}\n`;
    fs.writeFileSync(
      f,
      linea({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'Hazlo' } }) +
        linea({
          type: 'assistant',
          uuid: 'a1',
          message: {
            id: 'm1',
            role: 'assistant',
            model: 'claude-opus-5-6',
            content: [
              {
                type: 'tool_use',
                id: 't1',
                name: 'Edit',
                input: { file_path: 'a.css', old_string: 'x\nrojo', new_string: 'x\nverde\nfin' },
              },
            ],
          },
        }) +
        linea({
          type: 'user',
          uuid: 'u2',
          message: {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }],
          },
        }) +
        linea({
          type: 'assistant',
          uuid: 'a2',
          message: {
            id: 'm2',
            role: 'assistant',
            content: [{ type: 'text', text: 'Hecho.\n<siguiente>Sí, sigue</siguiente>' }],
          },
        }),
    );
    const c = new Conversacion(f);
    c.leer();
    expect(c.elementos.map((e) => e.k)).toEqual(['yo', 'accion', 'agente']);
    expect(c.siguiente).toBe('Sí, sigue');
    expect(JSON.stringify(c.elementos)).not.toContain('siguiente>');
    expect(archivosDelTurno(c.elementos)).toEqual([
      { archivo: 'a.css', mas: 2, menos: 1, nuevo: false },
    ]);
  });

  it('funciones pequeñas', () => {
    expect(diffSimple('a', 'x\ny', 'x\nz').lineas).toEqual([
      { t: ' ', x: 'x' },
      { t: '-', x: 'y' },
      { t: '+', x: 'z' },
    ]);
    expect(separarSiguiente('Hola')).toEqual({ texto: 'Hola' });
    expect(limpiarDictado(' [Música] Hola  mundo (risas) ')).toBe('Hola mundo');
  });
});
