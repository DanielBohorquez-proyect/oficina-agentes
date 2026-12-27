/**
 * Quién es quién en la sala. Cada agente tiene su personaje y su mesa; el que no
 * está abierto descansa en un sofá, y va andando a su mesa al abrirse (y vuelve
 * al cerrarse). Los que descansan son solo de esta pantalla: el servidor no los ve.
 */
import type { Directory } from '../../../core/src/messages.js';
import type { OfficeState } from '../office/engine/officeState.js';
import { type Character, CharacterState, TILE_SIZE } from '../office/types.js';
import type { Ficha, Situacion } from './ficha.js';
import { construirSala, mesaDe, ponerSala, salaActual, sofaDe, tonoDe } from './sala.js';

/** Los ids de quien descansa, lejos de los de los ayudantes (-1, -2…). */
const DORMIDO = -500_000;
export const esDormido = (id: number): boolean => id <= DORMIDO && id > DORMIDO - 10_000;

const PERSONAJES = 6;
const paletaDe = (d: Directory | undefined, i: number): number =>
  d?.characters?.[0] ?? i % PERSONAJES;

interface Datos {
  carpetas: readonly Directory[];
  agentes: readonly number[];
  conTerminal: readonly number[];
  situacion: (id: number) => Situacion;
}

/** Las carpetas que añadió el usuario; si no hay ninguna, las que haya. */
export function agentesConfigurados(todas: readonly Directory[]): Directory[] {
  const suyas = todas.filter((d) => d.source === 'user');
  return suyas.length ? suyas : [...todas];
}

export function hacerFichas(os: OfficeState, p: Datos): Ficha[] {
  const fichas: Ficha[] = [];
  const veces = new Map<string, number>();
  const ocupadas = new Set<string>();
  for (const id of p.agentes) {
    const ch = os.characters.get(id);
    if (!ch || ch.leadAgentId !== undefined) continue;
    const i = p.carpetas.findIndex((d) => d.name === ch.directoryName);
    const d = p.carpetas[i] as Directory | undefined;
    const base = d?.name ?? ch.directoryName ?? 'Agente';
    // Los de fuera (VS Code) van aparte: no ocupan el puesto del agente.
    const suyo = p.conTerminal.includes(id) || !ch.isHeadless;
    const n = (veces.get(`${base}${String(suyo)}`) ?? 0) + 1;
    veces.set(`${base}${String(suyo)}`, n);
    const principal = d !== undefined && suyo && n === 1;
    if (principal) ocupadas.add(d.path);
    fichas.push({
      clave: principal ? `d:${d.path}` : `a:${String(id)}`,
      personaje: id,
      id,
      nombre: `${base}${suyo ? '' : ' (fuera)'}${n === 1 ? '' : ` ${String(n)}`}`,
      carpeta: d?.path,
      tono: tonoDe(i === -1 ? p.carpetas.length + fichas.length : i),
      palette: i === -1 ? ch.palette : paletaDe(d, i),
      repeat: n - 1,
      situacion: p.situacion(id),
      escribible: suyo,
    });
  }
  p.carpetas.forEach((d, i) => {
    if (ocupadas.has(d.path)) return;
    fichas.push({
      clave: `d:${d.path}`,
      personaje: DORMIDO - i,
      nombre: d.name,
      carpeta: d.path,
      tono: tonoDe(i),
      palette: paletaDe(d, i),
      repeat: 0,
      situacion: 'descanso',
      escribible: true,
    });
  });
  return fichas;
}

type Sitio = Pick<Character, 'x' | 'y' | 'tileCol' | 'tileRow' | 'dir'>;
/** Dónde estaba cada carpeta la última vez: de ahí sale andando su nuevo personaje. */
const ultimos = new Map<string, number>();

