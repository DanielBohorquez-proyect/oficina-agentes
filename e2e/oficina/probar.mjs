/**
 * Recorre la oficina en un navegador con datos inventados y guarda capturas.
 *   npm run compile
 *   node e2e/oficina/probar.mjs [carpeta de capturas] [pc|movil|voz]
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { chromium } from '@playwright/test';

import { arrancar, NOMBRES } from './arrancar.mjs';

const fotos = process.argv[2] ?? 'capturas';
fs.mkdirSync(fotos, { recursive: true });
// El Chrome del sistema: no hace falta descargar otro navegador.
const nav = await chromium.launch({
  channel: process.env.OFICINA_NAVEGADOR ?? 'chrome',
  // Un micrófono de mentira que dice lo que hay en un WAV.
  args: process.env.OFICINA_WAV
    ? [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-audio-capture=${process.env.OFICINA_WAV}%noloop`,
      ]
    : [],
});
const o = await arrancar();
const errores = [];
const abrir = async (opciones) => {
  const ctx = await nav.newContext({ locale: 'es-ES', ...opciones });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12_000);
  p.on('pageerror', (e) => errores.push(String(e)));
  // «locate» responde 404 cuando el archivo no estaba ya en el disco: es lo normal.
  p.on(
    'console',
    (m) =>
      m.type() === 'error' &&
      !m.location().url.includes('/files/locate') &&
      errores.push(`${m.text()} ${m.location().url}`),
  );
  await p.goto(o.url);
  await p.locator('.of-nombre').first().waitFor();
  return p;
};
const paso = async (nombre, f) => {
  await f();
  console.log(`✓ ${nombre}`);
};
let pc;
let pagina;
// Medio segundo de margen: sin él salen a mitad de la animación de entrada.
const foto = async (p, n) => {
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(fotos, `${n}.png`) });
};
const caja = (p = pc) => p.locator('.of-caja textarea');
const abrirA = async (p, nombre) => {
  await p.getByRole('button', { name: 'Llamar a un agente' }).click();
  await p.getByTestId('elegir').getByRole('button', { name: nombre }).click();
};
const situacion = (nombre, s, p = pc) =>
  p
    .locator(`[data-testid=etiqueta][data-situacion=${s}]`, { hasText: nombre })
    .locator('.of-nombre')
    .waitFor();

async function enPc() {
  pc = await abrir({ viewport: { width: 1440, height: 900 } });
  pagina = pc;
  await paso('todos los agentes a la vista, descansando', async () => {
    await pc.waitForTimeout(1200);
    assert.equal(await pc.getByTestId('etiqueta').count(), NOMBRES.length);
    for (const e of await pc.locator('.of-nombre').all()) {
      const r = await e.boundingBox();
      assert.ok(r.x >= 0 && r.x + r.width <= 1440 && r.y >= 0 && r.y + r.height <= 900);
    }
    await foto(pc, '01-sala');
  });
  await paso('el que descansa va a su mesa al escribirle', async () => {
    await abrirA(pc, 'Frontend');
    await foto(pc, '02-descansando');
    await caja().fill('Cambia el formulario de reservas');
    await caja().press('Enter');
    await pc.getByTestId('tarjeta').waitFor();
    await foto(pc, '03-permiso');
  });
  await paso('permiso con cambios en verde y rojo; Sí', async () => {
    assert.ok((await pc.locator('.of-diff [data-t="+"]').count()) > 0);
    assert.ok((await pc.locator('.of-diff [data-t="-"]').count()) > 0);
    await situacion('Frontend', 'pregunta');
    await pc.getByRole('button', { name: 'Sí', exact: true }).click();
    await pc.getByText('Bash(npm run build)').waitFor();
    await foto(pc, '04-permiso-orden');
  });
  await paso('«Permitir siempre» guarda la regla exacta', async () => {
    await pc.getByRole('button', { name: 'Permitir siempre' }).click();
    await pc.getByTestId('resumen').waitFor();
    assert.match(o.leer('.pixel-agents/oficina.json'), /Bash\(npm run build\)/);
    assert.ok(!(await pc.getByText('<siguiente>').count()));
    await foto(pc, '05-resumen');
  });
  await paso('respuesta sugerida con Tab', async () => {
    assert.equal(await caja().inputValue(), '');
    await caja().press('Tab');
    assert.equal(await caja().inputValue(), 'Pon el aviso de privacidad debajo del botón');
    await caja().fill('');
  });
  await paso('pregunta con opciones y «?» en otro agente', async () => {
    await abrirA(pc, 'Marketing');
    await caja().fill('¿Qué color uso?');
    await caja().press('Enter');
    await pc.getByRole('button', { name: /Terracota/ }).waitFor();
    await foto(pc, '06-pregunta');
    await pc.keyboard.press('Escape');
    await situacion('Marketing', 'pregunta');
  });
  await paso('marca al acabar y bandeja «Te necesitan»', async () => {
    await abrirA(pc, 'Correo');
    await caja().fill('Hola');
    await caja().press('Enter');
    await pc.locator('.of-yo').waitFor();
    await pc.keyboard.press('Escape');
    await situacion('Correo', 'hecho');
    await abrirA(pc, 'Automatización');
    await caja().fill('Hazlo despacio');
    await caja().press('Enter');
    await situacion('Automatización', 'trabajando');
    await pc.keyboard.press('Escape');
    await pc.waitForTimeout(3500);
    assert.equal(await pc.getByTestId('bandeja').getByRole('button').count(), 2);
    await foto(pc, '07-te-necesitan');
    await pc
      .getByTestId('bandeja')
      .getByRole('button', { name: /Marketing/ })
      .click();
    await pc.getByRole('button', { name: /Terracota/ }).click();
    await pc.getByText('Perfecto:').waitFor();
  });
  await paso('lo delicado pregunta siempre, sin «Permitir siempre»; No', async () => {
    await caja().fill('Borra la versión anterior');
    await caja().press('Enter');
    await pc.getByText('Borra archivos').waitFor();
    assert.equal(await pc.getByRole('button', { name: 'Permitir siempre' }).count(), 0);
    await foto(pc, '08-delicado');
    await pc.getByRole('button', { name: 'No', exact: true }).last().click();
    await pc.getByText('uno falló').waitFor();
  });
  await paso('modelo y esfuerzo desde el chat', async () => {
    const arrancaCon = async (patron) => {
      const limite = Date.now() + 15_000;
      const ultimo = () =>
        JSON.parse(o.leer('arranques.jsonl').trim().split('\n').at(-1)).argv.join(' ');
      while (!patron.test(ultimo()) && Date.now() < limite) await pc.waitForTimeout(200);
      assert.match(ultimo(), patron);
    };
    await pc.getByLabel('Modelo').selectOption('sonnet');
    await arrancaCon(/--resume .*--model sonnet/);
    await pc.getByLabel('Esfuerzo').selectOption('high');
    await arrancaCon(/--resume .*--model sonnet --effort high/);
    // Escritas en el chat, estas dos cambiarían los ajustes globales del usuario.
    assert.doesNotMatch(o.leer('ordenes.txt'), /\/(model|effort)/);
    await pc.getByText('uno falló').waitFor();
  });
  await paso('archivo adjunto: llega su ruta', async () => {
    await pc.locator('.of-caja input[type=file]').setInputFiles({
      name: 'captura.png',
      mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgo=', 'base64'),
    });
    await caja().fill('Mira esto');
    await caja().press('Enter');
    await pc.locator('.of-yo', { hasText: 'captura' }).waitFor();
  });
  await paso('chat largo: guardar y empezar limpio', async () => {
    await caja().fill('Esto va para largo');
    await caja().press('Enter');
    await pc.getByRole('button', { name: 'Guardar y empezar limpio' }).waitFor();
    await foto(pc, '09-chat-largo');
    await pc.getByRole('button', { name: 'Guardar y empezar limpio' }).click();
    await pc.waitForFunction(() => !document.querySelector('.of-banda'));
    await pc.waitForTimeout(1500);
    assert.match(o.leer('ordenes.txt'), /\/clear/);
  });
  await paso('solo el Coordinador recibe la herramienta de encargos', async () => {
    await abrirA(pc, 'Coordinador');
    await caja().fill('Hola');
    await caja().press('Enter');
    await pc.locator('.of-agente').first().waitFor();
    const arranques = o
      .leer('arranques.jsonl')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    for (const a of arranques) {
      const es = a.cwd.endsWith('Coordinador');
      assert.equal(a.argv.includes('--mcp-config'), es, a.cwd);
      assert.equal(a.permisos.deny.includes('SendMessage'), !es, a.cwd);
      assert.equal(a.argv[a.argv.indexOf('--permission-mode') + 1], 'default');
    }
    // Los cinco agentes, más los dos cambios de modelo y esfuerzo.
    assert.equal(arranques.length, 7);
  });
  await paso('ver la terminal y volver', async () => {
    await pc.getByRole('button', { name: 'Ver la terminal' }).click();
    await pc.locator('.xterm').waitFor();
    await pc.getByRole('button', { name: 'Volver al chat' }).click();
  });
  await paso('ajustes y tema oscuro', async () => {
    await pc.getByRole('button', { name: 'Ajustes', exact: true }).click();
    assert.equal(
      await pc.locator('.of-ajustes section').nth(2).locator('input:checked').count(),
      0,
    );
    await foto(pc, '10-ajustes');
    await pc.getByRole('radio', { name: 'Oscuro' }).click();
    await pc.getByTestId('etiqueta').filter({ hasText: 'Frontend' }).locator('.of-nombre').click();
    await pc.getByTestId('resumen').waitFor();
    await foto(pc, '11-oscuro');
  });
  await paso('mandar a descansar', async () => {
    await pc.getByRole('button', { name: 'Mandar a descansar' }).click();
    await situacion('Frontend', 'descanso');
  });
}

/** Con OFICINA_WAV (lo que se dice) y OFICINA_VOZ (carpeta con el motor y el modelo). */
async function enVoz() {
  pc = pagina = await abrir({ viewport: { width: 1440, height: 900 } });
  await paso('dictar: de la voz al texto, sin salir del ordenador', async () => {
    await abrirA(pc, 'Frontend');
    await pc.getByRole('button', { name: 'Dictar' }).click();
    await pc.waitForTimeout(Number(process.env.OFICINA_SEGUNDOS ?? 8) * 1000);
    await foto(pc, '16-dictando');
    const antes = Date.now();
    await pc.getByRole('button', { name: 'Parar y pasar a texto' }).click();
    await pc.waitForFunction(() => document.querySelector('.of-caja textarea')?.value, null, {
      timeout: 40_000,
    });
    console.log(`  ${((Date.now() - antes) / 1000).toFixed(1)} s: ${await caja().inputValue()}`);
    await foto(pc, '17-dictado');
  });
}

