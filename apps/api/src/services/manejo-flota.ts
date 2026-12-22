import { LIMITE_EXCESO_VELOCIDAD_KMH } from '@booster-ai/driver-scoring';
import {
  ACTIVIDAD_HUECO_MAXIMO_MINUTOS,
  MANEJO_KM_MINIMOS,
  MOTOR_VELOCIDAD_MOVIMIENTO_KMH,
  type Manejo,
  type ManejoConductor,
} from '@booster-ai/shared-schemas';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { conductorDeAsignacion, vehiculoDeAsignacion } from '../db/configuracion-de-asignacion.js';
import { TOKEN_TTL_ABSOLUTE_DAYS } from './get-public-tracking.js';

const MS_DIA = 86_400_000;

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
  const abiertoDesde = sql`${new Date(opts.hasta.getTime() - TOKEN_TTL_ABSOLUTE_DAYS * MS_DIA).toISOString()}::timestamptz`;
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
      WHERE siguiente - ts <= ${hueco} -- Bajo esta velocidad es deriva del GPS, no recorrido.
        AND greatest(velocidad, velocidad_siguiente) > ${MOTOR_VELOCIDAD_MOVIMIENTO_KMH}
      UNION ALL
      SELECT e.vehiculo_id, e.timestamp_device, 0, e.tipo::text
      FROM eventos_conduccion_verde e
      JOIN flota ON flota.id = e.vehiculo_id
      WHERE e.timestamp_device >= ${desde} AND e.timestamp_device <= ${hasta}
        -- El equipo avisa también al bajar del límite: es el mismo exceso.
        AND (e.tipo <> 'exceso_velocidad' OR e.severidad > ${LIMITE_EXCESO_VELOCIDAD_KMH})
    ), asignados AS (
      SELECT ${vehiculoDeAsignacion} AS vehiculo_id, ${conductorDeAsignacion} AS conductor_id,
        -- Si el conductor cambió en ruta, el actual responde desde el cambio.
        greatest(asignaciones.recogido_en, (
          SELECT max(ev.registrado_en) FROM eventos_viaje ev
          WHERE ev.viaje_id = asignaciones.viaje_id AND ev.tipo_evento = 'conductor_asignado'
        )) AS inicio,
        coalesce(asignaciones.entregado_en, ${hasta}) AS fin
      FROM asignaciones
      WHERE asignaciones.empresa_id = ${opts.empresaId}
        AND asignaciones.recogido_en <= ${hasta}
        AND asignaciones.estado <> 'cancelado'
        AND (
          asignaciones.entregado_en >= ${desde}
          OR (asignaciones.entregado_en IS NULL AND asignaciones.recogido_en >= ${abiertoDesde})
        )
    ), viajes AS (
      SELECT * FROM asignados WHERE vehiculo_id IS NOT NULL AND conductor_id IS NOT NULL
    ), asignadas AS (
      SELECT vehiculo_id, NULL::uuid AS conductor_id, km, tipo FROM medidas
      UNION ALL
      -- Dos cargas del mismo conductor cuentan una vez; con dos conductores a
      -- la vez no se sabe quién maneja, y no le cuenta a ninguno.
      SELECT m.vehiculo_id, q.conductor_id, m.km, m.tipo
      FROM medidas m
      JOIN LATERAL (
        SELECT min(v.conductor_id::text)::uuid AS conductor_id
        FROM viajes v
        WHERE v.vehiculo_id = m.vehiculo_id AND m.ts >= v.inicio AND m.ts < v.fin
        HAVING count(DISTINCT v.conductor_id) = 1
      ) q ON true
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
    const km = Math.round(fila.km);
    if (km === 0) {
      continue;
    }
    const total = fila.aceleraciones + fila.frenados + fila.curvas + fila.excesos;
    const manejo: Manejo = {
      km,
      aceleraciones_bruscas: fila.aceleraciones,
      frenados_bruscos: fila.frenados,
      curvas_bruscas: fila.curvas,
      excesos_velocidad: fila.excesos,
      eventos_100_km: km >= MANEJO_KM_MINIMOS ? Math.round((total / km) * 1000) / 10 : null,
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
