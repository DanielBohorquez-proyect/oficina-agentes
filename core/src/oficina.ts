/**
 * Lo que el servidor y la pantalla de la oficina comparten: la conversación de
 * un agente como lista de elementos, lo que espera respuesta y las reglas.
 * Puro: ni DOM ni Node.
 */

export interface LineaDiff {
  t: ' ' | '+' | '-';
  x: string;
}

export interface Cambio {
  archivo: string;
  lineas: LineaDiff[];
  mas: number;
  menos: number;
  nuevo?: boolean;
}

export type ElementoChat =
  | { k: 'yo'; id: string; texto: string; hora?: string }
  | { k: 'agente'; id: string; texto: string; hora?: string }
  | {
      k: 'accion';
      id: string;
      /** leer | buscar | cambiar | ejecutar | web | ayuda | otro */
      clase: ClaseAccion;
      titulo: string;
      detalle?: string;
      estado: 'en-curso' | 'ok' | 'error';
      cambio?: Cambio;
      salida?: string;
    }
  | { k: 'aviso'; id: string; texto: string };

export type ClaseAccion = 'leer' | 'buscar' | 'cambiar' | 'ejecutar' | 'web' | 'ayuda' | 'otro';

export interface OpcionPregunta {
  label: string;
  description?: string;
}
export interface PreguntaAgente {
  question: string;
  header?: string;
  options: OpcionPregunta[];
  multiSelect?: boolean;
}

/** Algo que un agente espera del usuario. */
export interface Pendiente {
  id: string;
  agentId: number;
  tipo: 'permiso' | 'pregunta' | 'plan';
  titulo: string;
  detalle?: string;
  cambio?: Cambio;
  /** La regla exacta que guardaría «Permitir siempre». Ausente = no se ofrece. */
  regla?: string;
  /** Por qué es delicado: siempre se pregunta. */
  delicado?: string;
  preguntas?: PreguntaAgente[];
}

export interface EstadoAgente {
  agentId: number;
  /** Ha acabado y todavía no se ha abierto su chat. */
  terminado: boolean;
  modelo?: string;
  esfuerzo?: string;
  /** La respuesta que se propone al usuario (se completa con Tab). */
  siguiente?: string;
  /** Guardando su estado antes de empezar limpio. */
  limpiando?: boolean;
  /** Su terminal necesita que el usuario la mire. */
  aviso?: string;
}

export type BloquePropuesta = 'leer' | 'pruebas' | 'editar' | 'clientes';

export interface ReglaGuardada {
  regla: string;
  carpeta: string;
  fecha: string;
}

export interface EstadoReglas {
  propuesta: Record<BloquePropuesta, boolean>;
  siempre: ReglaGuardada[];
  /** Hay carpetas de cliente configuradas: el bloque «clientes» tiene sentido. */
  hayClientes: boolean;
}

export const MODELOS = [
  { id: 'opus', nombre: 'Opus' },
  { id: 'sonnet', nombre: 'Sonnet' },
  { id: 'haiku', nombre: 'Haiku' },
] as const;
export const ESFUERZOS = [
  { id: 'low', nombre: 'Bajo' },
  { id: 'medium', nombre: 'Medio' },
  { id: 'high', nombre: 'Alto' },
  { id: 'xhigh', nombre: 'Muy alto' },
] as const;

/** A partir de aquí un chat es largo: se propone guardar y empezar limpio. */
export const TOKENS_CHAT_LARGO = 200_000;

export const MAX_LINEAS_DIFF = 400;

/** Diferencia por líneas, recortando lo que coincide al principio y al final.
 *  shortcut: un cambio con varias zonas sueltas sale como un solo bloque;
 *  usar un LCS si alguna vez estorba. */
export function diffSimple(archivo: string, antes: string, despues: string): Cambio {
  const a = antes === '' ? [] : antes.split(/\r?\n/);
  const b = despues === '' ? [] : despues.split(/\r?\n/);
  let ini = 0;
  while (ini < a.length && ini < b.length && a[ini] === b[ini]) ini++;
  let fin = 0;
  while (fin < a.length - ini && fin < b.length - ini && a[a.length - 1 - fin] === b[b.length - 1 - fin])
    fin++;
  const quitadas = a.slice(ini, a.length - fin);
  const puestas = b.slice(ini, b.length - fin);
  const lineas: LineaDiff[] = [
    ...a.slice(Math.max(0, ini - 2), ini).map((x): LineaDiff => ({ t: ' ', x })),
    ...quitadas.map((x): LineaDiff => ({ t: '-', x })),
    ...puestas.map((x): LineaDiff => ({ t: '+', x })),
    ...a.slice(a.length - fin, a.length - fin + 2).map((x): LineaDiff => ({ t: ' ', x })),
  ];
  return {
    archivo,
    lineas: lineas.slice(0, MAX_LINEAS_DIFF),
    mas: puestas.length,
    menos: quitadas.length,
  };
}

const SIGUIENTE = /\s*<siguiente>([\s\S]*?)<\/siguiente>\s*/i;

/** Separa el texto del agente de la respuesta que propone para el usuario. */
export function separarSiguiente(texto: string): { texto: string; siguiente?: string } {
  const m = SIGUIENTE.exec(texto);
  if (!m) return { texto };
  const siguiente = m[1].trim().replace(/\s+/g, ' ').slice(0, 300);
  return { texto: texto.replace(SIGUIENTE, '\n').trim(), siguiente: siguiente || undefined };
}

export interface ArchivoTocado {
  archivo: string;
  mas: number;
  menos: number;
  nuevo: boolean;
}

/** Los archivos que cambió el último turno (desde el último mensaje del usuario). */
export function archivosDelTurno(elementos: readonly ElementoChat[]): ArchivoTocado[] {
  const porArchivo = new Map<string, ArchivoTocado>();
  for (let i = elementos.length - 1; i >= 0; i--) {
    const e = elementos[i];
    if (e.k === 'yo') break;
    if (e.k !== 'accion' || !e.cambio || e.estado !== 'ok') continue;
    const y = porArchivo.get(e.cambio.archivo) ?? {
      archivo: e.cambio.archivo,
      mas: 0,
      menos: 0,
      nuevo: false,
    };
    y.mas += e.cambio.mas;
    y.menos += e.cambio.menos;
    y.nuevo ||= e.cambio.nuevo === true;
    porArchivo.set(y.archivo, y);
  }
  return [...porArchivo.values()].reverse();
}
