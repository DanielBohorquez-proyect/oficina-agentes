/**
 * La sala: se dibuja sola según cuántos agentes hay. Una mesa con su alfombra
 * para cada uno y, al lado (o debajo en el móvil), la sala de descanso con un
 * sitio por agente. Crece con ellos, así siempre caben y se ven todos.
 */
import type {
  CarpetTile,
  ColorValue,
  OfficeLayout,
  PlacedFurniture,
} from '../../../core/src/layout/types.js';
import { TileType } from '../../../core/src/layout/types.js';

/** El color de cada agente: su alfombra, su etiqueta y su retrato. */
export const TONOS = [262, 205, 152, 28, 340, 48, 184, 12] as const;
export const tonoDe = (i: number): number => TONOS[i % TONOS.length];

const PUESTO_ANCHO = 5;
const PUESTO_ALTO = 5;
const SOFAS_ANCHO = 4;
const SOFAS_ALTO = 5;
const SITIOS_POR_GRUPO = 8;

const c = (h: number, s: number, b: number, k = 0): ColorValue => ({ h, s, b, c: k, colorize: true });
const SUELO_TRABAJO = c(32, 38, 22, -20);
const SUELO_DESCANSO = c(196, 26, 8, -30);
const PARED = c(204, 24, -28, -20);

export const mesaDe = (i: number): string => `mesa-${String(i)}`;
/** El asiento de descanso número `i`, repartidos por los sofás. */
export function sofaDe(i: number): string {
  const grupo = Math.floor(i / SITIOS_POR_GRUPO);
  // Primero los que miran de frente.
  const [mueble, plaza] = (
    [
      ['a', 0],
      ['a', 1],
      ['i', 0],
      ['d', 0],
      ['i', 1],
      ['d', 1],
      ['b', 0],
      ['b', 1],
    ] as const
  )[i % SITIOS_POR_GRUPO];
  return `sofa-${String(grupo)}-${mueble}${plaza ? `:${String(plaza)}` : ''}`;
}

export interface Forma {
  mesas: number;
  descanso: number;
  /** Móvil: dos mesas por fila y el descanso debajo. */
  vertical: boolean;
}

