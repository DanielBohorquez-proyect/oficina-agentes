/** El nombre, el estado y el «?» o la marca que flotan sobre cada personaje. */
import type { RefObject } from 'react';

import { CHARACTER_SITTING_OFFSET_PX, TOOL_OVERLAY_VERTICAL_OFFSET } from '../constants.js';
import { useFrameTick } from '../hooks/useFrameTick.js';
import type { OfficeState } from '../office/engine/officeState.js';
import { overlayProjection } from '../office/projection.js';
import { CharacterState } from '../office/types.js';
import { type Ficha, haciendo } from './ficha.js';

interface EtiquetasProps {
  os: OfficeState;
  fichas: readonly Ficha[];
  contenedor: RefObject<HTMLDivElement | null>;
  zoom: number;
  panRef: RefObject<{ x: number; y: number }>;
  elegido: number | null;
  onAbrir: (f: Ficha) => void;
}

export function Etiquetas({
  os,
  fichas,
  contenedor,
  zoom,
  panRef,
  elegido,
  onAbrir,
}: EtiquetasProps) {
  useFrameTick();
  const el = contenedor.current;
  if (!el) return null;
  const dpr = window.devicePixelRatio || 1;
  const p = overlayProjection(
    os.getLayout(),
    el.getBoundingClientRect(),
    zoom,
    panRef.current,
    dpr,
  );
  return (
    <>
      {fichas.map((f) => {
        const ch = os.characters.get(f.personaje);
        if (!ch) return null;
        const sentado = ch.state === CharacterState.TYPE ? CHARACTER_SITTING_OFFSET_PX : 0;
        const x = p.toScreenX(ch.x);
        const y = p.toScreenY(ch.y + sentado - TOOL_OVERLAY_VERTICAL_OFFSET);
        const llama = f.situacion === 'pregunta' || f.situacion === 'hecho';
        return (
          <button
            key={f.personaje}
            className="of-etiqueta"
            data-situacion={f.situacion}
            data-elegido={elegido === f.personaje || undefined}
            data-testid="etiqueta"
            style={{
              transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`,
              zIndex: llama ? 3 : f.situacion === 'descanso' ? 1 : 2,
              ['--tono' as string]: f.tono,
            }}
            onClick={() => onAbrir(f)}
          >
            {llama && (
              <span
                className="of-globo"
                role="img"
                aria-label={f.situacion === 'pregunta' ? 'Te pregunta' : 'Ha acabado'}
              >
                {f.situacion === 'pregunta' ? (
                  '?'
                ) : (
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
                    <path d="M5 12.500l4.500 4.500L19 7" />
                  </svg>
                )}
              </span>
            )}
            <span className="of-nombre">
              {f.situacion !== 'descanso' && <i aria-hidden />}
              {f.nombre}
            </span>
            {f.situacion === 'trabajando' && (
              <span className="of-haciendo">{haciendo(ch.currentTool)}</span>
            )}
          </button>
        );
      })}
    </>
  );
}
