import type { Logger } from '@booster-ai/logger';
import { restablecerClaveSchema } from '@booster-ai/shared-schemas';
import { and, eq } from 'drizzle-orm';
import type { Auth } from 'firebase-admin/auth';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { cuentaGestionadaPorBooster } from '../auth/acceso-plataforma.js';
import type { Db } from '../db/client.js';
import { users } from '../db/schema.js';
import { zValidator } from '../lib/validation.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import {
  generateActivationPin,
  hashActivationPin,
  verifyActivationPin,
} from '../services/activation-pin.js';
import { hashClaveNumerica } from '../services/clave-numerica.js';
import { PENDING_FIREBASE_UID_PREFIX } from '../services/vinculo-persona.js';

/**
 * `.specs/restablecer-clave-panel` — `POST /auth/restablecer-clave`.
 *
 * La persona que olvidó su clave usa el código que le emitió un
 * platform-admin (`POST /admin/usuarios/restablecer-clave`) y elige una clave
 * nueva. Pública por diseño: quien olvidó su clave no tiene sesión.
 *
 * **Sin oráculo.** RUT inexistente, cuenta sin código, código incorrecto o
 * vencido, cuenta sin clave, cuenta que no está `activo` y cuenta del
 * personal de Booster reciben la misma 401. Sin código pendiente se verifica
 * igual contra un hash de relleno, para gastar el mismo scrypt.
 *
 * **Un solo uso, también en paralelo.** La escritura exige que el hash
 * guardado siga siendo el que se verificó. Si otro pedido lo consumió o una
 * emisión nueva lo reemplazó en el intervalo, no escribe.
 *
 * **No entrega sesión.** Responde `{ ok: true }` y la persona entra por
 * `/login` con su clave nueva. Las sesiones que la cuenta tenía abiertas se
 * cierran: quien restablece una clave puede haberla perdido a manos de otro.
 */

/** Hash de un código al azar, con los mismos parámetros que los reales. */
const HASH_DE_RELLENO = hashActivationPin(generateActivationPin());

export function createAuthRestablecerClaveRoutes(opts: {
  db: Db;
  logger: Logger;
  firebaseAuth: Pick<Auth, 'revokeRefreshTokens'>;
  /** Límite de intentos por RUT e IP. Corre antes de validar y de leer la base. */
  rateLimit: MiddlewareHandler;
  /** Lista de respaldo del panel: esas cuentas también son del personal. */
  platformAdminEmails: readonly string[];
}): Hono {
  const app = new Hono();

  app.post(
    '/restablecer-clave',
    opts.rateLimit,
    zValidator('json', restablecerClaveSchema),
    async (c) => {
      const body = c.req.valid('json');

      return await withBusinessSpan({ name: 'clave.restablecer' }, async (span) => {
        /** Respuesta única para todos los rechazos (anti-enumeración). */
        const rechazo = (motivo: string) => {
          getBusinessCounter('clave_restablecida_total').add(1, { resultado: 'rechazado' });
          setResultAttributes(span, { 'clave.resultado': 'rechazado' });
          opts.logger.info({ motivo }, 'auth-restablecer-clave: rechazado');
          return c.json({ error: 'invalid_credentials', code: 'invalid_credentials' }, 401);
        };

        // rls-allowlist: lookup pre-auth por RUT; es el predicado del endpoint.
        const filas = await opts.db
          .select({
            id: users.id,
            email: users.email,
            firebaseUid: users.firebaseUid,
            status: users.status,
            isPlatformAdmin: users.isPlatformAdmin,
            claveNumericaHash: users.claveNumericaHash,
            recoveryOtpHash: users.recoveryOtpHash,
            recoveryOtpExpiresAt: users.recoveryOtpExpiresAt,
          })
          .from(users)
          .where(eq(users.rut, body.rut))
          .limit(1);
        const user = filas[0];

        if (!user?.recoveryOtpHash) {
          verifyActivationPin(body.codigo, HASH_DE_RELLENO);
          return rechazo('sin_codigo_pendiente');
        }
        const hashVerificado = user.recoveryOtpHash;
        if (!verifyActivationPin(body.codigo, hashVerificado)) {
          return rechazo('codigo_incorrecto');
        }
        if (
          user.recoveryOtpExpiresAt === null ||
          new Date(user.recoveryOtpExpiresAt).getTime() < Date.now()
        ) {
          return rechazo('codigo_vencido');
        }
        if (
          !user.claveNumericaHash ||
          user.status !== 'activo' ||
          cuentaGestionadaPorBooster({ cuenta: user, lista: opts.platformAdminEmails })
        ) {
          return rechazo('cuenta_no_admite_restablecer');
        }

        // rls-allowlist: escritura pre-auth ligada a la fila recién verificada.
        const escritas = await opts.db
          .update(users)
          .set({
            claveNumericaHash: hashClaveNumerica(body.clave_numerica),
            recoveryOtpHash: null,
            recoveryOtpExpiresAt: null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(users.id, user.id),
              eq(users.recoveryOtpHash, hashVerificado),
              eq(users.status, 'activo'),
            ),
          )
          .returning({ id: users.id });
        if (escritas.length === 0) {
          return rechazo('codigo_cambio_antes_de_escribir');
        }

        // La clave ya cambió. Cerrar las sesiones es defensa adicional: si el
        // proveedor falla, se registra y la respuesta sigue siendo un éxito.
        if (!user.firebaseUid.startsWith(PENDING_FIREBASE_UID_PREFIX)) {
          try {
            await opts.firebaseAuth.revokeRefreshTokens(user.firebaseUid);
          } catch (err) {
            opts.logger.error(
              { err, userId: user.id },
              'auth-restablecer-clave: la clave cambió pero no se pudieron cerrar las sesiones',
            );
          }
        }

        getBusinessCounter('clave_restablecida_total').add(1, { resultado: 'ok' });
        setResultAttributes(span, { 'clave.resultado': 'ok' });
        opts.logger.info({ userId: user.id }, 'auth-restablecer-clave: clave restablecida');
        return c.json({ ok: true }, 200);
      });
    },
  );

  return app;
}
