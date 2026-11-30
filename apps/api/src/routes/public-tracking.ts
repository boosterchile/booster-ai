/**
 * Endpoint público para tracking del shipper / consignee (Phase 5 PR-L1).
 *
 * GET /public/tracking/:token  → estado del trip + posición reciente
 *   (Teltonika fresco o, si no, móvil del conductor; `position_source` dice
 *   cuál — `.specs/tracking-live-unificado/`)
 *
 * **No requiere auth** — la defensa es la opacidad del token. El handler
 * NUNCA expone:
 *   - Plate completa (solo últimos 4 chars)
 *   - Driver name / RUT
 *   - Precio
 *   - Telemetría histórica más vieja que 30 min
 *
 * **Rate limiting** (P1-4, audit 2026-06-14): cap per-IP de 60 req/60s
 * aplicado por el middleware `rate-limit-public-tracking` en server.ts
 * (montado en `/public/tracking/*` antes de estas rutas). Defense-in-depth
 * sobre la opacidad del token (122 bits): acota enumeración / agotamiento
 * desde un origen. El flood distribuido de un mismo token queda para Cloud
 * Armor (cascade, docs/qa/rate-limit-cascade.md).
 */

import type { Logger } from '@booster-ai/logger';
import { enviarMensajeCortoBodySchema } from '@booster-ai/shared-schemas';
import { Hono } from 'hono';
import type { Db } from '../db/client.js';
import { zValidator } from '../lib/validation.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { getPublicTracking, resolverAsignacionPorToken } from '../services/get-public-tracking.js';
import { enviarMensajeCorto } from '../services/mensajes-cortos.js';

/** mensajes-cortos-conductor: mensajes enviados, por remitente y resultado. */
const mensajesCortosCounter = getBusinessCounter('mensajes_cortos_total');

export function createPublicTrackingRoutes(opts: {
  db: Db;
  logger: Logger;
  /**
   * GCP project ID para X-Goog-User-Project en Routes API (ADR-038).
   * Si presente, ETA del tracking público se calcula con distancia por
   * carretera real al destino exacto (vs centroide regional). Fallback
   * transparente al método de PR-L2b si ausente o si el call falla.
   */
  routesProjectId?: string | undefined;
}) {
  const app = new Hono();

  app.get('/:token', async (c) => {
    const token = c.req.param('token');

    const result = await getPublicTracking({
      db: opts.db,
      logger: opts.logger,
      token,
      ...(opts.routesProjectId ? { routesProjectId: opts.routesProjectId } : {}),
    });

    // Un enlace de seguimiento es personal: los buscadores no lo indexan y el
    // navegador no lo manda como referente a otro sitio. Va en 200 y en 404.
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('Referrer-Policy', 'no-referrer');

    if (result.status === 'not_found') {
      // 404 con mensaje neutro — no leak de "el token tiene formato
      // inválido" vs "el token no existe en DB".
      return c.json({ error: 'not_found' }, 404);
    }

    // El body incluye la edad del último ping, calculada en este request.
    // `public, max-age=30` dejaba al browser (y a un caché compartido)
    // repetir el snapshot: el poll y el botón Refrescar no veían la
    // posición nueva hasta que vencía el max-age. El cliente ya pollea
    // cada 30s en un viaje activo; el rate-limit acota el resto.
    c.header('Cache-Control', 'private, no-store');

    return c.json(result);
  });

  // ---------------------------------------------------------------------
  // POST /:token/mensajes — quien recibe le avisa algo a quien conduce
  // (`.specs/mensajes-cortos-conductor`). Solo un código del catálogo
  // cerrado; sin texto libre. No devuelve nada del conductor: ni respuesta
  // ni si el mensaje fue leído. Token inválido o vencido: 404 neutro.
  // ---------------------------------------------------------------------
  app.post('/:token/mensajes', zValidator('json', enviarMensajeCortoBodySchema), async (c) => {
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cache-Control', 'private, no-store');
    const body = c.req.valid('json');
    return await withBusinessSpan(
      {
        name: 'public_tracking.mensaje_corto',
        attributes: { 'booster.mensaje_corto.codigo': body.codigo },
      },
      async (span) => {
        const asignacion = await resolverAsignacionPorToken({
          db: opts.db,
          token: c.req.param('token'),
        });
        if (!asignacion) {
          setResultAttributes(span, { 'booster.mensaje_corto.resultado': 'not_found' });
          return c.json({ error: 'not_found' }, 404);
        }
        const resultado = await enviarMensajeCorto({
          db: opts.db,
          assignmentId: asignacion.assignmentId,
          remitente: 'destinatario',
          codigo: body.codigo,
          hora: body.hora ?? null,
          userId: null,
        });
        const code = resultado.ok ? 'enviado' : resultado.code;
        setResultAttributes(span, { 'booster.mensaje_corto.resultado': code });
        mensajesCortosCounter.add(1, { remitente: 'destinatario', resultado: code });
        if (!resultado.ok) {
          if (resultado.code === 'assignment_not_found') {
            return c.json({ error: 'not_found' }, 404);
          }
          return c.json(
            { error: resultado.code, code: resultado.code },
            resultado.code === 'viaje_cerrado' ? 409 : 429,
          );
        }
        return c.json({ ok: true }, 201);
      },
    );
  });

  return app;
}
