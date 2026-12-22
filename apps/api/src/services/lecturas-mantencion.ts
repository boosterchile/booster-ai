import { ACTIVIDAD_HUECO_MAXIMO_MINUTOS, AVL_ID_CAN } from '@booster-ai/shared-schemas';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { columnasMotor, ioNumerico, motorAndando } from '../db/motor-sql.js';
import { mantencionesVehiculo } from '../db/schema.js';

/**
 * Kilómetros y horas de motor con que vencen las mantenciones
 * (`.specs/aprovechar-teltonika`, entrega 4).
 *
 * Contar meses de telemetría en cada visita sería lento. El trabajo horario
 * suma en la mantención lo anterior a `ATRASO_CONTEO_MS`, y el panel agrega en
 * vivo lo que sigue. El atraso le da tiempo al equipo para subir los puntos que
 * guardó sin señal: los que lleguen aún más tarde no suman.
 */

const MS_HORA = 3_600_000;
const MS_DIA = 24 * MS_HORA;
export const ATRASO_CONTEO_MS = MS_DIA;

/** Ventana de la lectura del odómetro, hacia atrás desde el último reporte del camión. */
const DIAS_ODOMETRO = 7;
/**
 * Un camión no recorre esto en una semana: si el odómetro CAN varía más, está
 * alternando entre valores y no sirve para vencer una mantención.
 */
export const ODOMETRO_VARIACION_MAXIMA_KM = 10_000;

type FilaMantencion = Pick<
  typeof mantencionesVehiculo.$inferSelect,
  | 'id'
  | 'vehiculoId'
  | 'kilometrajeObjetivo'
  | 'horasMotorObjetivo'
  | 'segundosMotor'
  | 'motorContadoHasta'
  | 'createdAt'
  | 'realizadaEn'
>;

export interface LecturaMantencion {
  odometroKm: number | null;
  horasMotor: number | null;
}

interface Tramo {
  id: string;
  vehiculoId: string;
  desde: Date;
  hasta: Date;
}

const filaSegundosSchema = z.object({ id: z.string().uuid(), segundos: z.coerce.number() });
const filaOdometroSchema = z.object({ vehiculo_id: z.string().uuid(), km: z.coerce.number() });

/**
 * Segundos con el motor andando en cada tramo `[desde, hasta)`. Cada intervalo
 * entre puntos pertenece al tramo donde empieza, así dos tramos seguidos suman
 * lo mismo que uno. Sin equipo Teltonika el tramo no viene.
 *
 * Va por tramo (LATERAL) para que Postgres entre por el índice de vehículo y
 * hora: con un JOIN corriente recorre la tabla entera.
 */
async function contarSegundosMotor(db: Db, tramos: readonly Tramo[]): Promise<Map<string, number>> {
  if (tramos.length === 0) {
    return new Map();
  }
  const hueco = sql`make_interval(mins => ${ACTIVIDAD_HUECO_MAXIMO_MINUTOS}::int)`;
  const valores = sql.join(
    tramos.map(
      (t) =>
        sql`(${t.id}::uuid, ${t.vehiculoId}::uuid, ${t.desde.toISOString()}::timestamptz, ${t.hasta.toISOString()}::timestamptz)`,
    ),
    sql`, `,
  );
  // rls-allowlist: los vehículos vienen de mantenciones ya filtradas por empresa o del trabajo programado.
  const { rows }: { rows: unknown[] } = await db.execute(sql`
    SELECT tr.id, coalesce(s.segundos, 0) AS segundos
    FROM (VALUES ${valores}) AS tr (id, vehiculo_id, desde, hasta)
    JOIN vehiculos v ON v.id = tr.vehiculo_id AND v.teltonika_imei IS NOT NULL
    CROSS JOIN LATERAL (
      SELECT sum(extract(epoch FROM siguiente - ts)) AS segundos
      FROM (
        SELECT t.timestamp_device AS ts, t.velocidad_kmh AS velocidad,
          ${columnasMotor},
          lead(t.timestamp_device) OVER (ORDER BY t.timestamp_device, t.id) AS siguiente
        FROM telemetria_puntos t
        WHERE t.vehiculo_id = tr.vehiculo_id
          AND t.timestamp_device >= tr.desde AND t.timestamp_device <= tr.hasta + ${hueco}
      ) puntos
      WHERE ts < tr.hasta AND siguiente - ts <= ${hueco} AND ${motorAndando}
    ) s
  `);
  return new Map(
    z
      .array(filaSegundosSchema)
      .parse(rows)
      .map((f) => [f.id, f.segundos]),
  );
}