export function construirSala({ mesas, descanso, vertical }: Forma): OfficeLayout {
  const porFila = vertical ? 2 : Math.min(4, Math.max(3, Math.ceil(Math.sqrt(mesas))));
  const filas = Math.max(1, Math.ceil(mesas / porFila));
  const grupos = Math.max(1, Math.ceil(descanso / SITIOS_POR_GRUPO));
  const trabajo = { ancho: porFila * PUESTO_ANCHO, alto: filas * PUESTO_ALTO };
  const relax = vertical
    ? { ancho: trabajo.ancho, alto: SOFAS_ALTO * grupos + 1 }
    : { ancho: SOFAS_ANCHO + 3, alto: Math.max(trabajo.alto, SOFAS_ALTO * grupos + 1) };

  // Fila 0: el alto de la pared de arriba. Fila 1 y columna 0: pared.
  const alto1 = Math.max(trabajo.alto, vertical ? 0 : relax.alto);
  const cols = vertical ? trabajo.ancho + 2 : trabajo.ancho + relax.ancho + 3;
  const rows = vertical ? alto1 + relax.alto + 5 : alto1 + 3;
  const xRelax = vertical ? 1 : trabajo.ancho + 2;
  const yRelax = vertical ? alto1 + 4 : 2;

  const n = cols * rows;
  const tiles = new Array<TileType>(n).fill(TileType.VOID);
  const tileColors = new Array<ColorValue | null>(n).fill(null);
  const carpetTiles = new Array<CarpetTile | null>(n).fill(null);
  const furniture: PlacedFurniture[] = [];
  const pintar = (x: number, y: number, tile: TileType, color: ColorValue): void => {
    tiles[y * cols + x] = tile;
    tileColors[y * cols + x] = color;
  };
  const poner = (uid: string, type: string, col: number, row: number, color?: ColorValue): void => {
    furniture.push({ uid, type, col, row, ...(color ? { color } : {}) });
  };

  for (let y = 1; y < rows; y++) for (let x = 0; x < cols; x++) pintar(x, y, TileType.WALL, PARED);
  for (let y = 0; y < alto1; y++)
    for (let x = 0; x < trabajo.ancho; x++) pintar(x + 1, y + 2, TileType.FLOOR_7, SUELO_TRABAJO);
  for (let y = 0; y < relax.alto; y++)
    for (let x = 0; x < relax.ancho; x++)
      pintar(xRelax + x, yRelax + y, TileType.FLOOR_1, SUELO_DESCANSO);
  // El paso entre las dos salas.
  if (vertical) {
    const x = Math.floor(cols / 2);
    for (const dx of [-1, 0])
      for (const y of [alto1 + 2, alto1 + 3]) pintar(x + dx, y, TileType.FLOOR_7, SUELO_TRABAJO);
  } else {
    const y = Math.min(alto1 - 2, PUESTO_ALTO - 1) + 2;
    for (const dy of [-1, 0, 1])
      if (y + dy < alto1 + 2) pintar(trabajo.ancho + 1, y + dy, TileType.FLOOR_7, SUELO_TRABAJO);
  }

  for (let i = 0; i < mesas; i++) {
    const x = 1 + (i % porFila) * PUESTO_ANCHO;
    const y = 2 + Math.floor(i / porFila) * PUESTO_ALTO;
    const color = c(tonoDe(i), 46, 4, -10);
    for (let dy = 1; dy <= 3; dy++)
      for (let dx = 1; dx <= 3; dx++)
        carpetTiles[(y + dy) * cols + x + dx] = {
          variant: 0,
          color,
          accentColor: c(tonoDe(i), 40, 34, -10),
          order: i,
        };
    poner(`escritorio-${String(i)}`, 'DESK_FRONT', x + 1, y + 1);
    poner(`pc-${String(i)}`, 'PC_FRONT_OFF', x + 2, y + 1);
    poner(mesaDe(i), 'CUSHIONED_BENCH', x + 2, y + 3, color);
    if (i % 3 === 1) poner(`taza-${String(i)}`, 'COFFEE', x + 1, y + 2);
  }

  for (let g = 0; g < grupos; g++) {
    const x = xRelax + (vertical ? Math.floor((relax.ancho - SOFAS_ANCHO) / 2) : 1);
    const y = yRelax + 1 + g * SOFAS_ALTO;
    const id = (m: string): string => `sofa-${String(g)}-${m}`;
    const tela = c(18, 48, 6, 0);
    for (let dy = 0; dy < 4; dy++)
      for (let dx = 0; dx < 4; dx++)
        carpetTiles[(y + dy) * cols + x + dx] = {
          variant: 1,
          color: c(34, 34, 28, -20),
          accentColor: c(18, 44, 10, -10),
          order: 100,
        };
    poner(id('a'), 'SOFA_FRONT', x + 1, y, tela);
    poner(id('i'), 'SOFA_SIDE', x, y + 1, tela);
    poner(id('d'), 'SOFA_SIDE:left', x + 3, y + 1, tela);
    poner(id('b'), 'SOFA_BACK', x + 1, y + 3, tela);
    poner(`mesita-${String(g)}`, 'COFFEE_TABLE', x + 1, y + 1);
    poner(`cafe-${String(g)}`, 'COFFEE', x + 1, y + 2);
  }

  // Paredes y plantas.
  poner('estanteria', 'DOUBLE_BOOKSHELF', 2, 0);
  poner('reloj', 'CLOCK', 5, 0);
  poner('pizarra', 'WHITEBOARD', Math.min(8, trabajo.ancho - 2), 0);
  if (trabajo.ancho > 12) {
    poner('cuadro-1', 'SMALL_PAINTING', 12, 0);
    poner('colgante', 'HANGING_PLANT', trabajo.ancho, 0);
  }
  const yPared = yRelax - 2;
  if (vertical) {
    poner('cuadro-2', 'LARGE_PAINTING', 1, yPared);
    poner('estanteria-2', 'DOUBLE_BOOKSHELF', cols - 3, yPared);
  } else {
    poner('cuadro-2', 'LARGE_PAINTING', xRelax + 2, yPared);
    poner('cuadro-3', 'SMALL_PAINTING_2', xRelax + 5, yPared);
  }
  const abajo = yRelax + relax.alto - 2;
  poner('planta-1', 'PLANT', xRelax + relax.ancho - 1, yRelax - 1);
  poner('planta-2', 'PLANT_2', xRelax + relax.ancho - 1, abajo);
  if (vertical) poner('planta-3', 'PLANT_2', xRelax, abajo);

  return {
    version: 1,
    cols,
    rows,
    tiles,
    tileColors,
    carpetTiles,
    furniture,
    pets: [{ id: 'gato', petType: 1 }],
    areas: [],
    areaTiles: new Array<string | null>(n).fill(null),
  };
}

/** La sala en pantalla: la del servidor no se usa ni se modifica. */
let actual = construirSala({ mesas: 6, descanso: 6, vertical: false });
export const salaActual = (): OfficeLayout => actual;
export const ponerSala = (l: OfficeLayout): void => void (actual = l);
