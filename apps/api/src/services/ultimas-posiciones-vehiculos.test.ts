import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../db/client.js';
import { ultimasPosicionesDeVehiculos } from './ultimas-posiciones-vehiculos.js';

const dialecto = new PgDialect();

const V_PROPIO = '11111111-1111-4111-8111-111111111111';
const V_PROPIO_SIN_PUNTOS = '22222222-2222-4222-8222-222222222222';
const V_ESPEJO = '33333333-3333-4333-8333-333333333333';
const V_SIN_EQUIPO = '44444444-4444-4444-8444-444444444444';

interface Consulta {
  texto: string;
  parametros: unknown[];
}

/**
 * Base de datos de mentira: registra el SQL que recibe `execute` y responde
 * según la tabla y la columna por la que busca. `selectDistinctOn` existe
 * para poder afirmar que ya no se usa.
 */
function dbDeMentira(filas: { propio?: unknown[]; espejo?: unknown[]; movil?: unknown[] }) {
  const consultas: Consulta[] = [];
  const execute = vi.fn(async (consulta: SQL) => {
    const { sql: texto, params } = dialecto.sqlToQuery(consulta);
    consultas.push({ texto, parametros: params });
    if (texto.includes('posiciones_movil_conductor')) {
      return { rows: filas.movil ?? [] };
    }
    if (texto.includes('"imei" = v.')) {
      return { rows: filas.espejo ?? [] };
    }
    return { rows: filas.propio ?? [] };
  });
  const selectDistinctOn = vi.fn();
  return {
    db: { execute, selectDistinctOn } as unknown as Db,
    consultas,
    execute,
    selectDistinctOn,
  };
}

const cuando = new Date('2026-12-09T18:15:00.000Z');

