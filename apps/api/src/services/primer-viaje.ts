import {
  type HechosPrimerViaje,
  type PrimerViajeRespuesta,
  armarPrimerViaje,
  tipoPrimerViaje,
} from '@booster-ai/shared-schemas';
import { and, eq, isNotNull, isNull, ne, notInArray } from 'drizzle-orm';
import { asignacionDelViaje } from '../db/asignacion-del-viaje.js';
import type { Db } from '../db/client.js';
import { assignments, conductores, tripMetrics, trips, vehicles } from '../db/schema.js';

/**
 * «Tu primer viaje» (`.specs/frente4-alta-primer-viaje` §5): qué tiene ya la
 * empresa activa para su primer viaje con certificado. Solo lee, y cada
 * consulta va filtrada por la empresa (nunca viene del cliente).
 *
 * Qué cuenta como hecho:
 *   - camión: un vehículo de la empresa que no esté retirado.
 *   - conductor: una ficha de conductor sin dar de baja; la ficha nace con la
 *     invitación, así que cuenta también quien todavía no activa su cuenta.
 *   - viaje: una asignación de la empresa no cancelada, del mercado o propia
 *     (el viaje propio nace con su asignación).
 *   - carga: un viaje publicado por la empresa (ni borrador ni cancelado).
 *   - tomada: una carga de la empresa con su asignación vigente no cancelada.
 *   - certificado: un viaje con certificado emitido del que la empresa sea
 *     titular (el generador) o, si es transportista, la transportista que lo
 *     entregó (el viaje propio sin generador cae acá).
 */
export interface LecturasPrimerViaje extends Omit<HechosPrimerViaje, 'certificado'> {
  /** Certificado de un viaje cuya carga publicó la empresa. */
  certificadoTitular: boolean;
  /** Certificado de un viaje que la empresa entregó como transportista. */
  certificadoTransportista: boolean;
}

export async function leerPrimerViaje(opts: {
  db: Db;
  empresaId: string;
}): Promise<LecturasPrimerViaje> {
  const { db, empresaId } = opts;
  const hay = async (consulta: Promise<unknown[]>): Promise<boolean> => (await consulta).length > 0;

  const [camion, conductor, viaje, carga, tomada, certificadoTitular, certificadoTransportista] =
    await Promise.all([
      hay(
        db
          .select({ id: vehicles.id })
          .from(vehicles)
          .where(and(eq(vehicles.empresaId, empresaId), ne(vehicles.vehicleStatus, 'retirado')))
          .limit(1),
      ),
      hay(
        db
          .select({ id: conductores.id })
          .from(conductores)
          .where(and(eq(conductores.empresaId, empresaId), isNull(conductores.deletedAt)))
          .limit(1),
      ),
      hay(
        db
          .select({ id: assignments.id })
          .from(assignments)
          .where(and(eq(assignments.empresaId, empresaId), ne(assignments.status, 'cancelado')))
          .limit(1),
      ),
      hay(
        db
          .select({ id: trips.id })
          .from(trips)
          .where(
            and(
              eq(trips.generadorCargaEmpresaId, empresaId),
              notInArray(trips.status, ['borrador', 'cancelado']),
            ),
          )
          .limit(1),
      ),
      hay(
        db
          .select({ id: trips.id })
          .from(trips)
          .innerJoin(assignments, asignacionDelViaje())
          .where(
            and(eq(trips.generadorCargaEmpresaId, empresaId), ne(assignments.status, 'cancelado')),
          )
          .limit(1),
      ),
      hay(
        db
          .select({ id: trips.id })
          .from(trips)
          .innerJoin(tripMetrics, eq(tripMetrics.tripId, trips.id))
          .where(
            and(
              eq(trips.generadorCargaEmpresaId, empresaId),
              isNotNull(tripMetrics.certificateIssuedAt),
            ),
          )
          .limit(1),
      ),
      hay(
        db
          .select({ id: trips.id })
          .from(trips)
          .innerJoin(assignments, asignacionDelViaje())
          .innerJoin(tripMetrics, eq(tripMetrics.tripId, trips.id))
          .where(
            and(
              eq(assignments.empresaId, empresaId),
              eq(assignments.status, 'entregado'),
              isNotNull(tripMetrics.certificateIssuedAt),
            ),
          )
          .limit(1),
      ),
    ]);

  return {
    camion,
    conductor,
    viaje,
    carga,
    tomada,
    certificadoTitular,
    certificadoTransportista,
  };
}

/**
 * Los pasos de la empresa según sus roles. `null` si la empresa no opera ni
 * como transportista ni como generador.
 */
export async function primerViajeDeEmpresa(opts: {
  db: Db;
  empresa: { id: string; isTransportista: boolean; isGeneradorCarga: boolean };
}): Promise<PrimerViajeRespuesta | null> {
  const { empresa } = opts;
  if (!empresa.isTransportista && !empresa.isGeneradorCarga) {
    return null;
  }
  const { certificadoTitular, certificadoTransportista, ...resto } = await leerPrimerViaje({
    db: opts.db,
    empresaId: empresa.id,
  });
  const tipo = tipoPrimerViaje(
    { transportista: empresa.isTransportista, generador: empresa.isGeneradorCarga },
    { camion: resto.camion, conductor: resto.conductor },
  );
  if (!tipo) {
    return null;
  }
  // El generador se certifica por la carga que publicó; la transportista,
  // también por el viaje que entregó.
  const certificado =
    tipo === 'transportista' ? certificadoTitular || certificadoTransportista : certificadoTitular;
  return armarPrimerViaje(tipo, { ...resto, certificado });
}
