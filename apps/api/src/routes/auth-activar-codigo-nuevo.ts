import { setTimeout as esperar } from 'node:timers/promises';
import type { Logger } from '@booster-ai/logger';
import {
  type PedirCodigoActivacionResponse,
  esEmailDeRelleno,
  pedirCodigoActivacionSchema,
} from '@booster-ai/shared-schemas';
import type { WhatsAppContentSender } from '@booster-ai/whatsapp-client';
import { and, asc, eq, isNull, like } from 'drizzle-orm';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { cuentaGestionadaPorBooster } from '../auth/acceso-plataforma.js';
import type { Db } from '../db/client.js';
import { conductores, empresas, memberships, users } from '../db/schema.js';
import { zValidator } from '../lib/validation.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { generateActivationPin, hashActivationPin } from '../services/activation-pin.js';
import { enviarCorreoActivacionConductor } from '../services/notifications/conductor-activacion-email.js';
import { enviarWhatsAppActivacionConductor } from '../services/notifications/conductor-activacion-whatsapp.js';
import {
  type RolActivacionCuenta,
  enviarCorreoActivacionCuenta,
} from '../services/notifications/cuenta-activacion-email.js';
import type { EmailSender } from '../services/notifications/email-sender.js';
import {
  PENDING_FIREBASE_UID_PREFIX,
  cuentaYaActivada,
  personaPrevia,
} from '../services/vinculo-persona.js';

/**
 * Frente 4 §4 — `POST /auth/activar/codigo-nuevo`: la persona que no recibió
 * su código, o lo dejó vencer, pide uno nuevo desde `/activar`.
 *
 * **Sin oráculo.** La respuesta es siempre `202 { ok: true }`: exista o no el
 * RUT y tenga o no una activación pendiente. El trabajo caro no queda en una
 * sola rama: el scrypt de un código se calcula en todas, y la respuesta espera
 * un piso fijo (`pisoRespuestaMs`) que cubre la escritura y los envíos, para
 * que su duración no delate la rama. Las únicas otras respuestas no dependen
 * de la cuenta: 400 (cuerpo inválido), 429 (límite) y 503 (Redis o la base
 * caídos).
 *
 * **Activación pendiente** (spec §4): cuenta sin clave y con `firebase_uid`
 * placeholder, ni `suspendido` ni `eliminado`, que no es del personal de
 * Booster, y además una de estas:
 *
 * - Su primera membresía, `pendiente_invitacion`, creada junto con la persona
 *   (la que `/auth/activar` activa). Vencida o no: es el caso que la pantalla
 *   resuelve. El código nuevo reinicia `invitado_en`, así que vence a los 7
 *   días, como el de la invitación.
 * - Un alta de conductor viva en una empresa, creada junto con la persona
 *   (su invitación, la que `/auth/driver-activate` consume), en una cuenta que
 *   no gestiona Booster.
 *
 * **El personal de Booster queda fuera.** Su cuenta activa solo con un código
 * del panel (`codigoPersonalVigente`): `activacion_vence_en` no nulo lo dejan
 * únicamente los dos emisores del panel, y este endpoint es otro emisor, que
 * lo deja en NULL (`.specs/acceso-panel-plataforma` SC9,
 * `test/unit/emisores-codigo-del-panel.test.ts`). Un código emitido acá no le
 * serviría, y rotarlo le quitaría el del panel: la cuenta recibe la misma
 * respuesta y nada cambia. Su código nuevo lo emite el panel.
 *
 * **El código sale solo si tiene por dónde llegar.** Viaja por correo (el
 * WhatsApp del conductor no lo lleva, ver `conductor-activacion-whatsapp.ts`).
 * Una cuenta sin correo real no recibe nada y su código vigente no se toca: si
 * se rotara, la persona perdería el que le dictaron sin recibir otro.
 *
 * **Límites** por RUT y por IP con cubos propios, fail-closed
 * (`createRateLimitPinMiddleware` con `LIMITES_CODIGO_NUEVO` en `server.ts`):
 * el endpoint no sirve para mandar correos en masa. El cubo del RUT no se
 * limpia con un 202, que acá no es un éxito de autenticación.
 */

/**
 * Límites del endpoint: 3 pedidos por RUT y 10 por IP por hora. El contador
 * del RUT no se reinicia con la respuesta 202, que se da siempre.
 */
export const LIMITES_CODIGO_NUEVO = {
  limitPerRut: 3,
  limitPerIp: 10,
  windowSeconds: 3600,
  resetOnSuccess: false,
} as const;

/** Piso de duración de la respuesta: cubre la escritura y los envíos. */
const PISO_RESPUESTA_MS = 1500;

const ESTADOS_SIN_ACTIVACION: readonly string[] = ['suspendido', 'eliminado'];

const RESPUESTA: PedirCodigoActivacionResponse = { ok: true };

type Canal = 'cuenta' | 'conductor';

