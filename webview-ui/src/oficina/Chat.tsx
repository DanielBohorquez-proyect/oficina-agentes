/** El chat de un agente, a la derecha de la sala (en el móvil, a pantalla completa). */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
  archivosDelTurno,
  type ElementoChat,
  type Pendiente,
  TOKENS_CHAT_LARGO,
} from '../../../core/src/oficina.js';
import { TerminalPane } from '../components/TerminalPane.js';
import { useConversations } from '../conversations/useConversations.js';
import { uploadFile } from '../terminal/fileSending.js';
import { transport } from '../transport/index.js';
import { Caja, type Envio } from './Caja.js';
import { alAbrirse, enviar, useOficina } from './estado.js';
import { type Ficha, QUE_HACE } from './ficha.js';
import { Icono } from './iconos.js';
import { Retrato } from './Retrato.js';
import { Tarjeta, VerCambio } from './Tarjeta.js';
import { Texto } from './Texto.js';

const A_LA_VISTA = 120;

type Accion = Extract<ElementoChat, { k: 'accion' }>;
type Bloque = Exclude<ElementoChat, Accion> | { k: 'acciones'; id: string; lista: Accion[] };

/** Las acciones seguidas van juntas, para que se lea la conversación. */
function enBloques(elementos: readonly ElementoChat[]): Bloque[] {
  const out: Bloque[] = [];
  for (const el of elementos) {
    const ultimo = out[out.length - 1];
    if (el.k !== 'accion') out.push(el);
    else if (ultimo?.k === 'acciones') ultimo.lista.push(el);
    else out.push({ k: 'acciones', id: el.id, lista: [el] });
  }
  return out;
}

const VERBOS: Record<Accion['clase'], [string, string]> = {
  leer: ['leído un archivo', 'leído # archivos'],
  buscar: ['hecho una búsqueda', 'hecho # búsquedas'],
  cambiar: ['cambiado un archivo', 'hecho # cambios'],
  ejecutar: ['ejecutado una orden', 'ejecutado # órdenes'],
  web: ['mirado en internet', 'mirado # páginas'],
  ayuda: ['pedido ayuda', 'pedido ayuda # veces'],
  otro: ['hecho un paso', 'hecho # pasos'],
};
function resumenDe(lista: readonly Accion[]): string {
  const cuenta = new Map<Accion['clase'], number>();
  for (const a of lista) cuenta.set(a.clase, (cuenta.get(a.clase) ?? 0) + 1);
  const partes = [...cuenta].map(([k, n]) => VERBOS[k][n === 1 ? 0 : 1].replace('#', String(n)));
  const ultimo = partes.pop() ?? '';
  return `Ha ${partes.length ? `${partes.join(', ')} y ${ultimo}` : ultimo}`;
}

function Acciones({ lista }: { lista: Accion[] }) {
  const cambios = lista.filter((a) => a.cambio && a.estado === 'ok');
  const fallos = lista.filter((a) => a.estado === 'error').length;
  const enCurso = lista.find((a) => a.estado === 'en-curso');
  return (
    <div className="of-acciones">
      <details>
        <summary>
          {enCurso ? <span className="of-vivo">{enCurso.titulo}</span> : resumenDe(lista)}
          {fallos > 0 && <em>{fallos === 1 ? 'uno falló' : `${String(fallos)} fallaron`}</em>}
        </summary>
        <ol>
          {lista.map((a) => (
            <li key={a.id} data-estado={a.estado}>
              <span>{a.titulo}</span>
              {a.detalle && <code>{a.detalle}</code>}
              {a.estado === 'error' && a.salida && <pre>{a.salida}</pre>}
            </li>
          ))}
        </ol>
      </details>
      {cambios.map((a) => a.cambio && <VerCambio key={a.id} cambio={a.cambio} />)}
    </div>
  );
}

