/** La oficina: la sala con los agentes y, a la derecha, el chat de quien pulses. */
import './oficina.css';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useEditorActions } from '../hooks/useEditorActions.js';
import { useExtensionMessages } from '../hooks/useExtensionMessages.js';
import { useIsMobile } from '../hooks/useIsMobile.js';
import { useKeyboardViewport } from '../hooks/useKeyboardViewport.js';
import { OfficeCanvas } from '../office/components/OfficeCanvas.js';
import { EditorState } from '../office/editor/editorState.js';
import { OfficeState } from '../office/engine/officeState.js';
import { TILE_SIZE } from '../office/types.js';
import { Ajustes } from './Ajustes.js';
import { Chat } from './Chat.js';
import { aplicarTema, pantalla, useOficina } from './estado.js';
import { Etiquetas } from './Etiquetas.js';
import { type Ficha, QUE_HACE, type Situacion } from './ficha.js';
import { Icono } from './iconos.js';
import { agentesConfigurados, colocar, dejarDescansar, hacerFichas } from './personajes.js';
import { Retrato } from './Retrato.js';

aplicarTema();

const os = new OfficeState();
const dameOs = (): OfficeState => os;
const editor = new EditorState();
const nada = (): void => undefined;

/** Lo que tapa la barra de arriba, en píxeles de pantalla. */
const BARRA = 64;

type Panel = { tipo: 'chat'; clave: string } | { tipo: 'ajustes' } | null;
/** Una ficha se sigue por su agente o, si descansa, por su carpeta. */
const claveDe = (f: Ficha): string => (f.id === undefined ? `d:${f.carpeta ?? ''}` : `a:${String(f.id)}`);