type Destino =
  | {
      canal: 'cuenta';
      usuarioId: string;
      email: string;
      nombre: string;
      rut: string;
      empresa: string;
      rol: RolActivacionCuenta;
      membresiaId: string;
    }
  | {
      canal: 'conductor';
      usuarioId: string;
      email: string;
      telefono: string | null;
      nombre: string;
      rut: string;
      empresa: string;
    };

type Resultado = 'emitido' | 'sin_activacion_pendiente' | 'sin_canal';

function tieneCorreoReal(email: string | null): email is string {
  return typeof email === 'string' && email.trim().length > 0 && !esEmailDeRelleno(email);
}

/** La activación pendiente de la cuenta con ese RUT, o por qué no la hay. */
async function buscarActivacionPendiente(
  db: Db,
  rut: string,
  lista: readonly string[],
): Promise<Destino | 'sin_activacion_pendiente' | 'sin_canal'> {
  // rls-allowlist: lookup pre-auth por RUT; es el predicado del endpoint.
  const [cuenta] = await db
    .select({
      id: users.id,
      rut: users.rut,
      email: users.email,
      phone: users.phone,
      fullName: users.fullName,
      firebaseUid: users.firebaseUid,
      claveNumericaHash: users.claveNumericaHash,
      isPlatformAdmin: users.isPlatformAdmin,
      status: users.status,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.rut, rut))
    .limit(1);

  // El personal de Booster recibe su código solo del panel (ver arriba).
  if (
    !cuenta?.rut ||
    cuenta.isPlatformAdmin ||
    cuentaYaActivada(cuenta) ||
    ESTADOS_SIN_ACTIVACION.includes(cuenta.status)
  ) {
    return 'sin_activacion_pendiente';
  }

  let destino: Destino | null = null;
  {
    // Bloque propio: `primera` y `alta` no viven más allá de la búsqueda.
    // La misma membresía que `/auth/activar` activa: la primera de la persona.
    // rls-allowlist: lookup pre-auth ligado a la cuenta encontrada por RUT.
    const [primera] = await db
      .select({
        id: memberships.id,
        rol: memberships.role,
        estado: memberships.status,
        creadaEn: memberships.createdAt,
        empresa: empresas.legalName,
      })
      .from(memberships)
      .innerJoin(empresas, eq(empresas.id, memberships.empresaId))
      .where(eq(memberships.userId, cuenta.id))
      .orderBy(asc(memberships.createdAt), asc(memberships.id))
      .limit(1);

    if (
      primera?.estado === 'pendiente_invitacion' &&
      !personaPrevia(cuenta.createdAt, primera.creadaEn)
    ) {
      destino = {
        canal: 'cuenta',
        usuarioId: cuenta.id,
        email: cuenta.email,
        nombre: cuenta.fullName,
        rut: cuenta.rut,
        empresa: primera.empresa,
        rol: primera.rol,
        membresiaId: primera.id,
      };
    } else if (!cuentaGestionadaPorBooster({ cuenta, lista })) {
      // rls-allowlist: lookup pre-auth ligado a la cuenta encontrada por RUT.
      const [alta] = await db
        .select({ creadoEn: conductores.createdAt, empresa: empresas.legalName })
        .from(conductores)
        .innerJoin(empresas, eq(empresas.id, conductores.empresaId))
        .where(and(eq(conductores.userId, cuenta.id), isNull(conductores.deletedAt)))
        .limit(1);
      if (alta && !personaPrevia(cuenta.createdAt, alta.creadoEn)) {
        destino = {
          canal: 'conductor',
          usuarioId: cuenta.id,
          email: cuenta.email,
          telefono: cuenta.phone,
          nombre: cuenta.fullName,
          rut: cuenta.rut,
          empresa: alta.empresa,
        };
      }
    }
  }

  if (destino === null) {
    return 'sin_activacion_pendiente';
  }
  return tieneCorreoReal(destino.email) ? destino : 'sin_canal';
}

