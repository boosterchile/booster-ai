import { LIMITE_EXCESO_VELOCIDAD_KMH } from '@booster-ai/driver-scoring';
import {
  ACTIVIDAD_HUECO_MAXIMO_MINUTOS,
  MANEJO_KM_MINIMOS,
  type Manejo,
  type ManejoConductor,
} from '@booster-ai/shared-schemas';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';

/**
 * Manejo de cada camión de la empresa, y de cada conductor en los tramos con
 * viaje asignado (`.specs/aprovechar-teltonika`, entrega 3).
 *
 * Los kilómetros salen de la velocidad GPS y no del odómetro: hay camiones sin
 * CAN y otros cuyo odómetro salta entre valores.
 */

export interface ManejoFlota {
  porVehiculo: Map<string, Manejo>;
  porConductor: Map<string, ManejoConductor[]>;
}

const filaSchema = z.object({
  vehiculo_id: z.string().uuid(),
  /** Null en la fila del camión completo. */
  conductor_id: z.string().uuid().nullable(),
  nombre: z.string().nullable(),
  km: z.coerce.number(),
  aceleraciones: z.coerce.number(),
  frenados: z.coerce.number(),
  curvas: z.coerce.number(),
  excesos: z.coerce.number(),
});

export async function leerManejoFlota(opts: {
  db: Db;
  empresaId: string;
  desde: Date;
  hasta: Date;
}): Promise<ManejoFlota> {
  const desde = sql`${opts.desde.toISOString()}::timestamptz`;
  const hasta = sql`${opts.hasta.toISOString()}::timestamptz`;
  const hueco = sql`make_interval(mins => ${ACTIVIDAD_HUECO_MAXIMO_MINUTOS}::int)`;

  const { rows }: { rows: unknown[] } = await opts.db.execute(sql`
    WITH flota AS (
      SELECT id FROM vehiculos
      WHERE empresa_id = ${opts.empresaId}
        AND teltonika_imei IS NOT NULL
        AND estado_vehiculo <> 'retirado'
    ), puntos AS (
      SELECT t.vehiculo_id, t.timestamp_device AS ts, t.velocidad_kmh AS velocidad,
        lead(t.timestamp_device) OVER w AS siguiente,
        lead(t.velocidad_kmh) OVER w AS velocidad_siguiente
      FROM telemetria_puntos t
      JOIN flota ON flota.id = t.vehiculo_id
      WHERE t.timestamp_device >= ${desde} AND t.timestamp_device <= ${hasta}
      WINDOW w AS (PARTITION BY t.vehiculo_id ORDER BY t.timestamp_device, t.id)
    ), medidas AS MATERIALIZED (
      SELECT vehiculo_id, ts,
        (velocidad + velocidad_siguiente) / 2.0 * extract(epoch FROM siguiente - ts) / 3600 AS km,
        NULL::text AS tipo
      FROM puntos
      WHERE siguiente - ts <= ${hueco} AND velocidad + velocidad_siguiente > 0
      UNION ALL
      SELECT e.vehiculo_id, e.timestamp_device, 0, e.tipo::text
      FROM eventos_conduccion_verde e
      JOIN flota ON flota.id = e.vehiculo_id
      WHERE e.timestamp_device >= ${desde} AND e.timestamp_device <= ${hasta}
        -- El equipo avisa también al bajar del límite: es el mismo exceso.
        AND (e.tipo <> 'exceso_velocidad' OR e.severidad > ${LIMITE_EXCESO_VELOCIDAD_KMH})
    ), viajes AS (
      SELECT a.vehiculo_id, a.conductor_id, a.recogido_en AS inicio,
        coalesce(a.entregado_en, ${hasta}) AS fin
      FROM asignaciones a
      JOIN flota ON flota.id = a.vehiculo_id
      WHERE a.empresa_id = ${opts.empresaId}
        AND a.conductor_id IS NOT NULL
        AND a.recogido_en IS NOT NULL
        AND a.estado <> 'cancelado'
        AND a.recogido_en <= ${hasta}
        AND coalesce(a.entregado_en, ${hasta}) >= ${desde}
    ), conductores AS (
      SELECT DISTINCT vehiculo_id, conductor_id FROM viajes
    ), asignadas AS (
      SELECT vehiculo_id, NULL::uuid AS conductor_id, km, tipo FROM medidas
      UNION ALL
      -- EXISTS y no JOIN: dos cargas en la misma ruta no cuentan dos veces.
      SELECT m.vehiculo_id, c.conductor_id, m.km, m.tipo
      FROM medidas m
      JOIN conductores c ON c.vehiculo_id = m.vehiculo_id
      WHERE EXISTS (
        SELECT 1 FROM viajes v
        WHERE v.vehiculo_id = m.vehiculo_id AND v.conductor_id = c.conductor_id
          AND m.ts >= v.inicio AND m.ts < v.fin
      )
    )
    SELECT a.vehiculo_id, a.conductor_id, u.nombre_completo AS nombre,
      sum(a.km) AS km,
      count(*) FILTER (WHERE a.tipo = 'aceleracion_brusca') AS aceleraciones,
      count(*) FILTER (WHERE a.tipo = 'frenado_brusco') AS frenados,
      count(*) FILTER (WHERE a.tipo = 'curva_brusca') AS curvas,
      count(*) FILTER (WHERE a.tipo = 'exceso_velocidad') AS excesos
    FROM asignadas a
    LEFT JOIN usuarios u ON u.id = a.conductor_id
    GROUP BY a.vehiculo_id, a.conductor_id, u.nombre_completo
    ORDER BY u.nombre_completo
  `);

  const porVehiculo = new Map<string, Manejo>();
  const porConductor = new Map<string, ManejoConductor[]>();
  for (const fila of z.array(filaSchema).parse(rows)) {
    const total = fila.aceleraciones + fila.frenados + fila.curvas + fila.excesos;
    const manejo: Manejo = {
      km: Math.round(fila.km),
      aceleraciones_bruscas: fila.aceleraciones,
      frenados_bruscos: fila.frenados,
      curvas_bruscas: fila.curvas,
      excesos_velocidad: fila.excesos,
      eventos_100_km:
        fila.km >= MANEJO_KM_MINIMOS ? Math.round((total / fila.km) * 1000) / 10 : null,
    };
    if (fila.conductor_id === null) {
      porVehiculo.set(fila.vehiculo_id, manejo);
    } else {
      const lista = porConductor.get(fila.vehiculo_id) ?? [];
      lista.push({ ...manejo, conductor_id: fila.conductor_id, nombre: fila.nombre ?? '' });
      porConductor.set(fila.vehiculo_id, lista);
    }
  }
  return { porVehiculo, porConductor };
}
