/**
 * Los permisos de la oficina, en tres niveles:
 *
 * - vetado: claves y los archivos de la propia oficina. Nunca.
 * - delicado: borrar, enviar, publicar, desplegar, cobrar, permisos, abrir otro
 *   agente, clientes. Siempre se pregunta y nunca se ofrece «Permitir siempre».
 * - el resto: se pregunta, salvo las reglas que el usuario guardó o los bloques
 *   de la propuesta que activó.
 *
 * Son reglas nativas de Claude Code pasadas con `--settings` a cada sesión de la
 * oficina: no se escribe en `~/.claude`. Claude aplica prohibir > preguntar >
 * permitir, así que una guardia propia del agente que pregunta o bloquea gana
 * siempre a lo que aquí se permita.
 */

import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { isRecord } from '../../../core/src/isRecord.js';
import type { BloquePropuesta, EstadoReglas, ReglaGuardada } from '../../../core/src/oficina.js';
import { PIXEL_AGENTS_DIR } from '../constants.js';
import { writeJsonAtomic } from '../jsonFileWatcher.js';

export const BLOQUES: readonly BloquePropuesta[] = ['leer', 'pruebas', 'editar', 'clientes'];

export interface ConfigOficina {
  /** La carpeta del único agente que puede pasar encargos. */
  coordinador?: string;
  /** Carpetas de clientes: ahí no se abren agentes y todo se mira con lupa. */
  carpetasDelicadas: string[];
  propuesta: Record<BloquePropuesta, boolean>;
  siempre: ReglaGuardada[];
}

const texto = (v: unknown): string => (typeof v === 'string' ? v : '');

export const archivoConfig = (): string =>
  path.join(os.homedir(), PIXEL_AGENTS_DIR, 'oficina.json');

function leerJson(archivo: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    return isRecord(v) ? v : {};
  } catch {
    return {}; // Sin archivo o ilegible: lo más estricto, nada permitido.
  }
}

export function leerConfig(): ConfigOficina {
  const c = leerJson(archivoConfig());
  const propuesta = isRecord(c.propuesta) ? c.propuesta : {};
  return {
    coordinador: texto(c.coordinador) || undefined,
    carpetasDelicadas: Array.isArray(c.carpetasDelicadas)
      ? c.carpetasDelicadas.map(texto).filter(Boolean)
      : [],
    propuesta: Object.fromEntries(BLOQUES.map((b) => [b, propuesta[b] === true])) as Record<
      BloquePropuesta,
      boolean
    >,
    siempre: Array.isArray(c.siempre)
      ? c.siempre
          .filter(isRecord)
          .map((r) => ({ regla: texto(r.regla), carpeta: texto(r.carpeta), fecha: texto(r.fecha) }))
          .filter((r) => r.regla && r.carpeta)
      : [],
  };
}

export function guardarConfig(c: ConfigOficina): void {
  writeJsonAtomic(archivoConfig(), c);
}

export const estadoReglas = (c: ConfigOficina): EstadoReglas => ({
  propuesta: c.propuesta,
  siempre: c.siempre,
  hayClientes: c.carpetasDelicadas.length > 0,
});

// ── Rutas ───────────────────────────────────────────────────────

