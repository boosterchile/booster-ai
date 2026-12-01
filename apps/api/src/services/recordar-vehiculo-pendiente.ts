import type { Logger } from '@booster-ai/logger';
import { and, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import { asignacionDelViaje } from '../db/asignacion-del-viaje.js';
import type { Db } from '../db/client.js';
import { conductorDeAsignacion, vehiculoDeAsignacion } from '../db/configuracion-de-asignacion.js';
import { assignments, trips } from '../db/schema.js';
import { type EventoCambioCarga, notifyCambioCarga } from './notify-cambio-carga.js';

/**
 * Recordatorios cuando una asignación aceptada sigue sin vehículo
 * (matching-desde-la-carga §3.9 / §11-3).
 *
 * Etapas (claim con `FOR UPDATE SKIP LOCKED` + marca de idempotencia;
 * si el aviso falla o `enviados===0` se limpia la marca para reintentar,
 * salvo que la etapa haya agotado su tope — ver `debeReintentarEtapa`):
 *   - 24 h antes del inicio de la ventana → oficina transportista
 *   - 2 h antes → oficina transportista
 *   - ventana ya iniciada → aviso al generador
 *
 * Canales: los mismos que los recordatorios de cambio de carga
 * (`notifyCambioCarga` / Web Push a membresías que aceptan ofertas).
 *
 * Es cross-empresa por diseño (job de plataforma).
 */

const TOPE_POR_CORRIDA = 200;

/**
 * Tope de antigüedad para la etapa `ventana_iniciada`: no se reclama ni se
 * reintenta si `pickup_window_start` lleva más de estos días vencida.
 * Las etapas 24 h / 2 h ya tienen techo natural (cierran al cruzar al
 * siguiente tramo). Sin este tope, un push sin destinatarios reintentaría
 * cada 15 min sin fin.
 */
export const TOPE_ANTIGUEDAD_VENTANA_INICIADA_DIAS = 7;

export type EtapaVehiculoPendiente = '24h' | '2h' | 'ventana_iniciada';

export interface ResultadoRecordatoriosVehiculo {
  recordadosOficina: number;
  avisadosGenerador: number;
  fallidos: number;
}

type Tomada = {
  id: string;
  tripId: string;
  empresaId: string;
  driverUserId: string | null;
  pickupWindowStart: Date | null;
};

/** ¿Liberar la marca tras fallo / `enviados===0` para que la próxima corrida reintente? */
export function debeReintentarEtapa(
  etapa: EtapaVehiculoPendiente,
  pickupWindowStart: Date | null,
  now: Date,
): boolean {
  if (etapa !== 'ventana_iniciada') {
    return true;
  }
  if (pickupWindowStart == null) {
    return false;
  }
  const topeMs = TOPE_ANTIGUEDAD_VENTANA_INICIADA_DIAS * 86_400_000;
  return now.getTime() - pickupWindowStart.getTime() < topeMs;
}

const EVENTO_POR_ETAPA: Record<EtapaVehiculoPendiente, EventoCambioCarga> = {
  '24h': 'vehiculo_pendiente_24h',
  '2h': 'vehiculo_pendiente_2h',
  ventana_iniciada: 'vehiculo_pendiente_vencido',
};

async function tomarEtapa(db: Db, etapa: EtapaVehiculoPendiente, now: Date): Promise<Tomada[]> {
  return db.transaction(async (tx) => {
    const sinVehiculo = sql`${vehiculoDeAsignacion} IS NULL`;
    const base = and(
      eq(assignments.status, 'asignado'),
      sinVehiculo,
      sql`${trips.pickupWindowStart} IS NOT NULL`,
    );

    const porEtapa =
      etapa === '24h'
        ? and(
            isNull(assignments.vehicleReminder24hAt),
            // [start−24h, start−2h)
            lte(sql`${trips.pickupWindowStart} - interval '24 hours'`, now),
            gt(sql`${trips.pickupWindowStart} - interval '2 hours'`, now),
          )
        : etapa === '2h'
          ? and(
              isNull(assignments.vehicleReminder2hAt),
              // [start−2h, start)
              lte(sql`${trips.pickupWindowStart} - interval '2 hours'`, now),
              gt(trips.pickupWindowStart, now),
            )
          : and(
              isNull(assignments.vehicleMissingGeneratorNotifiedAt),
              // start ≤ now y aún dentro del tope de antigüedad
              lte(trips.pickupWindowStart, now),
              gt(
                trips.pickupWindowStart,
                new Date(now.getTime() - TOPE_ANTIGUEDAD_VENTANA_INICIADA_DIAS * 86_400_000),
              ),
            );

    // rls-allowlist: job de plataforma cross-empresa (§3.9); solo lee
    // asignaciones sin vehículo con etapa pendiente.
    const filas = await tx
      .select({ id: assignments.id, pickupWindowStart: trips.pickupWindowStart })
      .from(assignments)
      .innerJoin(trips, asignacionDelViaje())
      .where(and(base, porEtapa))
      .orderBy(trips.pickupWindowStart)
      .limit(TOPE_POR_CORRIDA)
      .for('update', { skipLocked: true });

    if (filas.length === 0) {
      return [];
    }

    const ids = filas.map((f) => f.id);
    const ventanaPorId = new Map(filas.map((f) => [f.id, f.pickupWindowStart]));
    const marca =
      etapa === '24h'
        ? { vehicleReminder24hAt: now }
        : etapa === '2h'
          ? { vehicleReminder2hAt: now }
          : { vehicleMissingGeneratorNotifiedAt: now };

    // rls-allowlist: job de plataforma cross-empresa (§3.9); marca las filas
    // bloqueadas arriba (claim). Si el aviso no es útil se libera abajo.
    const marcadas = await tx
      .update(assignments)
      .set(marca)
      .where(and(inArray(assignments.id, ids), eq(assignments.status, 'asignado'), sinVehiculo))
      .returning({
        id: assignments.id,
        tripId: assignments.tripId,
        empresaId: assignments.empresaId,
        driverUserId: conductorDeAsignacion,
      });
    return marcadas.map((m) => ({
      ...m,
      pickupWindowStart: ventanaPorId.get(m.id) ?? null,
    }));
  });
}

/** Limpia la marca de claim para que la próxima corrida pueda reintentar. */
async function liberarEtapa(db: Db, etapa: EtapaVehiculoPendiente, id: string): Promise<void> {
  const limpia =
    etapa === '24h'
      ? { vehicleReminder24hAt: null }
      : etapa === '2h'
        ? { vehicleReminder2hAt: null }
        : { vehicleMissingGeneratorNotifiedAt: null };
  // rls-allowlist: job de plataforma cross-empresa (§3.9); libera claim fallido.
  await db.update(assignments).set(limpia).where(eq(assignments.id, id));
}

export async function recordarVehiculoPendiente(deps: {
  db: Db;
  logger: Logger;
  /** Inyectable para tests; por defecto el instante actual. */
  now?: Date;
  /** Inyectable para tests; por defecto el push de `notify-cambio-carga`. */
  avisar?: typeof notifyCambioCarga;
}): Promise<ResultadoRecordatoriosVehiculo> {
  const { db, logger } = deps;
  const now = deps.now ?? new Date();
  const avisar = deps.avisar ?? notifyCambioCarga;

  const etapas: EtapaVehiculoPendiente[] = ['24h', '2h', 'ventana_iniciada'];
  let recordadosOficina = 0;
  let avisadosGenerador = 0;
  let fallidos = 0;

  for (const etapa of etapas) {
    const tomadas = await tomarEtapa(db, etapa, now);
    const evento = EVENTO_POR_ETAPA[etapa];
    for (const t of tomadas) {
      try {
        const resultado = await avisar(
          { db, logger },
          {
            tripId: t.tripId,
            asignacion: {
              id: t.id,
              empresaId: t.empresaId,
              driverUserId: t.driverUserId,
            },
            evento,
          },
        );
        if (resultado.enviados === 0) {
          fallidos += 1;
          if (debeReintentarEtapa(etapa, t.pickupWindowStart, now)) {
            await liberarEtapa(db, etapa, t.id);
            logger.warn(
              {
                assignmentId: t.id,
                tripId: t.tripId,
                etapa,
                destinatarios: resultado.destinatarios,
                enviados: resultado.enviados,
              },
              'recordatorio de vehículo pendiente sin destinatarios alcanzados',
            );
          } else {
            logger.warn(
              {
                assignmentId: t.id,
                tripId: t.tripId,
                etapa,
                pickupWindowStart: t.pickupWindowStart,
                topeDias: TOPE_ANTIGUEDAD_VENTANA_INICIADA_DIAS,
              },
              'recordatorio de vehículo pendiente agotado por antigüedad; no se reintenta',
            );
          }
          continue;
        }
        if (etapa === 'ventana_iniciada') {
          avisadosGenerador += 1;
        } else {
          recordadosOficina += 1;
        }
      } catch (err) {
        fallidos += 1;
        if (debeReintentarEtapa(etapa, t.pickupWindowStart, now)) {
          try {
            await liberarEtapa(db, etapa, t.id);
          } catch (liberarErr) {
            logger.error(
              { err: liberarErr, assignmentId: t.id, tripId: t.tripId, etapa },
              'no se pudo liberar la marca de recordatorio de vehículo pendiente',
            );
          }
        }
        logger.warn(
          { err, assignmentId: t.id, tripId: t.tripId, etapa },
          'recordatorio de vehículo pendiente falló',
        );
      }
    }
  }

  logger.info(
    { recordadosOficina, avisadosGenerador, fallidos },
    'recordatorios de vehículo pendiente',
  );
  return { recordadosOficina, avisadosGenerador, fallidos };
}
