/**
 * Descarga una vez lo que necesita el dictado (whisper.cpp y un modelo) a
 * `~/.pixel-agents/voz`, con versión fija y comprobando su huella. Después no
 * hace falta internet: la voz no sale del ordenador.
 *
 *   node scripts/instalar-voz.mjs [small|turbo]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const MOTOR = {
  url: 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip',
  sha256: '49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a',
};
const REVISION = '5359861c739e955e79d9a303bcbc70fb988958b1';
const modelo = (archivo, sha256) => ({
  url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${REVISION}/${archivo}`,
  sha256,
});
const MODELOS = {
  // 190 MB: rápido y con muy buen español.
  small: modelo(
    'ggml-small-q5_1.bin',
    'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
  ),
  // 574 MB: algo más fino, unas tres veces más lento.
  turbo: modelo(
    'ggml-large-v3-turbo-q5_0.bin',
    '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
  ),
};

const elegido = MODELOS[process.argv[2] ?? 'small'];
if (!elegido) throw new Error('Modelos: small o turbo');
if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error(
    'Aquí solo se descarga el motor de Windows. En otro sistema, compila whisper.cpp y deja whisper-cli y modelo.bin en ~/.pixel-agents/voz',
  );
}

const destino = path.join(os.homedir(), '.pixel-agents', 'voz');
fs.mkdirSync(destino, { recursive: true });

async function bajar({ url, sha256 }, archivo) {
  console.log(`Descargando ${path.basename(url)}…`);
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const datos = Buffer.from(await r.arrayBuffer());
  const huella = createHash('sha256').update(datos).digest('hex');
  if (huella !== sha256) throw new Error(`${path.basename(url)} no es el archivo esperado`);
  fs.writeFileSync(archivo, datos);
}

const zip = path.join(destino, 'motor.zip');
const tmp = path.join(destino, 'motor');
await bajar(MOTOR, zip);
fs.mkdirSync(tmp, { recursive: true });
// El tar de Windows abre zip.
execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), [
  '-xf',
  zip,
  '-C',
  tmp,
]);
for (const f of fs.readdirSync(path.join(tmp, 'Release'))) {
  if (/^(whisper-cli\.exe|(ggml.*|whisper)\.dll)$/i.test(f)) {
    fs.copyFileSync(path.join(tmp, 'Release', f), path.join(destino, f));
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
fs.rmSync(zip, { force: true });
await bajar(elegido, path.join(destino, 'modelo.bin'));
console.log(`Listo: ${destino}`);
