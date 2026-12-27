/** Lo que se cuenta de cada agente en la sala, la bandeja y el chat. */
export type Situacion = 'pregunta' | 'hecho' | 'trabajando' | 'libre' | 'descanso';

export interface Ficha {
  /** Quien descansa y su agente ya abierto comparten clave: es el mismo chat. */
  clave: string;
  /** Su personaje en la sala (negativo mientras descansa). */
  personaje: number;
  /** El agente abierto; ausente mientras descansa. */
  id?: number;
  nombre: string;
  carpeta?: string;
  tono: number;
  palette: number;
  repeat: number;
  situacion: Situacion;
  /** Se le puede escribir desde aquí (se abrió en la oficina). */
  escribible: boolean;
}

export const QUE_HACE: Record<Situacion, string> = {
  pregunta: 'Te pregunta',
  hecho: 'Ha acabado',
  trabajando: 'Trabajando',
  libre: 'Listo',
  descanso: 'Descansando',
};

const HACIENDO: Array<[RegExp, string]> = [
  [/^(Read|NotebookRead)$/, 'Leyendo'],
  [/^(Grep|Glob|LS)$/, 'Buscando'],
  [/^(Edit|Write|MultiEdit|NotebookEdit)$/, 'Escribiendo'],
  [/^(Bash|PowerShell)$/, 'Ejecutando'],
  [/^Web/, 'Mirando en internet'],
  [/^(Task|Agent)$/, 'Con un ayudante'],
];
export const haciendo = (herramienta: string | null | undefined): string =>
  HACIENDO.find(([r]) => herramienta && r.test(herramienta))?.[1] ?? 'Pensando';