/** Absoluta, con los enlaces resueltos y en minúsculas, para comparar. */
export function clave(ruta: string, cwd = process.cwd()): string {
  let r = path.resolve(cwd, ruta.replace(/^\/([a-z])\//i, '$1:/'));
  // Un archivo que aún no existe se mira por la carpeta que sí existe.
  let cola = '';
  while (r !== path.dirname(r)) {
    try {
      r = fs.realpathSync.native(r);
      break;
    } catch {
      cola = path.join(path.basename(r), cola);
      r = path.dirname(r);
    }
  }
  return path.join(r, cola).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

export function dentroDe(ruta: string, carpeta: string): boolean {
  const r = clave(ruta);
  const c = clave(carpeta);
  return r === c || r.startsWith(`${c}/`);
}

export const carpetaDelicada = (ruta: string, c: ConfigOficina): boolean =>
  c.carpetasDelicadas.some((d) => dentroDe(ruta, d));

/** `C:\x\y` como la escriben las reglas de Claude: `//c/x/y`. */
const rutaRegla = (r: string): string =>
  '/' +
  path
    .resolve(r)
    .replace(/\\/g, '/')
    .replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`);

// ── Qué es delicado ─────────────────────────────────────────────

/** Archivos con los que un agente podría darse más permisos a sí mismo. */
const BARRERA =
  /(^|\/)(\.claude|\.git|\.github|\.husky|git-hooks|guardia|puerta)(\/|$)|(^|\/)(\.mcp\.json|\.gitconfig|\.npmrc|package\.json|claude\.md|agents\.md|settings(\.local)?\.json)$|\.(ps1|bat|cmd|reg)$/i;
export const esBarrera = (ruta: string): boolean => BARRERA.test(ruta.replace(/\\/g, '/'));

const INICIO = String.raw`(?:^|[\s;&|({"'\x60])`;
const DELICADOS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    new RegExp(
      String.raw`${INICIO}(rm|rmdir|rd|del|erase|unlink|shred|ri|remove-item|clear-content|clear-recyclebin|format-volume)(\.exe)?(\s|$)|\s-delete\b|\brmSync\b|\bunlinkSync\b|\brmtree\b|\bos\.remove\b`,
      'i',
    ),
    'Borra archivos',
  ],
  [
    /\bgit\b.*\b(push|merge)\b|\bgit\b.*\bremote\s+(add|set-url)\b|\bgh\b(?!.*\b(view|list|diff|checks|status)\b)/i,
    'Sube o publica en GitHub',
  ],
  [
    /\bgit\b.*(\breset\s+--hard|\bclean\b|\brestore\b|\bcheckout\s+(--|\.)|\bbranch\s+-D|\bstash\s+(drop|clear)|\brebase\b|\bfilter-(branch|repo)|--force|--no-verify)|core\.hookspath/i,
    'Descarta cambios o salta revisiones',
  ],
  [
    /\b(vercel|netlify|wrangler|firebase|heroku|flyctl|kubectl|terraform|ansible|docker\s+(push|run|exec|compose)|ssh|scp|sftp|rsync|ftp|pscp|plink)\b/i,
    'Despliega o entra en un servidor',
  ],
  [
    /\b(npm|pnpm|yarn|bun)\s+(publish|unpublish|deprecate|login|token|access)\b/i,
    'Publica un paquete',
  ],
  [
    /\b(npm|pnpm|yarn|bun|pip|pipx|winget|choco|scoop)\b.*\b(install|add|i|ci|update|upgrade|uninstall|remove)\b/i,
    'Instala o quita programas',
  ],
  [
    /\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|send-mailmessage|start-bitstransfer)\b|\bfetch\s*\(/i,
    'Se conecta a internet',
  ],
  [/\b(stripe|paypal|redsys|bizum)\b/i, 'Tiene que ver con cobros'],
  [/\b(gws|gcloud|gsutil|aws|az|rclone|n8n|wp)\b\s/i, 'Usa una cuenta de un servicio'],
  [
    /\b(icacls|takeown|chmod|chown|setx|schtasks|reg(\.exe)?\s+(add|delete|import)|set-executionpolicy|net\s+user|sudo|runas)\b|new-itemproperty|set-itemproperty/i,
    'Cambia permisos o el sistema',
  ],
  [new RegExp(String.raw`${INICIO}claude(\.cmd|\.exe)?(\s|$)`, 'i'), 'Abre otro agente'],
  [
    /-enc(odedcommand)?\b|\biex\b|invoke-expression|\beval\b|\bbase64\b|frombase64string/i,
    'Oculta lo que ejecuta',
  ],
  [/credential|client_secret|\.pem\b/i, 'Toca claves'],
];

/** Nombres de herramientas de un servicio que solo miran. */
const MCP_SOLO_MIRA =
  /^(get|list|read|search|find|query|resolve|describe|browser_(snapshot|take_screenshot|console_messages|network_requests)$)/i;

/** Por qué hay que preguntar siempre por esto; null = no es delicado. */
export function motivoDelicado(
  herramienta: string,
  entrada: Record<string, unknown>,
  cwd: string,
  c: ConfigOficina,
): string | null {
  if (herramienta === 'Bash' || herramienta === 'PowerShell') {
    const orden = texto(entrada.command);
    for (const [patron, motivo] of DELICADOS) if (patron.test(orden)) return motivo;
    const plano = orden.replace(/[\\/]+/g, '/').toLowerCase();
    const enCliente = c.carpetasDelicadas.some((d) => {
      const n = d
        .replace(/[\\/]+/g, '/')
        .replace(/\/+$/, '')
        .toLowerCase();
      return plano.includes(n) || plano.includes(n.replace(/^([a-z]):/, '/$1'));
    });
    return enCliente || carpetaDelicada(cwd, c) ? 'Toca la carpeta de un cliente' : null;
  }
  const ruta = texto(entrada.file_path) || texto(entrada.notebook_path);
  if (ruta && /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(herramienta)) {
    const entera = path.resolve(cwd, ruta);
    if (carpetaDelicada(entera, c)) return 'Es un proyecto de cliente';
    if (esBarrera(entera)) return 'Cambia permisos, guardias o scripts';
    return dentroDe(entera, cwd) ? null : 'Está fuera de la carpeta del agente';
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(herramienta);
  if (mcp) {
    if (mcp[2] === 'pasar_encargo') return 'Abre otro agente o le escribe';
    return MCP_SOLO_MIRA.test(mcp[2]) ? null : `Actúa en ${mcp[1]}`;
  }
  return null;
}

/** Órdenes que rozan las llaves de la propia oficina: con ellas un agente podría
 *  aprobarse a sí mismo o escribir a otro. */
export const tocaLaOficina = (orden: string): boolean =>
  /\.pixel-agents|standalone-token|api\/oficina/i.test(orden);

// ── «Permitir siempre» ──────────────────────────────────────────

/** Una sola palabra con o sin comodín (`node *`): permitiría cualquier cosa. */
const DEMASIADO_ANCHA = /^\S+\s*(:\*|\*)?$/;

/** La regla exacta que se guardaría, o undefined si no se debe ofrecer. */
export function reglaSiempre(
  herramienta: string,
  entrada: Record<string, unknown>,
  sugerencias: unknown,
  cwd: string,
): string | undefined {
  if (/^(Edit|Write|MultiEdit)$/.test(herramienta)) {
    const ruta = texto(entrada.file_path);
    return ruta ? `Edit(${rutaRegla(path.dirname(path.resolve(cwd, ruta)))}/*)` : undefined;
  }
  if (herramienta === 'Bash' || herramienta === 'PowerShell') {
    const orden = texto(entrada.command).trim();
    if (!orden || /[\n\r]/.test(orden)) return undefined;
    const reglas = (Array.isArray(sugerencias) ? sugerencias : [])
      .filter(isRecord)
      .filter((x) => x.type === 'addRules' && x.behavior === 'allow')
      .flatMap((x) => (Array.isArray(x.rules) ? x.rules : []))
      .filter(isRecord);
    const contenido =
      reglas.length === 1 && reglas[0].toolName === herramienta ? texto(reglas[0].ruleContent) : '';
    if (contenido && !DEMASIADO_ANCHA.test(contenido) && !/[\n\r]/.test(contenido)) {
      return `${herramienta}(${contenido})`;
    }
    // Con comodines dentro, la regla permitiría más de lo que se ve.
    return orden.includes('*') ? undefined : `${herramienta}(${orden})`;
  }
  if (herramienta === 'WebFetch') {
    try {
      return `WebFetch(domain:${new URL(texto(entrada.url)).hostname})`;
    } catch {
      return undefined;
    }
  }
  if (herramienta === 'WebSearch' || /^mcp__.+__.+$/.test(herramienta)) return herramienta;
  return undefined;
}

/** `Bash(npm test)` como la pide Claude en `updatedPermissions`. */
export function reglaParaClaude(regla: string): { toolName: string; ruleContent?: string } {
  const m = /^([^(]+)\(([\s\S]*)\)$/.exec(regla);
  return m ? { toolName: m[1], ruleContent: m[2] } : { toolName: regla };
}

// ── Los ajustes de una sesión ───────────────────────────────────

/** Los vetos del usuario escritos para «cualquier carpeta de aquí» (los que empiezan por dos asteriscos),
 *  llevados a todo el disco: su lista, sin copiarla. */
export function vetosEnTodoElDisco(): string[] {
  const p = leerJson(path.join(os.homedir(), '.claude', 'settings.json')).permissions;
  const deny = isRecord(p) && Array.isArray(p.deny) ? p.deny.map(texto) : [];
  return deny.filter((r) => /^(Read|Edit)\(\*\*\//.test(r)).map((r) => r.replace('(**/', '(//**/'));
}

/** Las pruebas de siempre. Claude mira cada parte de una orden encadenada. */
const PRUEBAS = [
  'npm test',
  'npm test *',
  'npm run test *',
  'npm run lint *',
  'npm run typecheck *',
  'npx tsc --noEmit *',
  'npx vitest run *',
  'npx playwright test *',
  'node --test *',
  'python -m pytest *',
].flatMap((o) => [`Bash(${o})`, `PowerShell(${o})`]);

/** Lo que los bloques activados permiten sin preguntar, como reglas. */
export function reglasDePropuesta(c: ConfigOficina, carpetas: readonly string[]): string[] {
  return [
    ...(c.propuesta.leer
      ? [
          'WebSearch',
          `Read(~/${PIXEL_AGENTS_DIR}/uploads/**)`,
          ...carpetas.map((d) => `Read(${rutaRegla(d)}/**)`),
        ]
      : []),
    ...(c.propuesta.pruebas ? PRUEBAS : []),
  ];
}

export function permisosDeSesion(
  c: ConfigOficina,
  cwd: string,
  carpetas: readonly string[],
  esCoordinador: boolean,
): { deny: string[]; ask: string[]; allow: string[] } {
  return {
    deny: [
      ...vetosEnTodoElDisco(),
      // Todo lo de la oficina menos `uploads`: ahí están las capturas que adjunta el usuario.
      ...['*.json', '*token*', 'oficina/**', 'servers/**', 'hooks/**', 'voz/**', 'ventana/**'].map(
        (x) => `Read(~/${PIXEL_AGENTS_DIR}/${x})`,
      ),
      `Edit(~/${PIXEL_AGENTS_DIR}/**)`,
      // Solo el Coordinador escribe a otros; los demás, ni con la herramienta propia de Claude.
      ...(esCoordinador ? [] : ['SendMessage']),
    ],
    ask: [
      'Bash(git push *)',
      'PowerShell(git push *)',
      'Bash(rm *)',
      'PowerShell(Remove-Item *)',
      ...(esCoordinador ? ['mcp__pixel-office', 'SendMessage'] : []),
    ],
    allow: [
      ...reglasDePropuesta(c, carpetas),
      ...c.siempre.filter((r) => clave(r.carpeta) === clave(cwd)).map((r) => r.regla),
    ],
  };
}

// ── Editar lo que ya está en Git ────────────────────────────────

const git = (dir: string, ...args: string[]): Promise<string | null> =>
  new Promise((resolver) => {
    execFile('git', ['-C', dir, ...args], { timeout: 5_000, windowsHide: true }, (err, salida) =>
      resolver(err ? null : salida.trim()),
    );
  });

/** Si una edición se puede hacer sin preguntar: el archivo ya está en Git (se
 *  puede deshacer) y su bloque de la propuesta está activado. */
export async function edicionLibre(ruta: string, cwd: string, c: ConfigOficina): Promise<boolean> {
  const entera = path.resolve(cwd, ruta);
  const deCliente = carpetaDelicada(entera, c);
  if (!(deCliente ? c.propuesta.clientes : c.propuesta.editar) || esBarrera(entera)) return false;
  if (!deCliente && !dentroDe(entera, cwd)) return false;
  const dir = path.dirname(entera);
  if ((await git(dir, 'ls-files', '--error-unmatch', '--', entera)) === null) return false;
  if (!deCliente) return true;
  const rama = await git(dir, 'symbolic-ref', '--short', 'HEAD');
  return rama !== null && !/^(main|master)$/i.test(rama);
}
