import type { Logger } from '@booster-ai/logger';
import { assertTransicion } from '@booster-ai/trip-state-machine';
import { and, asc, eq, isNotNull, lt } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { offers, tripEvents, trips } from '../db/schema.js';

/**
 * Cierra las cargas que nadie tomó (`.specs/asignacion-el-generador-elige`,
 * frente 1; §9, decisión 10 del PO): una carga en `ofertas_enviadas` pasa a
 * `expirado` cuando su ventana de retiro terminó sin transportista.
 *
 * No cierra al vencer las ofertas: mientras la ventana siga abierta, la carga
 * se puede reclamar (BARH-23). Una carga sin ventana de retiro no se toca.
 *
 * Idempotente. Cada carga se cierra en su propia transacción, con el bloqueo
 * de la fila del viaje que también toman aceptar, reclamar y cancelar: si
 * alguien la tomó o la anuló en el intertanto, se salta.
 */

/** Cargas que cierra una corrida; el resto queda para la siguiente. */
export const TOPE_CIERRE_POR_CORRIDA = 200;

export interface CerrarCargasOptions {
  db: Db;
  logger: Logger;
  /** Inyectable en pruebas. */
  ahora?: Date;
  tope?: number;
}

export interface CerrarCargasResultado {
  /** Ids de las cargas que pasaron a `expirado`, de la ventana más antigua a la más nueva. */
  expiradas: string[];
  /** Ofertas pendientes que quedaron `expirada` junto con su carga. */
  ofertasExpiradas: number;
}

export async function cerrarCargasSinTransportista(
  opts: CerrarCargasOptions,
): Promise<CerrarCargasResultado> {
  const { db, logger } = opts;
  const ahora = opts.ahora ?? new Date();
  const tope = opts.tope ?? TOPE_CIERRE_POR_CORRIDA;

  // rls-allowlist: trabajo de plataforma sin empresa activa; recorre las cargas de todas las empresas por estado y ventana.
  const candidatas = await db
    .select({ id: trips.id })
    .from(trips)
    .where(
      and(
        eq(trips.status, 'ofertas_enviadas'),
        isNotNull(trips.pickupWindowEnd),
        lt(trips.pickupWindowEnd, ahora),
      ),
    )
    .orderBy(asc(trips.pickupWindowEnd), asc(trips.id))
    .limit(tope);

  const expiradas: string[] = [];
  let ofertasExpiradas = 0;

  for (const { id } of candidatas) {
    const cerradas = await db.transaction(async (tx) => {
      // rls-allowlist: relectura con bloqueo de la carga candidata, scoped por su id.
      const [viaje] = await tx
        .select({ status: trips.status, pickupWindowEnd: trips.pickupWindowEnd })
        .from(trips)
        .where(eq(trips.id, id))
        .for('update')
        .limit(1);
      if (
        !viaje ||
        viaje.status !== 'ofertas_enviadas' ||
        !viaje.pickupWindowEnd ||
        viaje.pickupWindowEnd.getTime() >= ahora.getTime()
      ) {
        return null;
      }
      assertTransicion(viaje.status, 'expirado');

      // rls-allowlist: ofertas de la carga bloqueada arriba, scoped por viaje_id.
      const vencidas = await tx
        .update(offers)
        .set({ status: 'expirada', respondedAt: ahora })
        .where(and(eq(offers.tripId, id), eq(offers.status, 'pendiente')))
        .returning({ id: offers.id });

      // rls-allowlist: CAS de estado de la carga bloqueada arriba, scoped por su id.
      await tx
        .update(trips)
        .set({ status: 'expirado', updatedAt: ahora })
        .where(and(eq(trips.id, id), eq(trips.status, 'ofertas_enviadas')));

      await tx.insert(tripEvents).values({
        tripId: id,
        eventType: 'oferta_expirada',
        payload: { reason: 'ventana_de_retiro_vencida', ofertas_expiradas: vencidas.length },
        source: 'sistema',
      });
      return vencidas.length;
    });
    if (cerradas !== null) {
      expiradas.push(id);
      ofertasExpiradas += cerradas;
    }
  }

  if (expiradas.length > 0) {
    logger.info(
      { cargas: expiradas.length, ofertas: ofertasExpiradas },
      'cargas sin transportista cerradas al terminar su ventana de retiro',
    );
  }
  return { expiradas, ofertasExpiradas };
}
