import type { Logger } from '@booster-ai/logger';
import {
  CODIGO_CUENTA_PERSONAL_BOOSTER,
  MENSAJE_CUENTA_PERSONAL_BOOSTER,
  RESTABLECER_CLAVE_VIGENCIA_HORAS,
  emitirRestablecimientoClaveResponseSchema,
  emitirRestablecimientoClaveSchema,
} from '@booster-ai/shared-schemas';
import { and, eq, isNotNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { cuentaGestionadaPorBooster } from '../auth/acceso-plataforma.js';
import type { Db } from '../db/client.js';
import { users } from '../db/schema.js';
import { zValidator } from '../lib/validation.js';
import { requirePlatformAdmin } from '../middleware/require-platform-admin.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { generateActivationPin, hashActivationPin } from '../services/activation-pin.js';

/**
 * `.specs/restablecer-clave-panel` — `POST /admin/usuarios/restablecer-clave`.
 *
 * El «reset admin» del ADR-035: un platform-admin emite un código de un solo
 * uso para una persona que olvidó su clave numérica. La persona lo usa en
 * `POST /auth/restablecer-clave` y elige una clave nueva.
 *
 * **La clave actual no se toca.** La emisión solo deja el hash del código en
 * `recovery_otp_hash` y su vencimiento en `recovery_otp_expires_at`. Si el
 * código se emitió por error, vence solo y la persona sigue entrando igual.
 *
 * **A quién se le emite.** A una cuenta con clave, en estado `activo`, que no
 * es del personal de Booster. Una cuenta sin clave todavía no se activó: su
 * camino es el código de activación. El personal de Booster entra por correo
 * y contraseña; su cuenta se gestiona desde el panel del personal.
 *
 * El código en claro vive solo en la respuesta. No se registra en logs.
 */

const VIGENCIA_MS = RESTABLECER_CLAVE_VIGENCIA_HORAS * 60 * 60 * 1000;

export function createAdminRestablecerClaveRoutes(opts: {
  db: Db;
  logger: Logger;
  /** Lista de respaldo del panel: esas cuentas también son del personal. */
  platformAdminEmails: readonly string[];
}): Hono {
  const app = new Hono();

  app.post(
    '/restablecer-clave',
    zValidator('json', emitirRestablecimientoClaveSchema),
    async (c) => {
      const admin = requirePlatformAdmin(c);
      if (!admin.ok) {
        return admin.response;
      }
      const { rut } = c.req.valid('json');

      return await withBusinessSpan({ name: 'clave.emitir_restablecimiento' }, async (span) => {
        const record = (resultado: string) => {
          getBusinessCounter('clave_restablecimiento_emitido_total').add(1, { resultado });
          setResultAttributes(span, { 'clave.resultado': resultado });
        };

        // rls-allowlist: admin platform-wide query — protegido por requirePlatformAdmin.
        const filas = await opts.db
          .select({
            id: users.id,
            rut: users.rut,
            fullName: users.fullName,
            email: users.email,
            status: users.status,
            claveNumericaHash: users.claveNumericaHash,
            isPlatformAdmin: users.isPlatformAdmin,
          })
          .from(users)
          .where(eq(users.rut, rut))
          .limit(1);
        const persona = filas[0];

        if (!persona) {
          record('usuario_no_encontrado');
          return c.json({ error: 'not_found', code: 'usuario_no_encontrado' }, 404);
        }
        if (cuentaGestionadaPorBooster({ cuenta: persona, lista: opts.platformAdminEmails })) {
          record(CODIGO_CUENTA_PERSONAL_BOOSTER);
          return c.json(
            {
              error: 'conflict',
              code: CODIGO_CUENTA_PERSONAL_BOOSTER,
              message: MENSAJE_CUENTA_PERSONAL_BOOSTER,
            },
            409,
          );
        }
        if (persona.status !== 'activo') {
          record('cuenta_no_activa');
          return c.json({ error: 'conflict', code: 'cuenta_no_activa' }, 409);
        }
        if (!persona.claveNumericaHash) {
          record('cuenta_sin_activar');
          return c.json({ error: 'conflict', code: 'cuenta_sin_activar' }, 409);
        }

        const codigo = generateActivationPin();
        const ahora = new Date();
        const expiraEn = new Date(ahora.getTime() + VIGENCIA_MS);

        // El UPDATE repite las condiciones: si la cuenta se suspendió entre la
        // lectura y esta escritura, no recibe código.
        // rls-allowlist: admin platform-wide update — protegido por requirePlatformAdmin.
        const escritas = await opts.db
          .update(users)
          .set({
            recoveryOtpHash: hashActivationPin(codigo),
            recoveryOtpExpiresAt: expiraEn,
            updatedAt: ahora,
          })
          .where(
            and(
              eq(users.id, persona.id),
              eq(users.status, 'activo'),
              isNotNull(users.claveNumericaHash),
            ),
          )
          .returning({ id: users.id });
        if (escritas.length === 0) {
          record('cuenta_no_activa');
          return c.json({ error: 'conflict', code: 'cuenta_no_activa' }, 409);
        }

        opts.logger.info(
          { userId: persona.id, emitidoPor: admin.adminEmail, expiraEn: expiraEn.toISOString() },
          'admin-restablecer-clave: código emitido (código no logueado)',
        );
        record('emitido');

        return c.json(
          emitirRestablecimientoClaveResponseSchema.parse({
            codigo,
            expira_en: expiraEn.toISOString(),
            user_id: persona.id,
            nombre: persona.fullName,
            rut: persona.rut ?? rut,
          }),
          200,
        );
      });
    },
  );

  return app;
}