export function createAuthActivarCodigoNuevoRoutes(opts: {
  db: Db;
  logger: Logger;
  /** Límites por RUT y por IP, fail-closed. Corre antes de validar y de leer la base. */
  rateLimit: MiddlewareHandler;
  emailSender: EmailSender;
  webAppUrl: string;
  /** Ausente cuando Twilio no está configurado: el conductor recibe solo el correo. */
  whatsappClient?: WhatsAppContentSender;
  activacionContentSid?: string;
  /** Lista de respaldo del personal (`BOOSTER_PLATFORM_ADMIN_EMAILS`). */
  platformAdminEmails: readonly string[];
  /** Solo para tests: el piso de duración de la respuesta. */
  pisoRespuestaMs?: number;
}): Hono {
  const app = new Hono();
  const pisoMs = opts.pisoRespuestaMs ?? PISO_RESPUESTA_MS;

  async function notificar(destino: Destino, codigo: string): Promise<void> {
    if (destino.canal === 'cuenta') {
      await enviarCorreoActivacionCuenta({
        sender: opts.emailSender,
        logger: opts.logger,
        email: destino.email,
        nombre: destino.nombre,
        rut: destino.rut,
        codigo,
        empresa: destino.empresa,
        rol: destino.rol,
        webAppUrl: opts.webAppUrl,
      });
      return;
    }
    // Los mismos canales que su alta: WhatsApp (sin el PIN) y correo.
    await enviarWhatsAppActivacionConductor({
      client: opts.whatsappClient,
      contentSid: opts.activacionContentSid,
      logger: opts.logger,
      telefono: destino.telefono,
      nombre: destino.nombre,
      rut: destino.rut,
      empresa: destino.empresa,
    });
    await enviarCorreoActivacionConductor({
      sender: opts.emailSender,
      logger: opts.logger,
      email: destino.email,
      nombre: destino.nombre,
      rut: destino.rut,
      pin: codigo,
      empresa: destino.empresa,
      webAppUrl: opts.webAppUrl,
    });
  }

  /** Busca la activación pendiente, emite el código y lo envía. */
  async function procesar(rut: string): Promise<{ resultado: Resultado; canal?: Canal }> {
    const ahora = new Date();
    const destino = await buscarActivacionPendiente(opts.db, rut, opts.platformAdminEmails);
    if (typeof destino === 'string') {
      // El mismo scrypt que la emisión de un código, con el resultado descartado.
      hashActivationPin(generateActivationPin());
      return { resultado: destino };
    }

    const codigo = generateActivationPin();
    const emitido = await opts.db.transaction(async (tx) => {
      // El hash nuevo reemplaza al anterior: el código previo deja de servir.
      // La escritura exige que la cuenta siga provisoria y fuera del personal:
      // si se activó o la marcaron desde la lectura, no se emite nada.
      // rls-allowlist: escritura pre-auth sobre la cuenta encontrada por RUT.
      const escritas = await tx
        .update(users)
        .set({
          activationPinHash: hashActivationPin(codigo),
          // Emisor fuera del panel: deja el vencimiento del panel en NULL (SC9).
          activacionVenceEn: null,
          updatedAt: ahora,
        })
        .where(
          and(
            eq(users.id, destino.usuarioId),
            isNull(users.claveNumericaHash),
            like(users.firebaseUid, `${PENDING_FIREBASE_UID_PREFIX}%`),
            eq(users.isPlatformAdmin, false),
          ),
        )
        .returning({ id: users.id });
      if (escritas.length === 0) {
        return false;
      }
      if (destino.canal === 'cuenta') {
        // La ventana de 7 días de `/auth/activar` corre desde el código nuevo.
        // rls-allowlist: la invitación de la cuenta recién re-emitida.
        await tx
          .update(memberships)
          .set({ invitedAt: ahora, updatedAt: ahora })
          .where(eq(memberships.id, destino.membresiaId));
      }
      return true;
    });
    if (!emitido) {
      // Se activó entre la lectura y la escritura.
      return { resultado: 'sin_activacion_pendiente' };
    }

    opts.logger.info(
      {
        event_type: 'activacion.codigo_nuevo',
        userId: destino.usuarioId,
        canal: destino.canal,
      },
      'auth-activar-codigo-nuevo: código emitido (código no logueado)',
    );
    await notificar(destino, codigo);
    return { resultado: 'emitido', canal: destino.canal };
  }

  app.post(
    '/activar/codigo-nuevo',
    opts.rateLimit,
    zValidator('json', pedirCodigoActivacionSchema),
    async (c) => {
      const { rut } = c.req.valid('json');
      const piso = esperar(pisoMs);

      return await withBusinessSpan({ name: 'auth.activar_codigo_nuevo' }, async (span) => {
        const record = (resultado: Resultado | 'error', canal?: Canal) => {
          getBusinessCounter('auth_activar_codigo_nuevo_total').add(1, {
            resultado,
            ...(canal ? { canal } : {}),
          });
          setResultAttributes(span, {
            'activacion.resultado': resultado,
            'activacion.canal': canal,
          });
        };

        let salida: { resultado: Resultado; canal?: Canal };
        try {
          salida = await procesar(rut);
        } catch (err) {
          opts.logger.error(
            { err, errMessage: err instanceof Error ? err.message : String(err) },
            'auth-activar-codigo-nuevo: no se pudo leer o escribir la cuenta',
          );
          record('error');
          await piso;
          return c.json({ error: 'service_unavailable', code: 'service_unavailable' }, 503);
        }

        if (salida.resultado !== 'emitido') {
          opts.logger.info(
            { resultado: salida.resultado },
            'auth-activar-codigo-nuevo: sin código que emitir',
          );
        }
        record(salida.resultado, salida.canal);
        await piso;
        return c.json(RESPUESTA, 202);
      });
    },
  );

  return app;
}
