/**
 * El dictado: el audio llega de la pantalla (PC o móvil) y se transcribe en este
 * ordenador con whisper.cpp. No sale a ningún servicio. El motor y el modelo se
 * descargan una vez con `node scripts/instalar-voz.mjs`.
 */

import { execFile } from 'child_process';
import * as crypto from 'crypto';
import type { FastifyInstance } from 'fastify';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { PIXEL_AGENTS_DIR } from '../constants.js';
import { standaloneRequestRefusal } from '../wsAuth.js';

const MUESTRAS_POR_SEGUNDO = 16_000;
const MAX_SEGUNDOS = 300;
const MAX_BYTES = MAX_SEGUNDOS * MUESTRAS_POR_SEGUNDO * 2;

/** Orienta al modelo hacia las palabras de esta oficina. */
const VOCABULARIO =
  'Hablo con el agente de Backend, el agente de Frontend, el agente N8N y el Coordinador. Encargo, GitHub, Claude.';
/** Whisper mira 30 s aunque se hable 5: se le recorta la ventana a lo dicho (1500 = 30 s). */
const ventana = (bytes: number): number => {
  const segundos = bytes / 2 / MUESTRAS_POR_SEGUNDO;
  return segundos > 25 ? 0 : Math.max(512, Math.ceil((segundos + 2) * 50));
};

const carpeta = (): string => path.join(os.homedir(), PIXEL_AGENTS_DIR, 'voz');

function instalada(): { motor: string; modelo: string } | null {
  const motor = path.join(
    carpeta(),
    process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli',
  );
  const modelo = path.join(carpeta(), 'modelo.bin');
  return fs.existsSync(motor) && fs.existsSync(modelo) ? { motor, modelo } : null;
}

/** PCM de 16 bits, mono, 16 kHz, con su cabecera WAV. */
function wav(pcm: Buffer): Buffer {
  const c = Buffer.alloc(44);
  c.write('RIFF', 0);
  c.writeUInt32LE(36 + pcm.length, 4);
  c.write('WAVEfmt ', 8);
  c.writeUInt32LE(16, 16);
  c.writeUInt16LE(1, 20);
  c.writeUInt16LE(1, 22);
  c.writeUInt32LE(MUESTRAS_POR_SEGUNDO, 24);
  c.writeUInt32LE(MUESTRAS_POR_SEGUNDO * 2, 28);
  c.writeUInt16LE(2, 32);
  c.writeUInt16LE(16, 34);
  c.write('data', 36);
  c.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([c, pcm]);
}

/** Lo que Whisper escribe cuando no hay voz: `[Música]`, `(silencio)`… */
export const limpiarDictado = (t: string): string =>
  t
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

async function transcribir(pcm: Buffer): Promise<string> {
  const v = instalada();
  if (!v) throw new Error('sin instalar');
  const audio = path.join(os.tmpdir(), `oficina-voz-${crypto.randomUUID()}.wav`);
  try {
    fs.writeFileSync(audio, wav(pcm), { mode: 0o600 });
    const hilos = String(Math.max(2, Math.min(8, Math.floor(os.cpus().length / 2))));
    return await new Promise<string>((ok, mal) => {
      execFile(
        v.motor,
        [
          ...['-m', v.modelo, '-f', audio, '-l', 'es', '-t', hilos, '-nt', '-np'],
          ...['-ac', String(ventana(pcm.length)), '--prompt', VOCABULARIO],
        ],
        { timeout: 180_000, windowsHide: true, encoding: 'utf8', maxBuffer: 4_000_000 },
        (err, salida) => (err ? mal(err) : ok(limpiarDictado(salida))),
      );
    });
  } finally {
    fs.rmSync(audio, { force: true });
  }
}

export function registrarVoz(
  app: FastifyInstance,
  token: string,
  hosts: ReadonlySet<string>,
): void {
  // Uno detrás de otro: dos a la vez dejarían el ordenador sin aire.
  let turno: Promise<unknown> = Promise.resolve();
  app.register(async (rutas) => {
    rutas.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: MAX_BYTES },
      (_req, cuerpo, hecho) => hecho(null, cuerpo),
    );
    rutas.post('/api/oficina/voz', { bodyLimit: MAX_BYTES }, async (request, reply) => {
      const no = standaloneRequestRefusal(
        { url: request.url, host: request.headers.host, origin: request.headers.origin },
        token,
        hosts,
      );
      if (no) return reply.code(no.status).send({ error: no.error });
      if (!instalada()) {
        return reply
          .code(503)
          .send({ error: 'Falta instalar la voz: node scripts/instalar-voz.mjs' });
      }
      const pcm = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      if (pcm.length < MUESTRAS_POR_SEGUNDO / 2) return { texto: '' };
      const trabajo = turno.then(() => transcribir(pcm));
      turno = trabajo.catch(() => undefined);
      try {
        return { texto: await trabajo };
      } catch (err) {
        console.error('[Oficina] Voz:', err);
        return reply.code(500).send({ error: 'No he podido transcribirlo. Prueba otra vez.' });
      }
    });
  });
}