/** Último odómetro CAN de cada camión en km. Sin lectura confiable, no viene. */
async function leerOdometros(
  db: Db,
  vehiculoIds: readonly string[],
  ahora: Date,
): Promise<Map<string, number>> {
  if (vehiculoIds.length === 0) {
    return new Map();
  }
  const hasta = sql`${ahora.toISOString()}::timestamptz`;
  // rls-allowlist: los vehículos vienen de mantenciones ya filtradas por empresa.
  const { rows }: { rows: unknown[] } = await db.execute(sql`
    SELECT v.id AS vehiculo_id, o.km
    FROM (VALUES ${sql.join(
      vehiculoIds.map((id) => sql`(${id}::uuid)`),
      sql`, `,
    )}) AS v (id)
    CROSS JOIN LATERAL (
      SELECT max(u.timestamp_device) AS ts FROM telemetria_puntos u
      WHERE u.vehiculo_id = v.id AND u.timestamp_device <= ${hasta}
    ) ultimo
    CROSS JOIN LATERAL (
      SELECT (array_agg(metros ORDER BY ts DESC))[1] / 1000 AS km
      FROM (
        SELECT t.timestamp_device AS ts, ${ioNumerico(AVL_ID_CAN.CAN_TOTAL_MILEAGE)} AS metros
        FROM telemetria_puntos t
        WHERE t.vehiculo_id = v.id
          AND t.timestamp_device >= ultimo.ts - make_interval(days => ${DIAS_ODOMETRO}::int)
          AND t.timestamp_device <= ${hasta}
      ) lecturas
      WHERE metros > 0
      HAVING max(metros) - min(metros) <= ${ODOMETRO_VARIACION_MAXIMA_KM * 1000}
    ) o
  `);
  return new Map(
    z
      .array(filaOdometroSchema)
      .parse(rows)
      .map((f) => [f.vehiculo_id, Math.floor(f.km)]),
  );
}

const contadoHasta = (m: FilaMantencion): Date => m.motorContadoHasta ?? m.createdAt;

/** Kilómetros y horas de las mantenciones abiertas que vencen por ellos. */
export async function leerLecturasMantencion(opts: {
  db: Db;
  mantenciones: readonly FilaMantencion[];
  ahora: Date;
}): Promise<Map<string, LecturaMantencion>> {
  const abiertas = opts.mantenciones.filter((m) => m.realizadaEn == null);
  const porKm = abiertas.filter((m) => m.kilometrajeObjetivo != null);
  const porHoras = abiertas.filter((m) => m.horasMotorObjetivo != null);
  const [odometros, segundos] = await Promise.all([
    leerOdometros(opts.db, [...new Set(porKm.map((m) => m.vehiculoId))], opts.ahora),
    contarSegundosMotor(
      opts.db,
      porHoras.map((m) => ({
        id: m.id,
        vehiculoId: m.vehiculoId,
        desde: contadoHasta(m),
        hasta: opts.ahora,
      })),
    ),
  ]);
  return new Map(
    abiertas.map((m) => {
      // Sin equipo no hay tiempo nuevo, pero lo ya contado no se pierde.
      const enVivo = segundos.get(m.id) ?? (m.segundosMotor > 0 ? 0 : undefined);
      return [
        m.id,
        {
          odometroKm: odometros.get(m.vehiculoId) ?? null,
          horasMotor: enVivo === undefined ? null : (m.segundosMotor + enVivo) / 3600,
        },
      ];
    }),
  );
}

/**
 * Suma en cada mantención abierta con horas de motor lo ocurrido hasta hace
 * `ATRASO_CONTEO_MS`. Repetirla no cuenta dos veces: solo escribe si nadie
 * avanzó `motor_contado_hasta` entretanto.
 */
export async function acumularHorasMotor(opts: { db: Db; ahora: Date }): Promise<number> {
  const hasta = new Date(opts.ahora.getTime() - ATRASO_CONTEO_MS);
  // rls-allowlist: trabajo programado de Booster, cruza empresas a propósito.
  const abiertas = await opts.db
    .select()
    .from(mantencionesVehiculo)
    .where(
      and(
        isNotNull(mantencionesVehiculo.horasMotorObjetivo),
        isNull(mantencionesVehiculo.realizadaEn),
        isNull(mantencionesVehiculo.canceladaEn),
      ),
    );
  let contadas = 0;
  for (const m of abiertas) {
    const desde = contadoHasta(m);
    if (desde >= hasta) {
      continue;
    }
    const segundos = (
      await contarSegundosMotor(opts.db, [{ id: m.id, vehiculoId: m.vehiculoId, desde, hasta }])
    ).get(m.id);
    if (segundos === undefined) {
      continue;
    }
    const escritas = await opts.db
      .update(mantencionesVehiculo)
      .set({ segundosMotor: m.segundosMotor + Math.round(segundos), motorContadoHasta: hasta })
      .where(
        and(
          eq(mantencionesVehiculo.id, m.id),
          eq(mantencionesVehiculo.empresaId, m.empresaId),
          m.motorContadoHasta === null
            ? isNull(mantencionesVehiculo.motorContadoHasta)
            : eq(mantencionesVehiculo.motorContadoHasta, m.motorContadoHasta),
        ),
      )
      .returning({ id: mantencionesVehiculo.id });
    contadas += escritas.length;
  }
  return contadas;
}
