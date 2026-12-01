import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { assignments } from '../db/schema.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * El enlace de seguimiento público de una carga que cambia de transportista
 * (ADR-095 §4). Cuando el asignado desiste, su asignación queda sustituida
 * con el enlace que el destinatario ya recibió. Al crear la asignación del
 * reemplazo, la sustituida suelta el enlace (el token es único) y la nueva lo
 * toma: el destinatario sigue viendo la carga con el mismo enlace.
 *
 * Devuelve el token y su vencimiento, o null si la carga no viene de un
 * desistimiento. Corre dentro de la transacción que crea la asignación, con
 * el viaje ya bloqueado.
 */
export async function soltarEnlaceDeSeguimiento(
  tx: Tx,
  opts: { tripId: string; now: Date },
): Promise<{ token: string; expira: Date | null } | null> {
  const [sustituida] = await tx
    .select({
      id: assignments.id,
      token: assignments.publicTrackingToken,
      expira: assignments.trackingTokenExpiresAt,
    })
    .from(assignments)
    .where(
      and(
        // A propósito sin `asignacionDelViaje`: se buscan las sustituidas.
        sql`${assignments.tripId} = ${opts.tripId}`,
        isNotNull(assignments.sustituidaEn),
        isNotNull(assignments.publicTrackingToken),
      ),
    )
    .orderBy(desc(assignments.sustituidaEn))
    .limit(1)
    .for('update');
  if (!sustituida?.token) {
    return null;
  }
  // rls-allowlist: asignación sustituida del viaje ya bloqueado por quien llama.
  await tx
    .update(assignments)
    .set({ publicTrackingToken: null, updatedAt: opts.now })
    .where(eq(assignments.id, sustituida.id));
  return { token: sustituida.token, expira: sustituida.expira };
}
