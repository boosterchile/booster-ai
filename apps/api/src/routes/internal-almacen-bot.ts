import type { Logger } from '@booster-ai/logger';
import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '../lib/validation.js';
import type { ClienteKv } from '../services/almacen-efimero/tipos.js';

/**
 * `POST /internal/almacen-bot` — almacén efímero del bot de WhatsApp
 * (.specs/retiro-memorystore). El bot no tiene acceso a Cloud SQL; con
 * `ALMACEN_EFIMERO=postgres` guarda sus sesiones (`bot:session:*`) y su dedupe
 * de webhooks de Twilio (`bot:dedup:*`) a través de este endpoint, que usa el
 * mismo almacén del api.
 *
 * Auth: OIDC service-to-service (`authMiddleware`, montado en server.ts), igual
 * que `/trip-requests`, que ya llama el bot. Defensa extra: solo acepta claves
 * `bot:` — un caller interno no puede leer ni tocar los contadores de límites
 * ni los tickets del SSE del api.
 *
 * Respuestas: `get` → `{ valor }`, `set` → `{ resultado: 'OK' | null }`,
 * `del` → `{ borradas }`. Si el almacén falla → 503 (el bot decide: el dedupe
 * sigue de largo, la sesión responde con su mensaje de error).
 */

const CLAVE = z
  .string()
  .regex(/^bot:[A-Za-z0-9:+._-]{1,200}$/, 'solo claves bot:<…> (letras, dígitos, : + . _ -)');

/** Sesiones del bot: snapshot de XState, unos pocos KB. Tope holgado. */
const MAX_VALOR = 64 * 1024;
/** TTL máximo: las sesiones viven 30 min y el dedupe horas. */
const MAX_TTL_S = 7 * 24 * 3600;

export const almacenBotSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('get'), clave: CLAVE }),
  z.object({
    op: z.literal('set'),
    clave: CLAVE,
    valor: z.string().max(MAX_VALOR),
    ttlSegundos: z.number().int().min(1).max(MAX_TTL_S),
    soloSiNoExiste: z.boolean().optional(),
  }),
  z.object({ op: z.literal('del'), clave: CLAVE }),
]);

export function createInternalAlmacenBotRoutes(opts: { almacen: ClienteKv; logger: Logger }) {
  const { almacen, logger } = opts;
  const app = new Hono();

  app.post('/', zValidator('json', almacenBotSchema), async (c) => {
    const input = c.req.valid('json');
    try {
      if (input.op === 'get') {
        return c.json({ valor: await almacen.get(input.clave) });
      }
      if (input.op === 'set') {
        const resultado = input.soloSiNoExiste
          ? await almacen.set(input.clave, input.valor, 'EX', input.ttlSegundos, 'NX')
          : await almacen.set(input.clave, input.valor, 'EX', input.ttlSegundos);
        return c.json({ resultado: resultado === null ? null : 'OK' });
      }
      return c.json({ borradas: await almacen.del(input.clave) });
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err), op: input.op },
        'internal-almacen-bot: el almacén efímero falló',
      );
      return c.json({ error: 'service_unavailable' }, 503);
    }
  });

  return app;
}
