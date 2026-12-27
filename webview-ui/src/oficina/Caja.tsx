/** Donde se escribe: texto, dictado, archivos, respuesta sugerida, modelo y esfuerzo. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { ESFUERZOS, MODELOS } from '../../../core/src/oficina.js';
import { type Grabacion, grabar, puedeDictar } from './dictado.js';
import { Icono } from './iconos.js';

export interface Envio {
  texto: string;
  archivos: File[];
}
interface CajaProps {
  /** Cambia con el agente: cada uno conserva su borrador. */
  clave: string;
  nombre: string;
  sugerencia?: string;
  rapidas: boolean;
  trabajando: boolean;
  /** Ahora no se puede cambiar de modelo ni de esfuerzo. */
  motorFijo: boolean;
  modelo?: string;
  esfuerzo?: string;
  movil: boolean;
  onEnviar: (e: Envio) => Promise<void> | void;
  onParar: () => void;
  onModelo: (m: { modelo?: string; esfuerzo?: string }) => void;
}

const RAPIDAS = ['Sí', 'No', 'Explícamelo más sencillo', 'Sigue'];
/** Lo que se estaba escribiendo a cada uno, mientras la página esté abierta. */
const borradores = new Map<string, Envio>();

export function Caja(p: CajaProps) {
  const [texto, setTexto] = useState(() => borradores.get(p.clave)?.texto ?? '');
  const [archivos, setArchivos] = useState<File[]>(() => borradores.get(p.clave)?.archivos ?? []);
  const [grabacion, setGrabacion] = useState<Grabacion | null>(null);
  const [estado, setEstado] = useState<'' | 'transcribiendo' | 'enviando'>('');
  const [error, setError] = useState('');
  const [encima, setEncima] = useState(false);
  const caja = useRef<HTMLTextAreaElement>(null);
  const elegir = useRef<HTMLInputElement>(null);

  useEffect(() => void borradores.set(p.clave, { texto, archivos }), [p.clave, texto, archivos]);
  useEffect(() => {
    if (!p.movil) caja.current?.focus();
  }, [p.movil]);
  useLayoutEffect(() => {
    const t = caja.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = `${String(Math.min(t.scrollHeight, 220))}px`;
  }, [texto, p.sugerencia]);
  // Al cambiar de agente a media frase, el micrófono se apaga.
  const grabando = useRef<Grabacion | null>(null);
  grabando.current = grabacion;
  useEffect(() => () => grabando.current?.cancelar(), []);

  const sugerida =
    p.sugerencia && p.sugerencia.toLowerCase().startsWith(texto.toLowerCase()) && !grabacion
      ? p.sugerencia
      : undefined;
  const completar = useCallback(() => {
    if (!sugerida) return;
    setTexto(sugerida);
    caja.current?.focus();
  }, [sugerida]);

  const mandar = async (t = texto): Promise<void> => {
    if ((!t.trim() && archivos.length === 0) || estado) return;
    setError('');
    setEstado('enviando');
    try {
      await p.onEnviar({ texto: t.trim(), archivos: t === texto ? archivos : [] });
      if (t === texto) {
        borradores.delete(p.clave);
        setTexto('');
        setArchivos([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setEstado('');
    }
  };

  const dictar = async (): Promise<void> => {
    setError('');
    if (!grabacion) {
      try {
        setGrabacion(await grabar());
      } catch {
        setError('No puedo usar el micrófono: dale permiso en el navegador.');
      }
      return;
    }
    setGrabacion(null);
    setEstado('transcribiendo');
    try {
      const dicho = await grabacion.acabar();
      if (dicho) setTexto((t) => (t.trim() ? `${t.trimEnd()} ${dicho}` : dicho));
      else setError('No te he oído bien. Prueba otra vez.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setEstado('');
      caja.current?.focus();
    }
  };

  const anadir = (lista: FileList | null | undefined): void => {
    if (lista?.length) setArchivos((a) => [...a, ...Array.from(lista)]);
  };

  return (
    <div
      className="of-caja"
      data-encima={encima || undefined}
      onDragOver={(ev) => {
        if (!ev.dataTransfer.types.includes('Files')) return;
        ev.preventDefault();
        setEncima(true);
      }}
      onDragLeave={() => setEncima(false)}
      onDrop={(ev) => {
        ev.preventDefault();
        setEncima(false);
        anadir(ev.dataTransfer.files);
      }}
    >
      {p.rapidas && !texto && !grabacion && (
        <div className="of-rapidas">
          {RAPIDAS.map((r) => (
            <button key={r} onClick={() => void mandar(r)}>
              {r}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p className="of-error" role="alert">
          {error}
        </p>
      )}
      <div className="of-escribir">
        {archivos.length > 0 && (
          <div className="of-adjuntos">
            {archivos.map((f, i) => (
              <span key={i}>
                {f.name}
                <button
                  aria-label={`Quitar ${f.name}`}
                  onClick={() => setArchivos(archivos.filter((_, j) => j !== i))}
                >
                  <Icono de="cerrar" size={14} />
                </button>
              </span>
            ))}
          </div>
        )}
        {grabacion ? (
          <Escuchando grabacion={grabacion} />
        ) : (
          <div className="of-texto-caja">
            {sugerida && (
              <div className="of-fantasma" aria-hidden>
                <span>{texto}</span>
                {sugerida.slice(texto.length)}
              </div>
            )}
            <textarea
              ref={caja}
              rows={1}
              value={texto}
              aria-label={`Escribir a ${p.nombre}`}
              aria-description={
                sugerida ? `Sugerencia: ${sugerida}. Tabulador para usarla` : undefined
              }
              placeholder={
                sugerida
                  ? ''
                  : estado === 'transcribiendo'
                    ? 'Escribiendo lo que has dicho…'
                    : `Escribe a ${p.nombre}…`
              }
              onChange={(ev) => setTexto(ev.target.value)}
              onPaste={(ev) => {
                if (ev.clipboardData.files.length === 0) return;
                ev.preventDefault();
                anadir(ev.clipboardData.files);
              }}
              onKeyDown={(ev) => {
                if (ev.nativeEvent.isComposing) return;
                if (ev.key === 'Tab' && !ev.shiftKey && sugerida && sugerida !== texto) {
                  ev.preventDefault();
                  completar();
                } else if (ev.key === 'Enter' && !ev.shiftKey && !p.movil) {
                  ev.preventDefault();
                  void mandar();
                }
              }}
            />
            {sugerida && sugerida !== texto && (
              <button className="of-tab" onClick={completar}>
                {p.movil ? 'Usar' : 'Tab'}
              </button>
            )}
          </div>
        )}
        <div className="of-mandos">
          <button
            className="of-icono"
            aria-label="Añadir archivos"
            title="Añadir archivos (o arrástralos aquí)"
            onClick={() => elegir.current?.click()}
          >
            <Icono de="clip" />
          </button>
          <input
            ref={elegir}
            type="file"
            multiple
            hidden
            onChange={(ev) => {
              anadir(ev.target.files);
              ev.target.value = '';
            }}
          />
          <select
            aria-label="Modelo"
            disabled={p.motorFijo}
            value={MODELOS.find((m) => p.modelo?.includes(m.id))?.id ?? ''}
            onChange={(ev) => p.onModelo({ modelo: ev.target.value })}
          >
            <option value="" disabled hidden>
              Modelo
            </option>
            {MODELOS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nombre}
              </option>
            ))}
          </select>
          <select
            aria-label="Esfuerzo"
            disabled={p.motorFijo}
            value={p.esfuerzo ?? ''}
            onChange={(ev) => p.onModelo({ esfuerzo: ev.target.value })}
          >
            <option value="" disabled hidden>
              Esfuerzo
            </option>
            {ESFUERZOS.map((x) => (
              <option key={x.id} value={x.id}>
                {x.nombre}
              </option>
            ))}
          </select>
          <span className="of-hueco" />
          {grabacion && (
            <button
              className="of-icono"
              aria-label="Descartar lo dictado"
              onClick={() => {
                grabacion.cancelar();
                setGrabacion(null);
              }}
            >
              <Icono de="cerrar" />
            </button>
          )}
          <button
            className="of-icono micro"
            aria-label={grabacion ? 'Parar y pasar a texto' : 'Dictar'}
            title={
              puedeDictar()
                ? 'Dictar: se procesa en tu ordenador'
                : 'Para dictar, abre la oficina en el ordenador o con la dirección segura (https)'
            }
            aria-pressed={!!grabacion}
            disabled={!puedeDictar() || estado !== ''}
            data-ocupado={estado === 'transcribiendo' || undefined}
            onClick={() => void dictar()}
          >
            <Icono de={grabacion ? 'ok' : 'micro'} />
          </button>
          {p.trabajando && !texto.trim() ? (
            <button
              className="of-icono enviar"
              aria-label="Parar"
              title="Parar"
              onClick={p.onParar}
            >
              <Icono de="parar" />
            </button>
          ) : (
            <button
              className="of-icono enviar"
              aria-label="Enviar"
              title="Enviar"
              disabled={(!texto.trim() && archivos.length === 0) || estado !== '' || !!grabacion}
              onClick={() => void mandar()}
            >
              <Icono de="enviar" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Escuchando({ grabacion }: { grabacion: Grabacion }) {
  const [t, setT] = useState(0);
  const [niveles, setNiveles] = useState<number[]>(() => new Array<number>(28).fill(0));
  useEffect(() => {
    const inicio = Date.now();
    const reloj = setInterval(() => {
      setT(Math.floor((Date.now() - inicio) / 1000));
      setNiveles((n) => [...n.slice(1), grabacion.nivel()]);
    }, 90);
    return () => clearInterval(reloj);
  }, [grabacion]);
  return (
    <div className="of-escuchando" role="status">
      <span>
        {Math.floor(t / 60)}:{String(t % 60).padStart(2, '0')}
      </span>
      <div aria-hidden>
        {niveles.map((n, i) => (
          <i key={i} style={{ height: `${String(12 + n * 88)}%` }} />
        ))}
      </div>
      <span>Te escucho</span>
    </div>
  );
}
