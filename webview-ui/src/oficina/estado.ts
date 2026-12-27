/** Lo que la oficina sabe, fuera de React: chats, pendientes, estado y reglas. */
import { useSyncExternalStore } from 'react';

import type {
  ElementoChat,
  EstadoAgente,
  EstadoReglas,
  Pendiente,
} from '../../../core/src/oficina.js';
import { playChime } from '../notificationSound.js';
import { transport } from '../transport/index.js';
import { onReconnect } from '../transport/onReconnect.js';

export interface EstadoOficina {
  chats: Record<number, ElementoChat[]>;
  pendientes: Pendiente[];
  estados: Record<number, EstadoAgente>;
  activos: Record<number, boolean>;
  tokens: Record<number, number>;
  reglas: EstadoReglas | null;
  conectado: boolean;
}

let e: EstadoOficina = {
  chats: {},
  pendientes: [],
  estados: {},
  activos: {},
  tokens: {},
  reglas: null,
  conectado: true,
};
const oyentes = new Set<() => void>();
function poner(cambio: Partial<EstadoOficina>): void {
  e = { ...e, ...cambio };
  for (const o of oyentes) o();
}
export const estadoOficina = (): EstadoOficina => e;
export const useOficina = (): EstadoOficina =>
  useSyncExternalStore((o) => {
    oyentes.add(o);
    return () => oyentes.delete(o);
  }, estadoOficina);

/** Los mensajes propios de la oficina no están en el contrato original. */
export const enviar = (m: { type: string } & Record<string, unknown>): void =>
  transport.send(m as never);

/** Aplica un trozo nuevo de conversación; null si falta algo en medio. */
export function empalmar(
  tengo: ElementoChat[] | undefined,
  desde: number,
  nuevos: ElementoChat[],
  entero: boolean,
): ElementoChat[] | null {
  if (entero) return nuevos;
  if (!tengo || desde > tengo.length) return null;
  return [...tengo.slice(0, desde), ...nuevos];
}

const abiertos = new Set<(m: { carpeta: string; agentId?: number; error?: string }) => void>();
/** Avisa cuando se abre (o no) un agente pedido desde aquí. */
export function alAbrirse(f: (m: { carpeta: string; agentId?: number; error?: string }) => void) {
  abiertos.add(f);
  return () => void abiertos.delete(f);
}

function recibir(m: Record<string, unknown>): void {
  const id = (m.agentId ?? m.id) as number;
  switch (m.type) {
    case 'oficinaChat': {
      const entero = m.entero === true;
      // Un chat que nadie ha abierto no se guarda: se pide entero al abrirlo.
      if (!entero && !e.chats[id]) return;
      const chat = empalmar(e.chats[id], m.desde as number, m.elementos as ElementoChat[], entero);
      if (chat) poner({ chats: { ...e.chats, [id]: chat } });
      else enviar({ type: 'oficinaAbrirChat', agentId: id });
      return;
    }
    case 'oficinaPendientes': {
      const pendientes = m.pendientes as Pendiente[];
      const nuevo = pendientes.find((p) => !e.pendientes.some((q) => q.id === p.id));
      poner({ pendientes });
      if (nuevo) {
        playChime('permissionRequest');
        avisarWindows(nuevo.agentId, 'te pregunta', nuevo.titulo);
      }
      return;
    }
    case 'oficinaEstado': {
      const estado = m.estado as EstadoAgente;
      const antes = e.estados[estado.agentId];
      poner({ estados: { ...e.estados, [estado.agentId]: estado } });
      if (estado.terminado && antes && !antes.terminado)
        avisarWindows(estado.agentId, 'ha acabado', '');
      return;
    }
    case 'oficinaReglas':
      poner({ reglas: m.reglas as EstadoReglas });
      return;
    case 'oficinaAbierto':
      for (const f of abiertos) f(m as never);
      return;
    case 'agentStatus':
      poner({ activos: { ...e.activos, [id]: m.status === 'active' } });
      return;
    case 'agentToolStart':
      if (!e.activos[id]) poner({ activos: { ...e.activos, [id]: true } });
      return;
    case 'agentContextUsage':
      poner({ tokens: { ...e.tokens, [id]: m.contextTokens as number } });
      return;
    case 'agentClosed': {
      const quitar = <T>(r: Record<number, T>): Record<number, T> =>
        Object.fromEntries(Object.entries(r).filter(([k]) => Number(k) !== id));
      poner({
        chats: quitar(e.chats),
        estados: quitar(e.estados),
        activos: quitar(e.activos),
        tokens: quitar(e.tokens),
      });
      return;
    }
  }
}

transport.onMessage((m) => recibir(m as unknown as Record<string, unknown>));
transport.onStateChange((s) => poner({ conectado: s === 'connected' }));
// Al volver la conexión puede faltar algo en medio: cada chat abierto se pide entero.
onReconnect(transport, () => {
  for (const id of Object.keys(e.chats)) enviar({ type: 'oficinaAbrirChat', agentId: Number(id) });
});

// ── Preferencias de este aparato ────────────────────────────────

export type Tema = 'sistema' | 'claro' | 'oscuro';
const guardado = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const guardar = (k: string, v: string): void => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // Navegación privada: vale para esta vez.
  }
};
export const temaGuardado = (): Tema => (guardado('oficina-tema') as Tema | null) ?? 'sistema';
export function ponerTema(t: Tema): void {
  guardar('oficina-tema', t);
  aplicarTema();
}
const oscuroDelSistema = window.matchMedia('(prefers-color-scheme: dark)');
export function aplicarTema(): void {
  const t = temaGuardado();
  const oscuro = t === 'oscuro' || (t === 'sistema' && oscuroDelSistema.matches);
  document.documentElement.dataset.tema = oscuro ? 'oscuro' : 'claro';
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta)
    meta.content = getComputedStyle(document.documentElement).getPropertyValue('--fondo').trim();
}
oscuroDelSistema.addEventListener('change', aplicarTema);

export const avisosActivos = (): boolean =>
  guardado('oficina-avisos') === 'si' &&
  'Notification' in window &&
  Notification.permission === 'granted';
export async function activarAvisos(si: boolean): Promise<boolean> {
  const vale =
    si && 'Notification' in window && (await Notification.requestPermission()) === 'granted';
  guardar('oficina-avisos', vale ? 'si' : 'no');
  return vale;
}

/** La pantalla dice cómo se llama cada uno y cómo se abre su chat. */
export const pantalla: { nombre: (id: number) => string; abrir: (id: number) => void } = {
  nombre: () => 'Un agente',
  abrir: () => undefined,
};
function avisarWindows(id: number, que: string, detalle: string): void {
  if (document.hasFocus() || !avisosActivos()) return;
  const n = new Notification(`${pantalla.nombre(id)} ${que}`, {
    body: detalle.slice(0, 140),
    tag: `oficina-${String(id)}`,
    icon: '/icons/icon-256.png?v=2',
    silent: true, // El sonido lo pone la oficina.
  });
  n.onclick = () => {
    window.focus();
    pantalla.abrir(id);
    n.close();
  };
}
