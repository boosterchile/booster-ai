import { setTimeout as esperar } from 'node:timers/promises';
import type { Logger } from '@booster-ai/logger';
import {
  type PedirCodigoRecuperacionResponse,
  RECUPERAR_CLAVE_VIGENCIA_MINUTOS,
  esEmailDeRelleno,
  pedirCodigoRecuperacionSchema,
} from '@booster-ai/shared-schemas';
import { and, eq, isNotNull } from 'drizzle-orm';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { cuentaGestionadaPorBooster } from '../auth/acceso-plataforma.js';
import type { Db } from '../db/client.js';
import { users } from '../db/schema.js';
import { zValidator } from '../lib/validation.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { generateActivationPin, hashActivationPin } from '../services/activation-pin.js';
import { enviarCorreoRecuperacionClave } from '../services/notifications/clave-recuperacion-email.js';
import type { EmailSender } from '../services/notifications/email-sender.js';

/**
 * ADR-097, `.specs/recuperar-clave-correo` —
 * `POST /auth/restablecer-clave/codigo`: quien olvidó su clave pide un código,
 * que llega al correo de su cuenta. Lo usa en `POST /auth/restablecer-clave`.
 *
 * **Sin oráculo.** La respuesta es siempre `202 { ok: true }`: exista o no el
 * RUT, tenga o no clave, correo real o la cuenta activa. El scrypt de un
 * código se calcula en todas las ramas y la respuesta espera un piso fijo
 * (`pisoRespuestaMs`) que cubre la escritura y el envío, para que su duración
 * no delate la rama. Las únicas otras respuestas no dependen de la cuenta:
 * 400 (cuerpo inválido), 429 (límite) y 503 (Redis o la base caídos).
 *
 * **A quién se le emite.** A una cuenta con clave, en estado `activo`, con
 * correo real y que no es del personal de Booster (entra con correo y
 * contraseña, ADR-093). Una cuenta sin correo real recupera la clave con un
 * código del panel (`admin-restablecer-clave.ts`).
 *
 * **La clave actual no se toca.** Solo se guarda el hash del código y su
 * vencimiento. Un pedido de un tercero no saca a la persona de su cuenta; sí
 * reemplaza el código anterior, también uno emitido desde el panel.
 *
 * **Límites** por RUT y por IP con cubos propios, fail-closed
 * (`LIMITES_CODIGO_RECUPERACION` en `server.ts`): el endpoint no sirve para
 * mandar correos en masa. El cubo del RUT no se limpia con un 202, que acá no
 * es un éxito de autenticación.
 */

/** 3 pedidos por RUT y 10 por IP por hora; el 202 no reinicia el del RUT. */
export const LIMITES_CODIGO_RECUPERACION = {
  limitPerRut: 3,
  limitPerIp: 10,
  windowSeconds: 3600,
  resetOnSuccess: false,
} as const;

/** Piso de duración de la respuesta: cubre la escritura y el envío. */
const PISO_RESPUESTA_MS = 1500;

const VIGENCIA_MS = RECUPERAR_CLAVE_VIGENCIA_MINUTOS * 60 * 1000;

const RESPUESTA: PedirCodigoRecuperacionResponse = { ok: true };

type Resultado = 'emitido' | 'sin_cuenta_recuperable' | 'sin_correo';

function tieneCorreoReal(email: string | null): email is string {
  return typeof email === 'string' && email.trim().length > 0 && !esEmailDeRelleno(email);
}

