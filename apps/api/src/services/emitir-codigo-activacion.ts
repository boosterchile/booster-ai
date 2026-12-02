import { and, eq, isNull, like } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { memberships, users } from '../db/schema.js';
import { generateActivationPin, hashActivationPin } from './activation-pin.js';
import { PENDING_FIREBASE_UID_PREFIX } from './vinculo-persona.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Emite un código de activación nuevo para una cuenta que sigue provisoria.
 *
 * Lo usan las re-emisiones del panel (`admin-empresa-miembros`,
 * `admin-personal-booster`) y el pedido de la propia persona desde `/activar`
 * (`auth-activar-codigo-nuevo`). Es el mismo acto en los tres:
 *
 * - El hash nuevo reemplaza al anterior: el código previo deja de servir.
 * - La escritura exige que la cuenta siga provisoria (sin clave y con el
 *   `firebase_uid` placeholder). Si se activó entre la lectura de quien llama
 *   y esta escritura, no se emite nada y devuelve `null`.
 * - `venceEn` va a `activacion_vence_en`. No nulo significa «código del panel
 *   del personal» (`codigoPersonalVigente`): solo lo pasan los emisores que
 *   pueden dejar un código que active al personal de Booster. Los demás pasan
 *   `null`.
 * - Con `membresiaId`, la invitación se reinicia (`invitado_en = ahora`): la
 *   ventana de 7 días de `/auth/activar` corre desde el código nuevo.
 *
 * Devuelve el código en claro. Nunca debe entrar a un log.
 */
export async function emitirCodigoActivacion(
  tx: Db | Tx,
  opts: {
    usuarioId: string;
    venceEn: Date | null;
    ahora: Date;
    membresiaId?: string;
  },
): Promise<string | null> {
  const codigo = generateActivationPin();
  // rls-allowlist: emisión de código sobre una fila que quien llama ya autorizó.
  const escritas = await tx
    .update(users)
    .set({
      activationPinHash: hashActivationPin(codigo),
      activacionVenceEn: opts.venceEn,
      updatedAt: opts.ahora,
    })
    .where(
      and(
        eq(users.id, opts.usuarioId),
        isNull(users.claveNumericaHash),
        like(users.firebaseUid, `${PENDING_FIREBASE_UID_PREFIX}%`),
      ),
    )
    .returning({ id: users.id });
  if (escritas.length === 0) {
    return null;
  }
  if (opts.membresiaId) {
    // rls-allowlist: la invitación de la cuenta recién re-emitida.
    await tx
      .update(memberships)
      .set({ invitedAt: opts.ahora, updatedAt: opts.ahora })
      .where(eq(memberships.id, opts.membresiaId));
  }
  return codigo;
}