describe('ultimasPosicionesDeVehiculos', () => {
  it('sin vehículos no consulta nada', async () => {
    const { db, execute } = dbDeMentira({});
    const posiciones = await ultimasPosicionesDeVehiculos(db, []);
    expect(posiciones.size).toBe(0);
    expect(execute).not.toHaveBeenCalled();
  });

  it('busca una fila por vehículo con LATERAL y LIMIT 1, sin DISTINCT ON', async () => {
    const { db, consultas, selectDistinctOn } = dbDeMentira({});
    await ultimasPosicionesDeVehiculos(db, [
      { id: V_PROPIO, teltonika_imei: '350000000000001', teltonika_imei_espejo: null },
      { id: V_ESPEJO, teltonika_imei: null, teltonika_imei_espejo: '350000000000002' },
      { id: V_SIN_EQUIPO, teltonika_imei: null, teltonika_imei_espejo: null },
    ]);

    expect(selectDistinctOn).not.toHaveBeenCalled();
    // Una consulta por fuente, no una por vehículo.
    expect(consultas).toHaveLength(3);
    for (const { texto } of consultas) {
      expect(texto).toMatch(/cross join lateral/i);
      expect(texto).toMatch(/order by .*"timestamp_device" desc\s+limit 1/is);
      expect(texto).not.toMatch(/distinct on/i);
    }
  });

  it('el filtro de coordenada válida va literal, como el predicado del índice parcial', async () => {
    const { db, consultas } = dbDeMentira({});
    await ultimasPosicionesDeVehiculos(db, [
      { id: V_PROPIO, teltonika_imei: '350000000000001', teltonika_imei_espejo: null },
    ]);
    const [propio] = consultas;
    expect(propio?.texto).toContain('"latitud" IS NOT NULL');
    expect(propio?.texto).toContain('"longitud" IS NOT NULL');
    expect(propio?.texto).toMatch(/"latitud" <> 0/);
    expect(propio?.texto).toMatch(/"longitud" <> 0/);
    // Solo el id del vehículo viaja como parámetro: el 0 no.
    expect(propio?.parametros).toEqual([V_PROPIO]);
  });

  it('solo consulta las fuentes que tienen vehículos', async () => {
    const { db, consultas } = dbDeMentira({});
    await ultimasPosicionesDeVehiculos(db, [
      { id: V_SIN_EQUIPO, teltonika_imei: null, teltonika_imei_espejo: null },
    ]);
    expect(consultas).toHaveLength(1);
    expect(consultas[0]?.texto).toContain('posiciones_movil_conductor');
  });

  it('arma la posición de cada vehículo desde la fuente que le corresponde', async () => {
    const { db, consultas } = dbDeMentira({
      propio: [
        {
          clave: V_PROPIO,
          timestamp_device: cuando,
          latitude: '-33.4500000',
          longitude: '-70.6600000',
          speed_kmh: 62,
          angle_deg: 180,
        },
      ],
      espejo: [
        {
          clave: '350000000000002',
          timestamp_device: cuando,
          latitude: '-36.8200000',
          longitude: '-73.0500000',
          speed_kmh: 0,
          angle_deg: null,
        },
      ],
      movil: [
        {
          clave: V_SIN_EQUIPO,
          timestamp_device: '2026-12-09T18:10:00.000Z',
          latitude: '-34.1700000',
          longitude: '-70.7400000',
          speed_kmh: '41.50',
          angle_deg: 90,
        },
      ],
    });

    const posiciones = await ultimasPosicionesDeVehiculos(db, [
      { id: V_PROPIO, teltonika_imei: '350000000000001', teltonika_imei_espejo: null },
      { id: V_PROPIO_SIN_PUNTOS, teltonika_imei: '350000000000009', teltonika_imei_espejo: null },
      { id: V_ESPEJO, teltonika_imei: null, teltonika_imei_espejo: '350000000000002' },
      { id: V_SIN_EQUIPO, teltonika_imei: null, teltonika_imei_espejo: null },
    ]);

    expect(posiciones.get(V_PROPIO)).toEqual({
      timestamp_device: cuando,
      latitude: '-33.4500000',
      longitude: '-70.6600000',
      speed_kmh: 62,
      angle_deg: 180,
    });
    expect(posiciones.has(V_PROPIO_SIN_PUNTOS)).toBe(false);
    expect(posiciones.get(V_ESPEJO)).toEqual({
      timestamp_device: cuando,
      latitude: '-36.8200000',
      longitude: '-73.0500000',
      speed_kmh: 0,
      angle_deg: null,
    });
    // La velocidad del teléfono viene como texto decimal y sale como número.
    expect(posiciones.get(V_SIN_EQUIPO)).toEqual({
      timestamp_device: new Date('2026-12-09T18:10:00.000Z'),
      latitude: '-34.1700000',
      longitude: '-70.7400000',
      speed_kmh: 41.5,
      angle_deg: 90,
    });

    const [propio, espejo, movil] = consultas;
    expect(propio?.parametros).toEqual([V_PROPIO, V_PROPIO_SIN_PUNTOS]);
    expect(espejo?.parametros).toEqual(['350000000000002']);
    expect(movil?.parametros).toEqual([V_SIN_EQUIPO]);
  });

  it('dos vehículos con el mismo espejo comparten una sola búsqueda por IMEI', async () => {
    const { db, consultas } = dbDeMentira({
      espejo: [
        {
          clave: '350000000000002',
          timestamp_device: cuando,
          latitude: '-36.8200000',
          longitude: '-73.0500000',
          speed_kmh: 10,
          angle_deg: 5,
        },
      ],
    });
    const posiciones = await ultimasPosicionesDeVehiculos(db, [
      { id: V_ESPEJO, teltonika_imei: null, teltonika_imei_espejo: '350000000000002' },
      { id: V_PROPIO, teltonika_imei: null, teltonika_imei_espejo: '350000000000002' },
    ]);
    expect(consultas[0]?.parametros).toEqual(['350000000000002']);
    expect(posiciones.get(V_ESPEJO)).toEqual(posiciones.get(V_PROPIO));
    expect(posiciones.size).toBe(2);
  });

  it('una fila con forma inesperada no pasa en silencio', async () => {
    const { db } = dbDeMentira({ propio: [{ clave: V_PROPIO, timestamp_device: 'no es fecha' }] });
    await expect(
      ultimasPosicionesDeVehiculos(db, [
        { id: V_PROPIO, teltonika_imei: '350000000000001', teltonika_imei_espejo: null },
      ]),
    ).rejects.toThrow();
  });
});