export function createAuthRestablecerClaveCodigoRoutes(opts: {
  db: Db;
  logger: Logger;
  /** Límites por RUT y por IP, fail-closed. Corre antes de validar y de leer la base. */
  rateLimit: MiddlewareHandler;
  emailSender: EmailSender;
  webAppUrl: string;
  /** Lista de respaldo del personal (`BOOSTER_PLATFORM_ADMIN_EMAILS`). */
  platformAdminEmails: readonly string[];
  /** Solo para tests: el piso de duración de la respuesta. */
  pisoRespuestaMs?: number;
}): Hono {
  const app = new Hono();
  const pisoMs = opts.pisoRespuestaMs ?? PISO_RESPUESTA_MS;

  /** Busca la cuenta, emite el código y lo envía. */
  async function procesar(rut: string): Promise<Resultado> {
    /** El mismo scrypt que la emisión de un código, con el resultado descartado. */
    const sinEmitir = (resultado: Exclude<Resultado, 'emitido'>): Resultado => {
      hashActivationPin(generateActivationPin());
      return resultado;
    };

    // rls-allowlist: lookup pre-auth por RUT; es el predicado del endpoint.
    const [cuenta] = await opts.db
      .select({
        id: users.id,
        rut: users.rut,
        email: users.email,
        fullName: users.fullName,
        status: users.status,
        isPlatformAdmin: users.isPlatformAdmin,
        claveNumericaHash: users.claveNumericaHash,
      })
      .from(users)
      .where(eq(users.rut, rut))
      .limit(1);

    if (
      !cuenta?.rut ||
      !cuenta.claveNumericaHash ||
      cuenta.status !== 'activo' ||
      cuentaGestionadaPorBooster({ cuenta, lista: opts.platformAdminEmails })
    ) {
      return sinEmitir('sin_cuenta_recuperable');
    }
    if (!tieneCorreoReal(cuenta.email)) {
      return sinEmitir('sin_correo');
    }

    const codigo = generateActivationPin();
    const ahora = new Date();
    // La escritura repite las condiciones: si la cuenta se suspendió o la
    // marcaron como personal desde la lectura, no se emite nada.
    // rls-allowlist: escritura pre-auth sobre la cuenta encontrada por RUT.
    const escritas = await opts.db
      .update(users)
      .set({
        recoveryOtpHash: hashActivationPin(codigo),
        recoveryOtpExpiresAt: new Date(ahora.getTime() + VIGENCIA_MS),
        updatedAt: ahora,
      })
      .where(
        and(
          eq(users.id, cuenta.id),
          eq(users.status, 'activo'),
          isNotNull(users.claveNumericaHash),
          eq(users.isPlatformAdmin, false),
        ),
      )
      .returning({ id: users.id });
    if (escritas.length === 0) {
      return 'sin_cuenta_recuperable';
    }

    opts.logger.info(
      { event_type: 'clave.codigo_recuperacion', userId: cuenta.id },
      'auth-restablecer-clave-codigo: código emitido (código no logueado)',
    );
    await enviarCorreoRecuperacionClave({
      sender: opts.emailSender,
      logger: opts.logger,
      userId: cuenta.id,
      email: cuenta.email,
      nombre: cuenta.fullName,
      rut: cuenta.rut,
      codigo,
      vigenciaMinutos: RECUPERAR_CLAVE_VIGENCIA_MINUTOS,
      webAppUrl: opts.webAppUrl,
    });
    return 'emitido';
  }

  app.post(
    '/restablecer-clave/codigo',
    opts.rateLimit,
    zValidator('json', pedirCodigoRecuperacionSchema),
    async (c) => {
      const { rut } = c.req.valid('json');
      const piso = esperar(pisoMs);

      return await withBusinessSpan({ name: 'clave.pedir_codigo_recuperacion' }, async (span) => {
        const record = (resultado: Resultado | 'error') => {
          getBusinessCounter('clave_codigo_recuperacion_total').add(1, { resultado });
          setResultAttributes(span, { 'clave.resultado': resultado });
        };

        let resultado: Resultado;
        try {
          resultado = await procesar(rut);
        } catch (err) {
          opts.logger.error(
            { err, errMessage: err instanceof Error ? err.message : String(err) },
            'auth-restablecer-clave-codigo: no se pudo leer o escribir la cuenta',
          );
          record('error');
          await piso;
          return c.json({ error: 'service_unavailable', code: 'service_unavailable' }, 503);
        }

        if (resultado !== 'emitido') {
          opts.logger.info({ resultado }, 'auth-restablecer-clave-codigo: sin código que emitir');
        }
        record(resultado);
        await piso;
        return c.json(RESPUESTA, 202);
      });
    },
  );

  return app;
}