export function Oficina() {
  const movil = useIsMobile();
  const teclado = useKeyboardViewport(movil);
  // Solo por la cámara: esta oficina no se edita.
  const { panRef, setLastSavedLayout } = useEditorActions(dameOs, editor);
  const { agents, layoutReady, directories, officeReadOnly, terminalAgentIds } =
    useExtensionMessages(dameOs, setLastSavedLayout);
  const { pendientes, estados, activos, conectado } = useOficina();
  const [panel, setPanel] = useState<Panel>(null);
  const [eligiendo, setEligiendo] = useState(false);
  const contenedor = useRef<HTMLDivElement>(null);

  const carpetas = useMemo(() => agentesConfigurados(directories), [directories]);
  const situacion = useCallback(
    (id: number): Situacion => {
      if (pendientes.some((p) => p.agentId === id) || estados[id]?.aviso) return 'pregunta';
      if (activos[id]) return 'trabajando';
      return estados[id]?.terminado ? 'hecho' : 'libre';
    },
    [pendientes, estados, activos],
  );
  const fichas = useMemo(
    () =>
      layoutReady
        ? hacerFichas(os, { carpetas, agentes: agents, conTerminal: terminalAgentIds, situacion })
        : [],
    [layoutReady, carpetas, agents, terminalAgentIds, situacion],
  );

  // Cada uno a su sitio cuando alguien llega, se va o cambia la forma de la pantalla.
  const quienes = fichas.map((f) => `${String(f.personaje)}${f.nombre}`).join('|');
  const fichasRef = useRef(fichas);
  fichasRef.current = fichas;
  useEffect(() => {
    if (!layoutReady) return;
    colocar(os, fichasRef.current, carpetas, movil);
    dejarDescansar(os);
    const reloj = setInterval(() => dejarDescansar(os), 1000);
    return () => clearInterval(reloj);
  }, [layoutReady, quienes, carpetas, movil]);

  const zoom = useZoomQueEncaja(contenedor, panRef, `${quienes}${String(movil)}${String(layoutReady)}`);

  const abrir = useCallback((f: Ficha) => {
    setEligiendo(false);
    setPanel({ tipo: 'chat', clave: claveDe(f) });
  }, []);
  useEffect(() => {
    pantalla.nombre = (id) => fichasRef.current.find((f) => f.id === id)?.nombre ?? 'Un agente';
    pantalla.abrir = (id) => setPanel({ tipo: 'chat', clave: `a:${String(id)}` });
  }, []);
  useEffect(() => {
    const tecla = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape' || ev.defaultPrevented) return;
      if ((ev.target as HTMLElement).closest('.xterm')) return;
      setPanel(null);
      setEligiendo(false);
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, []);

  const ficha = panel?.tipo === 'chat' ? fichas.find((f) => claveDe(f) === panel.clave) : undefined;
  const elegido = ficha?.personaje ?? null;
  const pulsar = useCallback(
    (id: number) => {
      // La cámara no persigue a nadie: siempre se ven todos.
      os.selectedAgentId = null;
      os.clearCameraTarget();
      const dueno = os.terminalOwnerOf(id);
      const f = fichasRef.current.find((x) => x.personaje === dueno);
      if (f) abrir(f);
    },
    [abrir],
  );

  const teNecesitan = [
    ...fichas.filter((f) => f.situacion === 'pregunta'),
    ...fichas.filter((f) => f.situacion === 'hecho'),
  ];
  const descansan = fichas.filter((f) => f.situacion === 'descanso');

  return (
    <div
      className="oficina"
      data-panel={panel ? 'abierto' : undefined}
      style={movil && teclado.clampHeight ? { height: teclado.clampHeight } : undefined}
    >
      <main ref={contenedor}>
        {layoutReady ? (
          <>
            <OfficeCanvas
              officeState={os}
              onClick={pulsar}
              isEditMode={false}
              editorState={editor}
              onEditorTileAction={nada}
              onEditorEraseAction={nada}
              onEditorSelectionChange={nada}
              onDeleteSelected={nada}
              onRotateSelected={nada}
              onDrop={nada}
              editorTick={0}
              zoom={zoom}
              onZoomChange={nada}
              panRef={panRef}
              showAreas={false}
              activeAreaLabel={null}
              readOnly
            />
            <Etiquetas
              os={os}
              fichas={fichas}
              contenedor={contenedor}
              zoom={zoom}
              panRef={panRef}
              elegido={elegido}
              onAbrir={abrir}
            />
          </>
        ) : (
          <p className="of-cargando">Abriendo la oficina…</p>
        )}

        <nav className="of-barra">
          <div className="of-bandeja" data-testid="bandeja" role="status">
            {!conectado ? (
              <span className="of-tranquilo">Sin conexión. Reintentando…</span>
            ) : officeReadOnly ? (
              <span className="of-tranquilo">Solo mirar: ábrela con tu enlace completo</span>
            ) : teNecesitan.length === 0 ? (
              <span className="of-tranquilo">Nadie te necesita ahora</span>
            ) : (
              <>
                <span className="of-necesitan">Te necesitan</span>
                {teNecesitan.map((f) => (
                  <button key={f.personaje} data-situacion={f.situacion} onClick={() => abrir(f)}>
                    <b aria-hidden>{f.situacion === 'pregunta' ? '?' : '✓'}</b>
                    {f.nombre}
                    <small>{QUE_HACE[f.situacion]}</small>
                  </button>
                ))}
              </>
            )}
          </div>
          <button
            className="of-icono relleno"
            aria-label="Llamar a un agente"
            title="Llamar a un agente"
            aria-expanded={eligiendo}
            disabled={officeReadOnly}
            onClick={() => setEligiendo(!eligiendo)}
          >
            <Icono de="mas" />
          </button>
          <button
            className="of-icono fondo"
            aria-label="Ajustes"
            title="Ajustes"
            onClick={() => setPanel(panel?.tipo === 'ajustes' ? null : { tipo: 'ajustes' })}
          >
            <Icono de="ajustes" />
          </button>
        </nav>

        {eligiendo && (
          <div className="of-elegir" data-testid="elegir">
            <h2>¿Con quién hablas?</h2>
            {descansan.length === 0 && <p>Todos están ya en su mesa.</p>}
            {descansan.map((f) => (
              <button key={f.personaje} onClick={() => abrir(f)}>
                <Retrato ficha={f} size={40} />
                {f.nombre}
              </button>
            ))}
          </div>
        )}
      </main>

      {panel?.tipo === 'ajustes' && <Ajustes carpetas={carpetas} onCerrar={() => setPanel(null)} />}
      {ficha && !officeReadOnly && (
        <Chat
          key={ficha.carpeta ?? ficha.id}
          ficha={ficha}
          movil={movil}
          onCerrar={() => setPanel(null)}
          onAbierto={(id) => setPanel({ tipo: 'chat', clave: `a:${String(id)}` })}
        />
      )}
    </div>
  );
}

/** El mayor aumento entero con el que cabe la sala entera, centrada bajo la barra. */
function useZoomQueEncaja(
  contenedor: React.RefObject<HTMLDivElement | null>,
  panRef: React.RefObject<{ x: number; y: number }>,
  cambios: string,
): number {
  const [zoom, setZoom] = useState(3);
  useEffect(() => {
    const el = contenedor.current;
    if (!el) return;
    const medir = (): void => {
      const { cols, rows } = os.getLayout();
      const dpr = window.devicePixelRatio || 1;
      const ancho = (el.clientWidth * dpr) / (cols * TILE_SIZE);
      const alto = ((el.clientHeight - BARRA) * dpr) / (rows * TILE_SIZE);
      setZoom(Math.max(1, Math.floor(Math.min(ancho, alto))));
      panRef.current = { x: 0, y: (BARRA * dpr) / 2 };
    };
    medir();
    const ojo = new ResizeObserver(medir);
    ojo.observe(el);
    return () => ojo.disconnect();
  }, [contenedor, panRef, cambios]);
  return zoom;
}
