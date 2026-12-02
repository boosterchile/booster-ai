import { randomUUID } from 'node:crypto';
import type { Logger } from '@booster-ai/logger';
import { signupRequestSchema } from '@booster-ai/shared-schemas';
import { Hono } from 'hono';
import { config as appConfig } from '../config.js';
import type { Db } from '../db/client.js';
import { zValidator } from '../lib/validation.js';
import type { SignupRequestNotifier } from '../services/notifications/signup-request-email.js';
import { submitSignupRequest } from '../services/signup-request.js';

/**
 * T8 SEC-001 Sprint 2b — `POST /api/v1/signup-request` (sec-001-cierre §3
 * H1.2 SC-1.2.1 + SC-1.2.5; ADR-052).
 *
 * Endpoint público (sin firebase auth) que reemplaza el flow
 * `createUserWithEmailAndPassword` client-side. Encadena con:
 *
 *   1. Rate-limit middleware (5/15min/IP, scope `rl:signup-request:<ip>`,
 *      fail-closed 503 si Redis down) montado upstream en server.ts.
 *   2. zValidator body — valida `{ email, nombreCompleto }` y, opcionales,
 *      `{ tipoSolicitante, empresa, telefono }` (frente 4 §1). Invalid → 422.
 *   3. Service `submitSignupRequest` — INSERT si email no en `users`,
 *      shadow si ya existe o está en la lista de respaldo del panel
 *      (response idéntico). Email enumeration defense. Con INSERT avisa por
 *      correo a las personas con acceso al panel.
 *
 * Response:
 *   - 202 { ok: true } — siempre que la request pasó el rate-limit + zValidator.
 *     Idéntico para `outcome=submitted` y `outcome=shadowed` (anti-enumeration).
 *   - 422 — body inválido (zValidator) o campos missing.
 *   - 429 — rate-limit fired (middleware upstream).
 *   - 503 — Redis down (middleware fail-closed) o DB throw (route catch).
 */

const signupRequestBodySchema = signupRequestSchema.pick({
  email: true,
  nombreCompleto: true,
  tipoSolicitante: true,
  empresa: true,
  telefono: true,
});

/**
 * Piso de tiempo de la respuesta 202 (`.specs/frente4-alta-primer-viaje` §2).
 * Una solicitud nueva envía el aviso por correo antes de responder; un correo
 * ya usado no envía nada. Con el piso, las dos respuestas tardan lo mismo
 * mientras el proveedor responda dentro de él.
 */
export const PISO_RESPUESTA_MS = 1500;

async function esperarHasta(instante: number): Promise<void> {
  const resto = instante - Date.now();
  if (resto > 0) {
    await new Promise((resolve) => setTimeout(resolve, resto));
  }
}

export function createSignupRequestRoutes(opts: {
  db: Db;
  logger: Logger;
  notifier: SignupRequestNotifier;
  /** Solo para tests; por defecto `PISO_RESPUESTA_MS`. */
  pisoRespuestaMs?: number;
}): Hono {
  const app = new Hono();
  const piso = opts.pisoRespuestaMs ?? PISO_RESPUESTA_MS;

  app.post('/', zValidator('json', signupRequestBodySchema), async (c) => {
    const inicio = Date.now();
    const body = c.req.valid('json');
    const correlationId = c.req.header('x-correlation-id') ?? randomUUID();

    try {
      await submitSignupRequest(
        opts.db,
        opts.logger,
        body,
        correlationId,
        appConfig.BOOSTER_PLATFORM_ADMIN_EMAILS,
        opts.notifier,
      );
      // Response idéntico independiente del outcome (submitted vs shadowed)
      // — defensa contra email enumeration (SC-1.2.5) —, también en el tiempo.
      await esperarHasta(inicio + piso);
      return c.json({ ok: true }, 202);
    } catch (err) {
      // Service-layer error (DB unreachable, INSERT throw inesperado).
      // 503 sin detail al cliente; structured log para diagnose interno.
      opts.logger.error({ err, correlationId }, 'signup-request: service threw; respondiendo 503');
      return c.json({ error: 'service_unavailable', code: 'service_unavailable' }, 503);
    }
  });

  return app;
}
