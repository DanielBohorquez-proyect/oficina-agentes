#!/usr/bin/env node
/**
 * Un Claude Code de mentira para probar la oficina sin gastar: pinta un cuadro de
 * texto, escribe su transcripción y llama a los mismos ganchos que el de verdad.
 * Lo que hace depende de las palabras del mensaje. Datos inventados.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const argv = process.argv.slice(2);
const de = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
if (argv[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: true }));
  process.exit(0);
}
if (argv.includes('--version')) {
  console.log('2.1.358 (Claude Code)');
  process.exit(0);
}
let sesion = de('--session-id') ?? de('--resume') ?? crypto.randomUUID();
const cwd = process.cwd();
const ajustes = de('--settings') ? JSON.parse(fs.readFileSync(de('--settings'), 'utf8')) : {};
const casa = os.homedir();
fs.appendFileSync(
  path.join(casa, 'arranques.jsonl'),
  JSON.stringify({ cwd, argv, permisos: ajustes.permissions }) + '\n',
);
const carpeta = path.join(casa, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9-]/g, '-'));
fs.mkdirSync(carpeta, { recursive: true });
let archivo = path.join(carpeta, `${sesion}.jsonl`);
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
let modelo = de('--model') === 'sonnet' ? 'claude-sonnet-5-6' : 'claude-opus-5-6';
let tokens = 18_000;

const apuntar = (type, message, extra = {}) =>
  fs.appendFileSync(
    archivo,
    JSON.stringify({
      type,
      uuid: crypto.randomUUID(),
      sessionId: sesion,
      cwd,
      timestamp: new Date().toISOString(),
      message,
      ...extra,
    }) + '\n',
  );
const usuario = (content) => apuntar('user', { role: 'user', content });
const asistente = (content, fin = 'tool_use') =>
  apuntar('assistant', {
    id: `msg_${crypto.randomUUID()}`,
    role: 'assistant',
    model: modelo,
    content: [content],
    stop_reason: fin,
    usage: {
      input_tokens: tokens,
      output_tokens: 300,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    },
  });

const conexion = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(casa, '.pixel-agents', 'server.json'), 'utf8'));
  } catch {
    return null;
  }
};
/** Los ganchos de la sesión (la oficina) y el general de Pixel Agents. */
async function gancho(evento) {
  const cuerpo = { session_id: sesion, transcript_path: archivo, cwd, ...evento };
  const c = conexion();
  if (c) {
    await fetch(`http://127.0.0.1:${c.port}/api/hooks/claude`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.token}` },
      body: JSON.stringify(cuerpo),
    }).catch(() => undefined);
  }
  for (const g of ajustes.hooks?.[evento.hook_event_name] ?? []) {
    if (g.matcher && !new RegExp(`^(${g.matcher})$`).test(evento.tool_name ?? '')) continue;
    for (const h of g.hooks) {
      const r = await fetch(h.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...h.headers },
        body: JSON.stringify(cuerpo),
      });
      const j = await r.json();
      if (j.hookSpecificOutput) return j.hookSpecificOutput;
    }
  }
  return {};
}

const permitido = (orden) => (ajustes.permissions?.allow ?? []).some((r) => r === `Bash(${orden})`);
/** Usa una herramienta pasando por los permisos, como el de verdad. */
async function usar(name, input, salida, sinPreguntar = false) {
  const id = `toolu_${crypto.randomUUID().slice(0, 12)}`;
  asistente({ type: 'tool_use', id, name, input });
  const evento = { tool_name: name, tool_input: input, tool_use_id: id };
  const antes = await gancho({ hook_event_name: 'PreToolUse', ...evento });
  const fin = (texto, is_error = false, extra) => {
    usuario([{ type: 'tool_result', tool_use_id: id, content: texto, is_error }]);
    return { ok: !is_error, extra };
  };
  if (antes.permissionDecision === 'deny') return fin(antes.permissionDecisionReason, true);
  if (name === 'AskUserQuestion') return fin('Contestado', false, antes.updatedInput?.answers);
  if (!sinPreguntar && antes.permissionDecision !== 'allow' && !permitido(input.command)) {
    const { decision } = await gancho({
      hook_event_name: 'PermissionRequest',
      ...evento,
      permission_suggestions: input.command
        ? [
            {
              type: 'addRules',
              behavior: 'allow',
              rules: [{ toolName: name, ruleContent: input.command }],
            },
          ]
        : [],
    });
    if (decision?.behavior !== 'allow') return fin(decision?.message ?? 'No', true);
  }
  await espera(500);
  await gancho({ hook_event_name: 'PostToolUse', ...evento });
  return fin(salida ?? 'Hecho');
}

const decir = (text) => asistente({ type: 'text', text }, 'end_turn');

async function turno(texto) {
  usuario(texto);
  await gancho({ hook_event_name: 'UserPromptSubmit', prompt: texto });
  await espera(400);
  const t = texto.toLowerCase();
  if (t.includes('guarda en el archivo de estado')) {
    decir('Guardado en ESTADO.md: lo hecho, lo que falta y el siguiente paso.');
  } else if (t.includes('color')) {
    const r = await usar('AskUserQuestion', {
      questions: [
        {
          question: '¿De qué color pongo el botón de reservar?',
          header: 'Color',
          options: [
            { label: 'Verde bosque', description: 'Combina con el logotipo' },
            { label: 'Terracota', description: 'Destaca más sobre la foto' },
            { label: 'Azul noche', description: 'El más sobrio de los tres' },
          ],
        },
      ],
    });
    const elegido = Object.values(r.extra ?? {})[0];
    decir(`Perfecto: **${elegido}**.\n\n<siguiente>Sí, y pon el mismo color en el pie</siguiente>`);
  } else if (t.includes('formulario')) {
    asistente({ type: 'text', text: 'Voy a mirar cómo está hecho el formulario y lo cambio.' });
    await usar('Read', { file_path: path.join(cwd, 'src', 'formulario.css') }, 'ok', true);
    await usar('Grep', { pattern: 'boton-reservar', path: cwd }, '2 resultados', true);
    await usar('Edit', {
      file_path: path.join(cwd, 'src', 'formulario.css'),
      old_string: '.boton-reservar {\n  background: #999;\n  padding: 8px 12px;\n}',
      new_string:
        '.boton-reservar {\n  background: #2f6b4f;\n  color: #fff;\n  padding: 12px 20px;\n  border-radius: 10px;\n}',
    });
    await usar(
      'Bash',
      { command: 'npm run build', description: 'Construir la web' },
      'built in 1.2s',
    );
    decir(
      'El formulario de la **Pensión Los Olivos** ya tiene el botón nuevo:\n\n- Verde del logotipo, con texto blanco\n- Más grande, para que se acierte bien en el móvil\n- He quitado el campo del teléfono\n\n**Hecho:** botón y campos del formulario.\n**Falta:** que me digas si el aviso de privacidad va debajo o al lado.\n\n<siguiente>Pon el aviso de privacidad debajo del botón</siguiente>',
    );
  } else if (t.includes('borra')) {
    await usar('Bash', { command: 'rm -rf dist', description: 'Borrar la versión anterior' });
    decir('Hecho.\n<siguiente>Sigue</siguiente>');
  } else if (t.includes('pasa el encargo')) {
    const r = await usar('mcp__pixel-office__pasar_encargo', {
      agente: 'Backend',
      encargo: 'Revisa que el formulario de reservas guarde bien la fecha de entrada.',
      resumen: 'Revisar la fecha de reservas',
    });
    decir(r.ok ? 'Encargo pasado a Backend.' : 'De acuerdo, no lo paso.');
  } else if (t.includes('largo')) {
    tokens = 240_000;
    decir(
      'Llevamos ya mucho hablado en este chat.\n<siguiente>Guarda y empezamos limpio</siguiente>',
    );
  } else if (t.includes('despacio')) {
    await usar('Bash', { command: 'npm test' }, 'ok', true);
    await espera(20_000);
    decir('Terminado.');
  } else {
    await espera(700);
    decir(`Recibido: «${texto}». ¿Empiezo?\n\n<siguiente>Sí, empieza</siguiente>`);
  }
  await espera(150);
  await gancho({ hook_event_name: 'Stop' });
}

process.stdout.write('\x1b[?2004h\x1b[2J\x1b[HClaude Code (ficticio)\r\n> ');
process.stdin.setRawMode?.(true);
let caja = '';
let ocupado = Promise.resolve();
const recibir = (c) => {
  if (c === '\r') {
    const texto = caja.trim();
    caja = '';
    process.stdout.write('\r\n> ');
    if (!texto) return;
    const m = /^\/(model|effort|clear)\s*(\S*)/.exec(texto);
    if (m) {
      if (m[1] === 'model') modelo = `claude-${m[2]}-5-6`;
      if (m[1] === 'clear') {
        // Como el de verdad: conversación nueva, con su propio archivo.
        ocupado = ocupado.then(async () => {
          await gancho({ hook_event_name: 'SessionEnd', reason: 'clear' });
          tokens = 9_000;
          sesion = crypto.randomUUID();
          archivo = path.join(carpeta, `${sesion}.jsonl`);
          usuario('<command-name>/clear</command-name>');
          await gancho({ hook_event_name: 'SessionStart', source: 'clear' });
        });
      }
      fs.appendFileSync(path.join(casa, 'ordenes.txt'), `${texto}\n`);
      return;
    }
    ocupado = ocupado.then(() => turno(texto));
  } else if (c === '\x03') process.exit(0);
  else {
    caja += c;
    process.stdout.write(c);
  }
};
process.stdin.on('data', (b) => {
  const s = b.toString('utf8');
  // Un pegado entero, o teclas sueltas.
  const pegado = /\x1b\[200~([\s\S]*?)\x1b\[201~/g;
  let resto = s.replace(pegado, (_m, t) => {
    caja += t.replace(/\r/g, '\n');
    process.stdout.write(t);
    return '';
  });
  resto = resto.replace(/\x1b\[?[0-9;?]*[A-Za-z]?/g, '');
  for (const c of resto) recibir(c);
});
void gancho({
  hook_event_name: 'SessionStart',
  source: argv.includes('--resume') ? 'resume' : 'startup',
});