async function enMovil() {
  const movil = await abrir({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
  });
  pagina = movil;
  await paso('móvil: la sala entera a la vista', async () => {
    await movil.waitForTimeout(1500);
    for (const e of await movil.locator('.of-nombre').all()) {
      const r = await e.boundingBox();
      assert.ok(r.x >= -2 && r.x + r.width <= 392 && r.y + r.height <= 844, JSON.stringify(r));
    }
    await foto(movil, '12-movil-sala');
  });
  await paso('móvil: chat a pantalla completa y permiso', async () => {
    await abrirA(movil, 'Frontend');
    await caja(movil).fill('Cambia el formulario');
    await movil.getByRole('button', { name: 'Enviar' }).tap();
    await movil.getByTestId('tarjeta').waitFor();
    await foto(movil, '13-movil-permiso');
    await movil.getByRole('button', { name: 'Sí', exact: true }).tap();
    await movil.getByText('Bash(npm run build)').waitFor();
    await movil.getByRole('button', { name: 'Sí', exact: true }).tap();
    await movil.getByTestId('resumen').waitFor();
    await foto(movil, '14-movil-chat');
    await movil.getByRole('button', { name: 'Usar' }).tap();
    assert.match(await caja(movil).inputValue(), /privacidad/);
  });
  await paso('móvil: preguntas y volver a la sala', async () => {
    await movil.getByRole('button', { name: 'Cerrar el chat' }).tap();
    await abrirA(movil, 'Marketing');
    await caja(movil).fill('¿Qué color uso?');
    await movil.getByRole('button', { name: 'Enviar' }).tap();
    await movil.getByRole('button', { name: /Terracota/ }).waitFor();
    await movil.getByRole('button', { name: 'Cerrar el chat' }).tap();
    await situacion('Marketing', 'pregunta', movil);
    await movil.waitForTimeout(2500);
    await foto(movil, '15-movil-te-necesitan');
  });
}

try {
  await { pc: enPc, movil: enMovil, voz: enVoz }[process.argv[3] ?? 'pc']();
  assert.deepEqual(errores, []);
  console.log('Todo bien');
} catch (e) {
  await foto(pagina, `fallo-${process.argv[3] ?? 'pc'}`).catch(() => undefined);
  console.error(e);
  console.error(errores.join('\n'));
  console.error(o.salida().slice(-2500));
  process.exitCode = 1;
} finally {
  await nav.close();
  await o.parar();
}
