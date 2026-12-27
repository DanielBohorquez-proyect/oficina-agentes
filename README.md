# Oficina

Una oficina en miniatura para trabajar con varios agentes de [Claude Code](https://code.claude.com) a la vez. Cada agente es un personaje con su mesa: cuando te pregunta algo le sale un «?», cuando acaba una marca, y al pulsarlo se abre su chat.

Es una versión propia de **[Pixel Agents](https://github.com/pixel-agents-hq/pixel-agents) 1.7.0**, de Pablo De Lucca.

![Un agente pide permiso y enseña el cambio en verde y rojo](docs/oficina/03-permiso.png)

## Qué añade a Pixel Agents

- **Chat a la derecha** en lugar de la terminal: burbujas, cambios en verde y rojo, resumen al acabar. La terminal sigue a un clic.
- **«Te necesitan»**: una lista con lo que espera tu respuesta, con un sonido para las preguntas y otro para lo terminado.
- **Permisos con botones** (Sí · Permitir siempre · No). Borrar, enviar, publicar, desplegar o cobrar se pregunta siempre.
- **Dictado sin servicios externos**: la voz se pasa a texto en tu ordenador con [whisper.cpp](https://github.com/ggml-org/whisper.cpp).
- **Respuesta sugerida** en gris, que se completa con Tab, y respuestas de un toque.
- **Un solo coordinador** puede pasar encargos a los demás, y cada encargo necesita tu visto bueno.
- **Sala de descanso**, modelo y esfuerzo por agente, archivos arrastrados al chat, aviso de chat largo, modo oscuro, móvil. Todo en español.

| Quién te necesita | Oscuro |
|---|---|
| ![Bandeja con lo pendiente](docs/oficina/07-te-necesitan.png) | ![Modo oscuro](docs/oficina/11-oscuro.png) |

<p><img src="docs/oficina/12-movil-sala.png" width="240" alt="La sala en el móvil"> <img src="docs/oficina/13-movil-permiso.png" width="240" alt="Un permiso en el móvil"></p>

Los agentes y textos de las capturas son inventados.

## Ponerla en marcha

Hace falta Node 20 o posterior y Claude Code con la sesión iniciada. Está hecha y probada en Windows 11; el dictado solo funciona en Windows.

```bash
npm ci --ignore-scripts
node esbuild.js
node dist/cli.js --port 3100
node scripts/instalar-voz.mjs   # opcional: dictado, 191 MB
```

El último paso descarga versiones fijas y comprueba su huella. Después, la voz no necesita internet.

### Quién coordina y qué carpetas son delicadas

En `~/.pixel-agents/oficina.json`:

```json
{
  "coordinador": "C:\\Agentes\\Coordinador",
  "carpetasDelicadas": ["C:\\Clientes"]
}
```

Sin ese archivo, nadie puede escribir a otro agente. En las carpetas delicadas no se abren agentes.

### Desde el móvil

1. Instala [Tailscale](https://tailscale.com/download) en el ordenador y en el móvil, con la misma cuenta.
2. Arranca con `--allowed-host mi-pc.mi-red.ts.net` y ejecuta una vez `tailscale serve --bg 3100`.
3. Abre en el móvil `https://mi-pc.mi-red.ts.net/?token=…` y añádela a la pantalla de inicio.

La dirección lleva la clave de acceso: no la compartas.

## Seguridad

- Solo escucha en este ordenador, y cada petición lleva clave.
- Los permisos y avisos se pasan a cada sesión al arrancarla. La oficina no guarda ahí nada en los ajustes globales de Claude, salvo los avisos de estado del Pixel Agents original, que pide permiso para instalarlos.
- Los agentes tienen vetados los archivos de la propia oficina y las lecturas que ya prohíbas en tus ajustes.

## Pruebas

```bash
cd server && npx vitest run __tests__/oficina.test.ts
node e2e/oficina/probar.mjs capturas pc      # en un navegador, con un Claude ficticio
node e2e/oficina/probar.mjs capturas movil
```

En Windows fallan 380 pruebas del servidor que también fallan en la versión 1.7.0 original. Las pruebas de navegador originales no se han adaptado a esta pantalla.

## Créditos y licencia

[MIT](LICENSE). Código original © 2026 Pablo De Lucca y colaboradores de Pixel Agents. Los personajes se basan en [Metro City, de JIK-A-4](https://jik-a-4.itch.io/metrocity-free-topdown-character-pack), publicado como CC0.
