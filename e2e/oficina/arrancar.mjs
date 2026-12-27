/**
 * Arranca la oficina construida con datos inventados: una carpeta personal
 * temporal, seis agentes de mentira y el Claude ficticio. No toca nada tuyo.
 *
 *   node e2e/oficina/arrancar.mjs        (imprime la dirección y se queda abierta)
 */
import { execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(aqui, '../..');
export const NOMBRES = [
  'Coordinador',
  'Frontend',
  'Backend',
  'Automatización',
  'Correo',
  'Marketing',
];

const puertoLibre = () =>
  new Promise((ok) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

export async function arrancar({ config = {} } = {}) {
  const casa = fs.realpathSync.native(
    fs.mkdtempSync(path.join(process.env.OFICINA_CASA ?? os.tmpdir(), 'oficina-demo-')),
  );
  const carpeta = (n) => path.join(casa, 'Agentes', n);
  for (const n of NOMBRES) fs.mkdirSync(path.join(carpeta(n), 'src'), { recursive: true });
  const css = path.join(carpeta('Frontend'), 'src', 'formulario.css');
  fs.writeFileSync(css, '.boton-reservar {\n  background: #999;\n  padding: 8px 12px;\n}\n');
  const git = (...a) => execFileSync('git', ['-C', carpeta('Frontend'), ...a], { stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=demo', '-c', 'user.email=demo@example.com', 'commit', '-qm', 'inicio');

  const pa = path.join(casa, '.pixel-agents');
  fs.mkdirSync(pa);
  fs.writeFileSync(
    path.join(pa, 'config.json'),
    JSON.stringify({
      hooksConsent: { claude: 'granted' },
      officeMcpConsent: 'declined',
      directories: NOMBRES.map((name) => ({ name, path: carpeta(name) })),
      standalone: { permissionMode: 'ask' },
    }),
  );
  fs.writeFileSync(
    path.join(pa, 'oficina.json'),
    JSON.stringify({
      coordinador: carpeta('Coordinador'),
      carpetasDelicadas: [path.join(casa, 'Clientes')],
      ...config,
    }),
  );
  const voz = process.env.OFICINA_VOZ;
  if (voz) fs.cpSync(voz, path.join(pa, 'voz'), { recursive: true });

  const bin = path.join(casa, 'bin');
  fs.mkdirSync(bin);
  const guion = path.join(aqui, 'claude-ficticio.cjs');
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}" "${guion}" %*\r\n`);
  } else {
    fs.writeFileSync(
      path.join(bin, 'claude'),
      `#!/bin/sh\nexec "${process.execPath}" "${guion}" "$@"\n`,
      {
        mode: 0o755,
      },
    );
  }

  const puerto = await puertoLibre();
  const env = { ...process.env, HOME: casa, USERPROFILE: casa };
  const clave = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  env[clave] = `${bin}${path.delimiter}${env[clave] ?? ''}`;
  const host = spawn(
    process.execPath,
    [path.join(repo, 'dist', 'cli.js'), '--port', String(puerto), '--host', '127.0.0.1'],
    { cwd: casa, env, stdio: 'pipe' },
  );
  let salida = '';
  const url = await new Promise((ok, mal) => {
    const leer = (b) => {
      salida += b;
      const m = /running at (\S+)\s/.exec(salida);
      if (m) ok(m[1]);
    };
    host.stdout.on('data', leer);
    host.stderr.on('data', leer);
    host.on('exit', () => mal(new Error(salida)));
    setTimeout(() => mal(new Error(`No arranca:\n${salida}`)), 20_000).unref();
  });
  return {
    url,
    casa,
    carpeta,
    salida: () => salida,
    leer: (f) => {
      try {
        return fs.readFileSync(path.join(casa, f), 'utf8');
      } catch {
        return '';
      }
    },
    parar: async () => {
      const fin = new Promise((ok) => host.once('exit', ok));
      host.kill();
      await Promise.race([fin, new Promise((ok) => setTimeout(ok, 4000))]);
      try {
        fs.rmSync(casa, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      } catch {
        // Windows a veces tarda en soltar la carpeta temporal.
      }
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const o = await arrancar();
  console.log(o.url);
  process.on('SIGINT', () => void o.parar().then(() => process.exit(0)));
}