function Conversacion({
  elementos,
  pendientes,
  trabajando,
  nombre,
}: {
  elementos: ElementoChat[] | undefined;
  pendientes: Pendiente[];
  trabajando: boolean;
  nombre: string;
}) {
  const [cuantos, setCuantos] = useState(A_LA_VISTA);
  const zona = useRef<HTMLDivElement>(null);
  const abajo = useRef(true);
  const esperando = pendientes.length > 0;
  const visibles = useMemo(() => {
    let lista = (elementos ?? []).slice(-cuantos);
    // Lo que espera tu respuesta ya está en la tarjeta: no se repite como acción.
    if (esperando) lista = lista.filter((x) => x.k !== 'accion' || x.estado !== 'en-curso');
    return enBloques(lista);
  }, [elementos, cuantos, esperando]);
  const tocados = useMemo(() => archivosDelTurno(elementos ?? []), [elementos]);

  useLayoutEffect(() => {
    const z = zona.current;
    if (z && abajo.current) z.scrollTop = z.scrollHeight;
  }, [visibles, pendientes, trabajando]);
  // Al encoger la zona (teclado del móvil, caja que crece) se sigue viendo el final.
  useEffect(() => {
    const z = zona.current;
    if (!z) return;
    const ojo = new ResizeObserver(() => {
      if (abajo.current) z.scrollTop = z.scrollHeight;
    });
    ojo.observe(z);
    return () => ojo.disconnect();
  }, []);

  return (
    <div
      ref={zona}
      className="of-charla"
      data-testid="charla"
      onScroll={(ev) => {
        const z = ev.currentTarget;
        abajo.current = z.scrollHeight - z.scrollTop - z.clientHeight < 60;
      }}
    >
      {elementos && elementos.length > cuantos && (
        <button className="of-enlace" onClick={() => setCuantos(cuantos + 300)}>
          Ver lo anterior
        </button>
      )}
      {elementos?.length === 0 && pendientes.length === 0 && !trabajando && (
        <p className="of-vacio">Dile a {nombre} qué necesitas.</p>
      )}
      {visibles.map((b) => {
        switch (b.k) {
          case 'yo':
            return (
              <div key={b.id} className="of-yo">
                {b.texto}
              </div>
            );
          case 'agente':
            return (
              <div key={b.id} className="of-agente">
                <Texto>{b.texto}</Texto>
              </div>
            );
          case 'acciones':
            return <Acciones key={b.id} lista={b.lista} />;
          case 'aviso':
            return (
              <p key={b.id} className="of-aviso">
                {b.texto}
              </p>
            );
        }
      })}
      {!trabajando && pendientes.length === 0 && tocados.length > 0 && (
        <section className="of-resumen" data-testid="resumen">
          <h3>
            {tocados.length === 1
              ? 'Ha cambiado un archivo'
              : `Ha cambiado ${String(tocados.length)} archivos`}
          </h3>
          <ul>
            {tocados.map((a) => (
              <li key={a.archivo} title={a.archivo}>
                <span className="of-archivo">{a.archivo.split(/[\\/]/).pop()}</span>
                {a.nuevo && <span className="of-nuevo">nuevo</span>}
                <span className="of-mas">+{a.mas}</span>
                <span className="of-menos">−{a.menos}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {pendientes.map((p) => (
        <Tarjeta key={p.id} p={p} />
      ))}
      {trabajando && pendientes.length === 0 && (
        <p className="of-pensando" role="status">
          <i />
          <i />
          <i />
          <span>Trabajando</span>
        </p>
      )}
    </div>
  );
}

const RELATIVO = new Intl.RelativeTimeFormat('es', { numeric: 'auto', style: 'short' });
function hace(cuando: number): string {
  const min = Math.round((Date.now() - cuando) / 60_000);
  if (min < 60) return RELATIVO.format(-min, 'minute');
  if (min < 1440) return RELATIVO.format(-Math.round(min / 60), 'hour');
  return RELATIVO.format(-Math.round(min / 1440), 'day');
}

/** Las conversaciones anteriores de un agente, para seguir una. */
function Anteriores({
  carpeta,
  onSeguir,
}: {
  carpeta: string;
  onSeguir: (sesion: string) => void;
}) {
  const lista = useConversations(true);
  const suyas = lista?.directories
    .find((d) => d.path === carpeta)
    ?.conversations.filter((x) => x.agentId === undefined);
  if (!lista || !suyas?.length) return null;
  return (
    <section className="of-anteriores">
      <h3>O sigue donde lo dejasteis</h3>
      {suyas.slice(0, 4).map((x) => (
        <button key={x.sessionId} onClick={() => onSeguir(x.sessionId)}>
          <span>{x.title}</span>
          <time>{hace(x.updatedAt)}</time>
        </button>
      ))}
    </section>
  );
}

interface ChatProps {
  ficha: Ficha;
  movil: boolean;
  onCerrar: () => void;
}

export function Chat({ ficha, movil, onCerrar }: ChatProps) {
  const { id, carpeta } = ficha;
  const { chats, pendientes, estados, tokens } = useOficina();
  const [terminal, setTerminal] = useState(false);
  const [seguro, setSeguro] = useState(false);
  const [largoVisto, setLargoVisto] = useState(false);
  const [abriendo, setAbriendo] = useState(false);
  const [alNacer, setAlNacer] = useState<{ modelo?: string; esfuerzo?: string }>({});
  const estado = id === undefined ? undefined : estados[id];
  const suyos = pendientes.filter((p) => p.agentId === id);
  const trabajando = ficha.situacion === 'trabajando';
  const elementos = id === undefined ? undefined : chats[id];

  useEffect(() => {
    if (id !== undefined) enviar({ type: 'oficinaAbrirChat', agentId: id });
  }, [id]);
  const terminado = estado?.terminado;
  useEffect(() => {
    if (id !== undefined && terminado) enviar({ type: 'oficinaVisto', agentId: id });
  }, [id, terminado]);

  const abrir = (e: Envio, extra: Record<string, unknown> = alNacer): Promise<void> =>
    new Promise((ok, mal) => {
      setAbriendo(true);
      const dejar = alAbrirse((m) => {
        if (m.carpeta !== carpeta) return;
        dejar();
        setAbriendo(false);
        if (m.agentId === undefined) return mal(new Error(m.error ?? 'No he podido abrirlo.'));
        ok();
        if (e.archivos.length) void mandarA(m.agentId, e);
      });
      enviar({
        type: 'oficinaAbrir',
        carpeta,
        ...extra,
        // Con archivos, el mensaje espera a que estén subidos.
        ...(e.archivos.length ? {} : { texto: e.texto }),
      });
    });

  const mandarA = async (a: number, e: Envio): Promise<void> => {
    let rutas: string[];
    try {
      rutas = await Promise.all(e.archivos.map((f) => uploadFile(a, f)));
    } catch {
      throw new Error('No he podido subir el archivo. Prueba otra vez o quítalo.');
    }
    enviar({ type: 'oficinaEscribir', agentId: a, texto: [e.texto, ...rutas].join('\n').trim() });
  };

  const largo = id !== undefined && (tokens[id] ?? 0) > TOKENS_CHAT_LARGO;

  return (
    <aside className="of-chat" aria-label={`Chat con ${ficha.nombre}`} data-testid="chat">
      <header>
        <button className="of-icono" aria-label="Cerrar el chat" title="Cerrar" onClick={onCerrar}>
          <Icono de={movil ? 'volver' : 'cerrar'} />
        </button>
        <Retrato ficha={ficha} size={40} />
        <div>
          <h2>{ficha.nombre}</h2>
          <p data-situacion={ficha.situacion}>{QUE_HACE[ficha.situacion]}</p>
        </div>
        {id !== undefined && ficha.escribible && (
          <>
            <button
              className="of-icono"
              aria-label={terminal ? 'Volver al chat' : 'Ver la terminal'}
              title={terminal ? 'Volver al chat' : 'Ver la terminal'}
              aria-pressed={terminal}
              onClick={() => setTerminal(!terminal)}
            >
              <Icono de="terminal" />
            </button>
            <button
              className={seguro ? 'of-boton' : 'of-icono'}
              aria-label="Mandar a descansar"
              title="Mandar a descansar: cierra este chat (podrás seguirlo luego)"
              onBlur={() => setSeguro(false)}
              onClick={() => {
                if (trabajando && !seguro) return setSeguro(true);
                transport.send({ type: 'closeAgent', id });
                onCerrar();
              }}
            >
              {seguro ? 'Está trabajando. ¿Cerrar?' : <Icono de="descansar" />}
            </button>
          </>
        )}
      </header>

      {terminal && id !== undefined ? (
        <div className="of-terminal">
          <TerminalPane agentId={id} isActive fontSizePx={movil ? 11 : 13} />
        </div>
      ) : (
        <>
          {estado?.limpiando ? (
            <div className="of-banda" role="status">
              Guardando el estado. Después empieza un chat limpio.
            </div>
          ) : estado?.aviso ? (
            <div className="of-banda alerta" role="alert">
              <span>{estado.aviso}</span>
              <button className="of-boton" onClick={() => setTerminal(true)}>
                Ver la terminal
              </button>
            </div>
          ) : (
            largo &&
            !largoVisto && (
              <div className="of-banda">
                <span>Este chat ya es largo: gasta más y se despista antes.</span>
                <button
                  className="of-boton principal"
                  disabled={trabajando || suyos.length > 0}
                  onClick={() => enviar({ type: 'oficinaLimpiar', agentId: id })}
                >
                  Guardar y empezar limpio
                </button>
                <button className="of-boton suave" onClick={() => setLargoVisto(true)}>
                  Ahora no
                </button>
              </div>
            )
          )}
          {id === undefined ? (
            <div className="of-charla">
              <div className="of-dormido">
                <Retrato ficha={ficha} size={88} />
                <p>
                  {abriendo
                    ? `${ficha.nombre} va a su mesa…`
                    : `${ficha.nombre} está descansando. Escríbele o díctale y se pone a ello.`}
                </p>
              </div>
              {carpeta && !abriendo && (
                <Anteriores
                  carpeta={carpeta}
                  onSeguir={(s) =>
                    void abrir({ texto: '', archivos: [] }, { ...alNacer, sesion: s }).catch(
                      () => undefined,
                    )
                  }
                />
              )}
            </div>
          ) : (
            <Conversacion
              elementos={elementos}
              pendientes={suyos}
              trabajando={trabajando}
              nombre={ficha.nombre}
            />
          )}
          {ficha.escribible ? (
            <Caja
              key={ficha.clave}
              clave={ficha.clave}
              nombre={ficha.nombre}
              movil={movil}
              sugerencia={trabajando || suyos.length ? undefined : estado?.siguiente}
              rapidas={id !== undefined && !trabajando && suyos.length === 0 && !!elementos?.length}
              trabajando={trabajando}
              motorFijo={trabajando || abriendo || suyos.length > 0}
              modelo={estado?.modelo ?? alNacer.modelo}
              esfuerzo={estado?.esfuerzo ?? alNacer.esfuerzo}
              onEnviar={(e) => (id === undefined ? abrir(e) : mandarA(id, e))}
              onParar={() => enviar({ type: 'oficinaParar', agentId: id })}
              onModelo={(m) => {
                if (id === undefined) setAlNacer({ ...alNacer, ...m });
                // Se cierra y se retoma con lo elegido: así vale solo para este agente.
                else
                  void abrir({ texto: '', archivos: [] }, { agentId: id, ...m }).catch(
                    () => undefined,
                  );
              }}
            />
          ) : (
            <p className="of-solo-leer">
              Este chat está abierto en otro sitio (por ejemplo, VS Code). Aquí puedes leerlo;
              contéstale allí.
            </p>
          )}
        </>
      )}
    </aside>
  );
}
