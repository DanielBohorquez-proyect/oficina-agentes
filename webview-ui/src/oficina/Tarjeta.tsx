/** Lo que un agente espera de ti: un permiso, una pregunta o un plan. */
import { useState } from 'react';

import type { Cambio, Pendiente } from '../../../core/src/oficina.js';
import { enviar } from './estado.js';
import { Texto } from './Texto.js';

const LINEAS_A_LA_VISTA = 14;
const nombreDe = (ruta: string): string => ruta.split(/[\\/]/).pop() ?? ruta;

export function VerCambio({ cambio, abierto = false }: { cambio: Cambio; abierto?: boolean }) {
  const [todo, setTodo] = useState(false);
  const lineas = todo ? cambio.lineas : cambio.lineas.slice(0, LINEAS_A_LA_VISTA);
  return (
    <details className="of-cambio" open={abierto}>
      <summary title={cambio.archivo}>
        <span className="of-archivo">{nombreDe(cambio.archivo)}</span>
        {cambio.nuevo && <span className="of-nuevo">nuevo</span>}
        <span className="of-mas">+{cambio.mas}</span>
        <span className="of-menos">−{cambio.menos}</span>
      </summary>
      <div className="of-diff">
        {lineas.map((l, i) => (
          <div key={i} data-t={l.t}>
            <span aria-hidden>{l.t === '-' ? '−' : l.t}</span>
            {l.x || ' '}
          </div>
        ))}
      </div>
      {cambio.lineas.length > lineas.length && (
        <button className="of-enlace" onClick={() => setTodo(true)}>
          Ver las {cambio.lineas.length} líneas
        </button>
      )}
    </details>
  );
}

function Preguntas({ p }: { p: Pendiente }) {
  const preguntas = p.preguntas ?? [];
  const [elegido, setElegido] = useState<Record<string, string[]>>({});
  const [otra, setOtra] = useState<Record<string, string>>({});
  const respuesta = (q: string): string =>
    [...(elegido[q] ?? []), ...(otra[q]?.trim() ? [otra[q].trim()] : [])].join(', ');
  const responder = (r: Record<string, string>): void =>
    enviar({ type: 'oficinaResponder', id: p.id, accion: 'si', respuestas: r });
  // Una sola pregunta de una sola respuesta: con tocarla basta.
  const directa = preguntas.length === 1 && !preguntas[0].multiSelect;

  return (
    <>
      {preguntas.map((q) => (
        <fieldset key={q.question} className="of-pregunta">
          <legend>{q.question}</legend>
          {q.options.map((o) => {
            const marcada = elegido[q.question]?.includes(o.label) ?? false;
            return (
              <button
                key={o.label}
                className="of-opcion"
                aria-pressed={directa ? undefined : marcada}
                onClick={() => {
                  if (directa) return responder({ [q.question]: o.label });
                  const antes = elegido[q.question] ?? [];
                  const ahora = marcada
                    ? antes.filter((x) => x !== o.label)
                    : q.multiSelect
                      ? [...antes, o.label]
                      : [o.label];
                  setElegido({ ...elegido, [q.question]: ahora });
                }}
              >
                <strong>{o.label}</strong>
                {o.description && <span>{o.description}</span>}
              </button>
            );
          })}
          <input
            className="of-campo"
            placeholder="Otra respuesta…"
            aria-label={`Otra respuesta a: ${q.question}`}
            value={otra[q.question] ?? ''}
            onChange={(ev) => setOtra({ ...otra, [q.question]: ev.target.value })}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' && directa && respuesta(q.question))
                responder({ [q.question]: respuesta(q.question) });
            }}
          />
        </fieldset>
      ))}
      <div className="of-botones">
        {(!directa || !!respuesta(preguntas[0].question)) && (
          <button
            className="of-boton principal"
            disabled={preguntas.some((q) => !respuesta(q.question))}
            onClick={() =>
              responder(
                Object.fromEntries(preguntas.map((q) => [q.question, respuesta(q.question)])),
              )
            }
          >
            Contestar
          </button>
        )}
        <button
          className="of-boton"
          onClick={() =>
            responder(
              Object.fromEntries(
                preguntas.map((q) => [
                  q.question,
                  'Explícamelo más sencillo, con un ejemplo, y vuelve a preguntármelo.',
                ]),
              ),
            )
          }
        >
          Explícamelo más sencillo
        </button>
      </div>
    </>
  );
}

export function Tarjeta({ p }: { p: Pendiente }) {
  const contestar = (accion: string): void =>
    enviar({ type: 'oficinaResponder', id: p.id, accion });
  return (
    <section className="of-tarjeta" data-tipo={p.tipo} data-testid="tarjeta" aria-live="assertive">
      {p.tipo === 'pregunta' ? (
        <Preguntas p={p} />
      ) : (
        <>
          <h3>{p.titulo}</h3>
          {p.delicado && (
            <p className="of-delicado">{p.delicado}: esto te lo preguntaré siempre.</p>
          )}
          {p.cambio ? (
            <VerCambio cambio={p.cambio} abierto />
          ) : p.tipo === 'plan' ? (
            <div className="of-plan">
              <Texto>{p.detalle ?? ''}</Texto>
            </div>
          ) : (
            p.detalle && <pre className="of-orden">{p.detalle}</pre>
          )}
          <div className="of-botones">
            <button className="of-boton principal" onClick={() => contestar('si')}>
              Sí
            </button>
            {p.regla && (
              <button
                className="of-boton"
                onClick={() => contestar('siempre')}
                title={`Guarda esta regla: ${p.regla}`}
              >
                Permitir siempre
              </button>
            )}
            <button className="of-boton" onClick={() => contestar('no')}>
              No
            </button>
            <button className="of-boton" onClick={() => contestar('sencillo')}>
              Explícamelo más sencillo
            </button>
          </div>
          {p.regla && (
            <p className="of-regla">
              «Permitir siempre» guarda <code>{p.regla}</code>
            </p>
          )}
        </>
      )}
    </section>
  );
}
