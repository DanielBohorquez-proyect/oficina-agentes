import { z } from 'zod';

import { oficina } from '../../oficina/oficina.js';
import { defineTool, ok, refuse } from '../tool.js';

/** La única herramienta del Coordinador. Cada uso necesita el sí del usuario en
 *  el chat: el servidor lo comprueba aquí, diga lo que diga la sesión. */
export const pasarEncargo = defineTool({
  name: 'pasar_encargo',
  title: 'Pasar un encargo',
  description:
    'Pasa un encargo a otro agente de la oficina: si está cerrado, lo abre. El usuario ve el texto ' +
    'completo y lo aprueba cada vez. `agente` es su nombre en la oficina; `encargo`, el texto que ' +
    'recibirá; `resumen`, de qué va en pocas palabras. No devuelve su resultado: el usuario habla ' +
    'con él en su chat.',
  input: {
    agente: z.string().min(1).max(80),
    encargo: z.string().min(1).max(20_000),
    resumen: z.string().min(1).max(120),
  },
  group: null,
  changes: true,
  uses: ['messaging'],
  run: async (args, { caller, office }) => {
    const o = oficina();
    if (!o) return refuse('La oficina no está abierta.');
    if (!o.usarVistoBueno(caller, args)) {
      return refuse('Falta el sí del usuario en el chat de la oficina. Vuelve a pedírselo.');
    }
    const r = await o.pasarEncargo(caller, args.agente, args.encargo);
    if (!r.ok) return refuse(r.reason);
    office.messaging.showMessage({ fromId: caller, toIds: [r.id], gist: args.resumen });
    return ok({ agente: args.agente, recien_abierto: r.nuevo, entregado: true });
  },
});