function sentar(os: OfficeState, id: number, asiento: string, desde?: Sitio): void {
  const ch = os.characters.get(id);
  const libre = os.seats.get(asiento);
  if (!ch || !libre) return;
  if (ch.seatId !== asiento) {
    // Quien ocupe un sitio que no es suyo (un ayudante) se levanta.
    if (libre.assigned) {
      for (const otro of os.characters.values()) if (otro.seatId === asiento) otro.seatId = null;
      libre.assigned = false;
    }
    if (ch.seatId) {
      const suyo = os.seats.get(ch.seatId);
      if (suyo) suyo.assigned = false;
    }
    ch.seatId = asiento;
    libre.assigned = true;
    if (!desde) {
      ch.tileCol = libre.seatCol;
      ch.tileRow = libre.seatRow;
      ch.x = (libre.seatCol + 0.5) * TILE_SIZE;
      ch.y = (libre.seatRow + 0.5) * TILE_SIZE;
      ch.dir = libre.facingDir;
      ch.path = [];
      ch.state = CharacterState.TYPE;
    }
  }
  if (desde) {
    Object.assign(ch, desde);
    ch.matrixEffect = null;
    os.sendToSeat(id);
  }
}

/** Pone a cada personaje en su sitio y ajusta la sala a cuántos son. */
export function colocar(
  os: OfficeState,
  fichas: readonly Ficha[],
  carpetas: readonly Directory[],
  vertical: boolean,
): void {
  // Una mesa por agente configurado y otra por cada uno de más.
  const deMas = fichas.filter((f) => f.clave.startsWith('a:'));
  const nueva = construirSala({
    mesas: Math.max(2, carpetas.length + deMas.length),
    descanso: carpetas.length,
    vertical,
  });
  const antes = salaActual();
  if (nueva.cols !== antes.cols || nueva.rows !== antes.rows || os.getLayout() !== antes) {
    ponerSala(nueva);
    os.rebuildFromLayout(nueva);
  }

  const vigentes = new Set(fichas.map((f) => f.personaje));
  const sitios = new Map<number, Sitio>();
  for (const [id, ch] of os.characters) {
    sitios.set(id, { x: ch.x, y: ch.y, tileCol: ch.tileCol, tileRow: ch.tileRow, dir: ch.dir });
    if (esDormido(id) && !vigentes.has(id)) {
      const asiento = ch.seatId && os.seats.get(ch.seatId);
      if (asiento) asiento.assigned = false;
      os.characters.delete(id);
    }
  }

  fichas.forEach((f) => {
    const i = carpetas.findIndex((d) => d.path === f.carpeta);
    const extra = deMas.indexOf(f);
    const nuevo = !os.characters.has(f.personaje);
    if (nuevo) os.addAgent(f.personaje, f.palette, f.repeat, undefined, true, f.nombre);
    const ch = os.characters.get(f.personaje);
    if (!ch) return;
    if (ch.palette !== f.palette || ch.repeat !== f.repeat)
      os.setAgentLook(f.personaje, f.palette, f.repeat);

    // Su personaje anterior (dormido o recién cerrado) le cede el sitio.
    const previo = f.carpeta && extra === -1 ? ultimos.get(f.carpeta) : undefined;
    let desde: Sitio | undefined;
    if (previo !== undefined && previo !== f.personaje) {
      desde = sitios.get(previo);
      if (previo > 0 && !vigentes.has(previo)) os.characters.delete(previo);
    }
    if (f.carpeta && extra === -1) ultimos.set(f.carpeta, f.personaje);

    if (f.id === undefined) sentar(os, f.personaje, sofaDe(i), desde);
    else sentar(os, f.personaje, mesaDe(extra === -1 ? i : carpetas.length + extra), desde);
  });
}

/** Nadie se va de paseo: cada uno se queda en su mesa o en su sofá, para encontrarlo. */
export function quedarseEnSuSitio(os: OfficeState): void {
  for (const [id, ch] of os.characters) {
    if (ch.isSubagent || !ch.seatId || ch.matrixEffect) continue;
    if (esDormido(id)) ch.isActive = false;
    if (ch.state === CharacterState.TYPE) ch.seatTimer = 1000;
    else if (ch.path.length === 0 && !ch.errands?.length) os.sendToSeat(id);
  }
}
