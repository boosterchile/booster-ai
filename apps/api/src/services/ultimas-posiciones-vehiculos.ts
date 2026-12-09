import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { posicionesMovilConductor, telemetryPoints } from '../db/schema.js';

/**
 * Última posición conocida de un conjunto de vehículos, cada uno desde la
 * fuente que le corresponde. Lo usan la flota de una empresa
 * (`GET /vehiculos/flota`) y la flota de todas las empresas en el panel de
 * plataforma (`.specs/flota-plataforma`).
 */
export interface VehiculoConEquipo {
  readonly id: string;
  readonly teltonika_imei: string | null;
  readonly teltonika_imei_espejo: string | null;
}

export interface UltimoPunto {
  timestamp_device: Date;
  latitude: string | null;
  longitude: string | null;
  speed_kmh: number | null;
  angle_deg: number | null;
}

/**
 * Lo que devuelve cada búsqueda: una fila por clave (id de vehículo o IMEI)
 * que tenga al menos una posición. La base entrega `numeric` como texto.
 */
const filaUltimoPuntoSchema = z.object({
  clave: z.string(),
  timestamp_device: z.coerce.date(),
  latitude: z.string().nullable(),
  longitude: z.string().nullable(),
  speed_kmh: z.union([z.number(), z.string()]).nullable(),
  angle_deg: z.number().nullable(),
});

function leerFilas(resultado: { rows: unknown[] }): Map<string, UltimoPunto> {
  const porClave = new Map<string, UltimoPunto>();
  for (const fila of z.array(filaUltimoPuntoSchema).parse(resultado.rows)) {
    porClave.set(fila.clave, {
      timestamp_device: fila.timestamp_device,
      latitude: fila.latitude,
      longitude: fila.longitude,
      speed_kmh: fila.speed_kmh == null ? null : Number(fila.speed_kmh),
      angle_deg: fila.angle_deg,
    });
  }
  return porClave;
}

/** Las claves como filas de una tabla `v(clave)`, cada una un parámetro. */
function tablaDeClaves(claves: readonly string[], tipo: 'uuid' | 'text'): SQL {
  const lista = sql.join(
    claves.map((clave) => sql`${clave}`),
    sql`, `,
  );
  return sql`unnest(ARRAY[${lista}]::${sql.raw(tipo)}[]) AS v(clave)`;
}

/**
 * Última posición VÁLIDA de `telemetria_puntos` por cada clave, buscando por
 * `columna` (id de vehículo o IMEI).
 *
 * Una búsqueda por clave con LATERAL y LIMIT 1: cada una baja por el índice
 * parcial (`idx_telemetria_vehiculo_gps_valido` o `idx_telemetria_imei_gps_valido`)
 * y lee una fila. Un `DISTINCT ON` sobre todos los puntos recorría la tabla
 * entera y la ordenaba en disco (5 s en prod para 9 camiones; así, 6 ms).
 *
 * El filtro descarta null y "null island" (0,0). El 0 va literal: el índice
 * parcial predica `<> 0` y un parámetro no implica ese predicado.
 */
async function ultimosPuntosDeTelemetria(
  db: Db,
  columna: typeof telemetryPoints.vehicleId | typeof telemetryPoints.imei,
  claves: readonly string[],
  tipo: 'uuid' | 'text',
): Promise<Map<string, UltimoPunto>> {
  if (claves.length === 0) {
    return new Map();
  }
  const t = telemetryPoints;
  // rls-allowlist: los ids e IMEI vienen de vehículos que la ruta llamadora ya acotó a su empresa.
  const resultado: { rows: unknown[] } = await db.execute(sql`
    SELECT v.clave AS clave, p.*
    FROM ${tablaDeClaves(claves, tipo)}
    CROSS JOIN LATERAL (
      SELECT
        ${t.timestampDevice} AS timestamp_device,
        ${t.latitude} AS latitude,
        ${t.longitude} AS longitude,
        ${t.speedKmh} AS speed_kmh,
        ${t.angleDeg} AS angle_deg
      FROM ${t}
      WHERE ${columna} = v.clave
        AND ${t.latitude} IS NOT NULL
        AND ${t.longitude} IS NOT NULL
        AND ${t.latitude} <> 0
        AND ${t.longitude} <> 0
      ORDER BY ${t.timestampDevice} DESC
      LIMIT 1
    ) p
  `);
  return leerFilas(resultado);
}

/** Última posición del GPS del teléfono por vehículo (D2), para los que no tienen equipo. */
async function ultimosPuntosDelTelefono(
  db: Db,
  vehiculoIds: readonly string[],
): Promise<Map<string, UltimoPunto>> {
  if (vehiculoIds.length === 0) {
    return new Map();
  }
  const m = posicionesMovilConductor;
  // rls-allowlist: los ids vienen de vehículos que la ruta llamadora ya acotó a su empresa.
  const resultado: { rows: unknown[] } = await db.execute(sql`
    SELECT v.clave AS clave, p.*
    FROM ${tablaDeClaves(vehiculoIds, 'uuid')}
    CROSS JOIN LATERAL (
      SELECT
        ${m.timestampDevice} AS timestamp_device,
        ${m.latitude} AS latitude,
        ${m.longitude} AS longitude,
        ${m.speedKmh} AS speed_kmh,
        ${m.headingDeg} AS angle_deg
      FROM ${m}
      WHERE ${m.vehicleId} = v.clave
      ORDER BY ${m.timestampDevice} DESC
      LIMIT 1
    ) p
  `);
  return leerFilas(resultado);
}

/** Devuelve la última posición por id de vehículo. Sin posición, el id no está. */
export async function ultimasPosicionesDeVehiculos(
  db: Db,
  vehicleRows: readonly VehiculoConEquipo[],
): Promise<Map<string, UltimoPunto>> {
  // D1/D2 — tres grupos, cada uno con su fuente:
  //   - equipo propio → telemetría por id de vehículo.
  //   - solo espejo → telemetría por IMEI: su dato es del stream de otro
  //     vehículo físico (demo o redundancia).
  //   - sin equipo → GPS del teléfono del conductor.
  const conEquipo = vehicleRows.filter((v) => v.teltonika_imei != null);
  const conEspejo = vehicleRows.filter(
    (v) => v.teltonika_imei == null && v.teltonika_imei_espejo != null,
  );
  const sinEquipo = vehicleRows.filter(
    (v) => v.teltonika_imei == null && v.teltonika_imei_espejo == null,
  );
  const imeisEspejo = [
    ...new Set(conEspejo.map((v) => v.teltonika_imei_espejo).filter((x): x is string => x != null)),
  ];

  const porVehiculo = await ultimosPuntosDeTelemetria(
    db,
    telemetryPoints.vehicleId,
    conEquipo.map((v) => v.id),
    'uuid',
  );
  const porImei = await ultimosPuntosDeTelemetria(db, telemetryPoints.imei, imeisEspejo, 'text');
  const porTelefono = await ultimosPuntosDelTelefono(
    db,
    sinEquipo.map((v) => v.id),
  );

  const posiciones = new Map<string, UltimoPunto>();
  for (const v of vehicleRows) {
    const punto = v.teltonika_imei
      ? porVehiculo.get(v.id)
      : v.teltonika_imei_espejo
        ? porImei.get(v.teltonika_imei_espejo)
        : porTelefono.get(v.id);
    if (punto) {
      posiciones.set(v.id, punto);
    }
  }
  return posiciones;
}
