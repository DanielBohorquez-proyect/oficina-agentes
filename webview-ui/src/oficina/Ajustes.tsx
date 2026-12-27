/** Sonidos, avisos, tema, permisos y agentes, en un solo panel. */
import { type ReactNode, useState } from 'react';

import type { Directory } from '../../../core/src/messages.js';
import type { BloquePropuesta } from '../../../core/src/oficina.js';
import type { SoundMoment } from '../../../core/src/soundSetting.js';
import { previewChime } from '../notificationSound.js';
import { changeSound, changeSoundEnabled, showSound, useSettings } from '../settings/useSettings.js';
import { transport } from '../transport/index.js';
import {
  activarAvisos,
  avisosActivos,
  enviar,
  ponerTema,
  type Tema,
  temaGuardado,
  useOficina,
} from './estado.js';
import { Icono } from './iconos.js';

function Interruptor({
  titulo,
  nota,
  activo,
  onCambio,
}: {
  titulo: string;
  nota?: ReactNode;
  activo: boolean;
  onCambio: (v: boolean) => void;
}) {
  return (
    <label className="of-fila">
      <span>
        {titulo}
        {nota && <small>{nota}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={activo}
        onChange={(ev) => onCambio(ev.target.checked)}
      />
    </label>
  );
}

/** Lo que se propone dejar de preguntar. Todo apagado hasta que el usuario lo enciende. */
const PROPUESTA: Array<{ bloque: BloquePropuesta; titulo: string; nota: string }> = [
  {
    bloque: 'leer',
    titulo: 'Leer y buscar',
    nota: 'Leer las carpetas de tus agentes, las capturas que les mandas y buscar en internet. Las claves siguen vetadas.',
  },
  {
    bloque: 'pruebas',
    titulo: 'Pasar las pruebas',
    nota: 'Las órdenes de siempre: npm test, lint, revisar tipos, vitest, playwright, pytest.',
  },
  {
    bloque: 'editar',
    titulo: 'Cambiar archivos guardados en Git',
    nota: 'Solo en la carpeta del propio agente y solo si el archivo ya está en Git, así siempre se puede deshacer. Nunca permisos, guardias ni scripts.',
  },
  {
    bloque: 'clientes',
    titulo: 'Lo mismo en proyectos de cliente',
    nota: 'Solo archivos que ya están en Git y en una rama propia, nunca en la principal.',
  },
];

export function Ajustes({
  carpetas,
  onCerrar,
}: {
  carpetas: readonly Directory[];
  onCerrar: () => void;
}) {
  const { soundEnabled, sound } = useSettings();
  const { reglas } = useOficina();
  const [tema, setTema] = useState<Tema>(temaGuardado);
  const [avisos, setAvisos] = useState(avisosActivos);
  const momento = (m: SoundMoment) => (v: boolean) => changeSound({ ...sound, [m]: v });

  return (
    <aside className="of-chat of-ajustes" aria-label="Ajustes">
      <header>
        <button className="of-icono" aria-label="Cerrar ajustes" onClick={onCerrar}>
          <Icono de="cerrar" />
        </button>
        <div>
          <h2>Ajustes</h2>
        </div>
      </header>
      <div className="of-charla">
        <section>
          <h3>Avisos</h3>
          <Interruptor titulo="Sonido" activo={soundEnabled} onCambio={changeSoundEnabled} />
          <label className="of-fila">
            <span>Volumen</span>
            <input
              type="range"
              min={0}
              max={100}
              value={sound.volume}
              disabled={!soundEnabled}
              onChange={(ev) => showSound({ ...sound, volume: Number(ev.target.value) })}
              onPointerUp={(ev) => {
                changeSound({ ...sound, volume: Number(ev.currentTarget.value) });
                previewChime(Number(ev.currentTarget.value));
              }}
              onKeyUp={(ev) => changeSound({ ...sound, volume: Number(ev.currentTarget.value) })}
            />
          </label>
          <Interruptor
            titulo="Cuando te preguntan"
            activo={sound.permissionRequest}
            onCambio={(v) =>
              changeSound({ ...sound, permissionRequest: v, waitingForInput: v })
            }
          />
          <Interruptor titulo="Cuando acaban" activo={sound.turnDone} onCambio={momento('turnDone')} />
          <Interruptor
            titulo="Avisos de Windows"
            nota="Salen cuando estás en otra ventana."
            activo={avisos}
            onCambio={(v) => void activarAvisos(v).then(setAvisos)}
          />
        </section>

        <section>
          <h3>Aspecto</h3>
          <div className="of-segmentos" role="radiogroup" aria-label="Aspecto">
            {(['sistema', 'claro', 'oscuro'] as const).map((t) => (
              <button
                key={t}
                role="radio"
                aria-checked={tema === t}
                onClick={() => {
                  ponerTema(t);
                  setTema(t);
                }}
              >
                {{ sistema: 'Como el sistema', claro: 'Claro', oscuro: 'Oscuro' }[t]}
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3>Sin preguntarme</h3>
          {PROPUESTA.filter((b) => b.bloque !== 'clientes' || reglas?.hayClientes).map((b) => (
            <Interruptor
              key={b.bloque}
              titulo={b.titulo}
              nota={b.nota}
              activo={reglas?.propuesta[b.bloque] ?? false}
              onCambio={(activo) =>
                enviar({ type: 'oficinaPropuesta', bloque: b.bloque, activo })
              }
            />
          ))}
          <p className="of-nota">
            Vale para los agentes que abras a partir de ahora. Siempre te preguntarán antes de
            borrar, enviar, subir o publicar, desplegar, instalar, cobrar, cambiar permisos o abrir
            otro agente.
          </p>
          {!!reglas?.siempre.length && (
            <ul className="of-reglas">
              {reglas.siempre.map((r) => (
                <li key={`${r.carpeta}${r.regla}`}>
                  <span>
                    <code>{r.regla}</code>
                    <small>
                      {carpetas.find((d) => d.path === r.carpeta)?.name ??
                        r.carpeta.split(/[\\/]/).pop()}
                    </small>
                  </span>
                  <button
                    className="of-boton suave"
                    onClick={() =>
                      enviar({ type: 'oficinaQuitarRegla', regla: r.regla, carpeta: r.carpeta })
                    }
                  >
                    Quitar
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <NuevoAgente />

        <p className="of-nota">
          Basado en Pixel Agents, de Pablo De Lucca (licencia MIT). Personajes sobre el arte de
          JIK-A-4, Metro City.
        </p>
      </div>
    </aside>
  );
}

function NuevoAgente() {
  const [nombre, setNombre] = useState('');
  const [ruta, setRuta] = useState('');
  const vale = nombre.trim() !== '' && ruta.trim() !== '';
  return (
    <section>
      <h3>Añadir un agente</h3>
      <form
        className="of-anadir"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!vale) return;
          transport.send({ type: 'saveDirectory', name: nombre.trim(), path: ruta.trim() });
          setNombre('');
          setRuta('');
        }}
      >
        <input
          className="of-campo"
          placeholder="Nombre"
          aria-label="Nombre del agente"
          value={nombre}
          onChange={(ev) => setNombre(ev.target.value)}
        />
        <input
          className="of-campo"
          placeholder="Su carpeta en este ordenador"
          aria-label="Carpeta del agente"
          value={ruta}
          onChange={(ev) => setRuta(ev.target.value)}
        />
        <button className="of-boton" disabled={!vale}>
          Añadir
        </button>
      </form>
    </section>
  );
}
