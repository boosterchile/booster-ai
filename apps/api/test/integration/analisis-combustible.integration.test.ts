import { randomUUID } from 'node:crypto';
import { VERSION_METODO_COMBUSTIBLE } from '@booster-ai/shared-schemas';
import { eq, getTableColumns } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import {
  FILAS_POR_TANDA_SERIE,
  armarAnalisisCombustible,
  contadorDetectadoSql,
  deteccionDesdeCenso,
  guardarAnalisisCombustible,
  leerAnalisisDeEmpresa,
  leerCensoFuente,
  leerSerieCombustible,
  listarAnalisisPlataforma,
} from '../../src/services/analisis-combustible.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * `.specs/desviacion-combustible-confiable` (plan 3a, migración 0094). La
 * lectura de la serie completa y el análisis guardado.
 */
describe('integration: análisis de combustible (0094)', () => {
  let handle: TestDbHandle;
  let planId: string;

  function uno<T>(rows: T[]): T {
    const r = rows[0];
    if (!r) {
      throw new Error('fixture no creado');
    }
    return r;
  }

  async function crearFlota() {
    const empresa = uno(
      await handle.db
        .insert(schema.empresas)
        .values({
          legalName: `Transportes ${randomUUID().slice(0, 8)}`,
          rut: rutAleatorio(),
          contactEmail: `${randomUUID().slice(0, 8)}@empresa.invalid`,
          contactPhone: '+56911111111',
          addressStreet: 'Calle 1',
          addressCity: 'Coquimbo',
          addressRegion: 'IV',
          isTransportista: true,
          isGeneradorCarga: false,
          status: 'activa',
          planId,
        })
        .returning({ id: schema.empresas.id, legalName: schema.empresas.legalName }),
    );
    const vehiculo = uno(
      await handle.db
        .insert(schema.vehicles)
        .values({
          empresaId: empresa.id,
          plate: randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase(),
          vehicleType: 'camion_mediano',
          teltonikaImei: `35${randomUUID().replace(/\D/g, '').padEnd(13, '7').slice(0, 13)}`,
          fuenteCombustibleCan: '83',
          unitType: 'camion_rigido',
          capacityKg: 10_000,
        })
        .returning({
          id: schema.vehicles.id,
          plate: schema.vehicles.plate,
          imei: schema.vehicles.teltonikaImei,
        }),
    );
    return { empresa, vehiculo };
  }

  beforeAll(async () => {
    handle = createTestDb();
    const [plan] = await handle.db
      .insert(schema.plans)
      .values({
        slug: 'gratis',
        name: 'Plan',
        description: 'fixture',
        monthlyPriceClp: 0,
        features: {},
      })
      .onConflictDoNothing({ target: schema.plans.slug })
      .returning({ id: schema.plans.id });
    planId =
      plan?.id ??
      uno(await handle.db.select({ id: schema.plans.id }).from(schema.plans).limit(1)).id;
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  const T0 = Date.parse('2026-11-20T10:00:00.000Z');

  const SIN_COMBUSTIBLE = {
    points: 0,
    counterPoints: 0,
    counterLastMs: null,
    counterAdvanceL: null,
    levelPoints: 0,
    levelLastMs: null,
    levelDistinct: 0,
  };

  /** Un análisis sin puntos; por omisión, de un equipo que manda contador y nivel. */
  function analisisVacio(
    desdeIso: string,
    hastaIso: string,
    fuenteCombustibleCan = '83',
    censo: Parameters<typeof deteccionDesdeCenso>[0] = {
      points: 1000,
      counterPoints: 1000,
      counterLastMs: Date.parse(hastaIso),
      counterAdvanceL: 500,
      levelPoints: 1000,
      levelLastMs: Date.parse(hastaIso),
      levelDistinct: 80,
    },
  ) {
    return armarAnalisisCombustible({
      puntos: [],
      capacidadDeclaradaL: 560,
      fuenteCombustibleCan,
      deteccion: deteccionDesdeCenso(censo, new Date(hastaIso)),
      cargas: [],
      desde: new Date(desdeIso),
      hasta: new Date(hastaIso),
      ahora: new Date(hastaIso),
    });
  }

  describe('la migración', () => {
    test('las columnas de la tabla son exactamente las del schema Drizzle', async () => {
      const r = await handle.pool.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'analisis_combustible'`,
      );
      const enBase = r.rows.map((c) => c.column_name).sort();
      const enSchema = Object.values(getTableColumns(schema.analisisCombustible))
        .map((c) => c.name)
        .sort();
      expect(enBase).toEqual(enSchema);
    });
  });

  describe('leerSerieCombustible', () => {
    test('todos los puntos de la ventana, en orden, con el 83 en litros', async () => {
      const { vehiculo } = await crearFlota();
      const imei = vehiculo.imei ?? '';
      await handle.db.insert(schema.telemetryPoints).values([
        {
          vehicleId: vehiculo.id,
          imei,
          timestampDevice: new Date(T0 + 5_000),
          priority: 0,
          latitude: '-33.45',
          longitude: '-70.6',
          speedKmh: 0,
          ioData: { '83': 144000 },
        },
        {
          vehicleId: vehiculo.id,
          imei,
          timestampDevice: new Date(T0 + 30_000),
          priority: 0,
          latitude: '-33.45',
          longitude: '-70.6',
          speedKmh: 0,
          ioData: { '89': 55, '83': 144001 },
        },
        {
          vehicleId: vehiculo.id,
          imei,
          timestampDevice: new Date(T0 + 61_000),
          priority: 0,
          latitude: '-33.46',
          longitude: '-70.6',
          speedKmh: 40,
          ioData: { '89': 54, '83': 144010 },
        },
        {
          vehicleId: vehiculo.id,
          imei,
          timestampDevice: new Date(T0 + 90_000),
          priority: 0,
          latitude: '-33.47',
          longitude: '-70.6',
          speedKmh: 40,
          ioData: { '89': 53, '83': 144020 },
        },
        // fuera de la ventana
        {
          vehicleId: vehiculo.id,
          imei,
          timestampDevice: new Date(T0 + 3_600_000),
          priority: 0,
          latitude: '-33.5',
          longitude: '-70.6',
          speedKmh: 0,
          ioData: { '89': 10 },
        },
      ]);
      const serie = await leerSerieCombustible(
        handle.db,
        vehiculo.id,
        new Date(T0),
        new Date(T0 + 10 * 60_000),
      );
      expect(serie.map((p) => [p.tMs - T0, p.levelPct, p.engineFuelL])).toEqual([
        [5_000, null, 14400],
        [30_000, 55, 14400.1],
        [61_000, 54, 14401],
        [90_000, 53, 14402],
      ]);
      expect(serie[2]).toEqual({
        tMs: T0 + 61_000,
        lat: -33.46,
        lng: -70.6,
        speedKmh: 40,
        levelPct: 54,
        engineFuelL: 14401,
      });
    });

    test('por tandas: más puntos que una tanda llegan todos, en orden y sin repetir', async () => {
      const { vehiculo } = await crearFlota();
      const imei = vehiculo.imei ?? '';
      const total = FILAS_POR_TANDA_SERIE * 2 + 50;
      for (let i = 0; i < total; i += 2_000) {
        const filas: (typeof schema.telemetryPoints.$inferInsert)[] = [];
        for (let k = i; k < Math.min(total, i + 2_000); k++) {
          filas.push({
            vehicleId: vehiculo.id,
            imei,
            timestampDevice: new Date(T0 + k * 1_000),
            priority: 0,
            ioData: { '89': 50 },
          });
        }
        await handle.db.insert(schema.telemetryPoints).values(filas);
      }
      const serie = await leerSerieCombustible(
        handle.db,
        vehiculo.id,
        new Date(T0),
        new Date(T0 + total * 1_000),
      );
      expect(serie).toHaveLength(total);
      expect(serie[0]?.tMs).toBe(T0);
      expect(serie.at(-1)?.tMs).toBe(T0 + (total - 1) * 1_000);
      expect(serie.every((p, i) => i === 0 || p.tMs - (serie[i - 1]?.tMs ?? 0) === 1_000)).toBe(
        true,
      );
    });

    test('otro camión no se cuela', async () => {
      const a = await crearFlota();
      const b = await crearFlota();
      await handle.db.insert(schema.telemetryPoints).values({
        vehicleId: b.vehiculo.id,
        imei: b.vehiculo.imei ?? '',
        timestampDevice: new Date(T0 + 1_000),
        priority: 0,
        ioData: { '89': 40 },
      });
      expect(
        await leerSerieCombustible(handle.db, a.vehiculo.id, new Date(T0), new Date(T0 + 60_000)),
      ).toEqual([]);
    });
  });

  describe('leerCensoFuente', () => {
    test('cuenta el 83 y el 89 de la ventana, con el avance del contador en litros', async () => {
      const { vehiculo } = await crearFlota();
      const imei = vehiculo.imei ?? '';
      const punto = (ms: number, ioData: Record<string, number | string>) => ({
        vehicleId: vehiculo.id,
        imei,
        timestampDevice: new Date(T0 + ms),
        priority: 0,
        ioData,
      });
      await handle.db
        .insert(schema.telemetryPoints)
        .values([
          punto(0, { '83': 144000, '89': 55 }),
          punto(60_000, { '83': 144100, '89': 54 }),
          punto(120_000, { '89': 54, '85': 700 }),
          punto(180_000, { '83': 'basura', '89': 53 }),
          punto(240_000, { '85': 700 }),
          punto(3_600_000, { '83': 999999, '89': 10 }),
        ]);
      const censo = await leerCensoFuente(
        handle.db,
        vehiculo.id,
        new Date(T0),
        new Date(T0 + 10 * 60_000),
      );
      expect(censo).toEqual({
        points: 5,
        counterPoints: 2,
        counterLastMs: T0 + 60_000,
        counterAdvanceL: 10,
        levelPoints: 4,
        levelLastMs: T0 + 180_000,
        levelDistinct: 3,
      });
    });

    test('un camión sin puntos en la ventana da un censo vacío', async () => {
      const { vehiculo } = await crearFlota();
      expect(
        await leerCensoFuente(handle.db, vehiculo.id, new Date(T0), new Date(T0 + 60_000)),
      ).toEqual({
        points: 0,
        counterPoints: 0,
        counterLastMs: null,
        counterAdvanceL: null,
        levelPoints: 0,
        levelLastMs: null,
        levelDistinct: 0,
      });
    });
  });

  describe('análisis guardado', () => {
    test('guardar reemplaza el análisis del camión y se lee por empresa', async () => {
      const { empresa, vehiculo } = await crearFlota();
      await guardarAnalisisCombustible(handle.db, {
        vehiculoId: vehiculo.id,
        empresaId: empresa.id,
        analisis: analisisVacio('2026-10-21T12:00:00.000Z', '2026-11-20T12:00:00.000Z'),
      });
      await guardarAnalisisCombustible(handle.db, {
        vehiculoId: vehiculo.id,
        empresaId: empresa.id,
        analisis: analisisVacio('2026-10-22T12:00:00.000Z', '2026-11-21T12:00:00.000Z'),
      });
      const filas = await handle.db
        .select()
        .from(schema.analisisCombustible)
        .where(eq(schema.analisisCombustible.vehiculoId, vehiculo.id));
      expect(filas).toHaveLength(1);
      const porVehiculo = await leerAnalisisDeEmpresa(handle.db, empresa.id);
      expect(porVehiculo.get(vehiculo.id)?.hasta).toBe('2026-11-21T12:00:00.000Z');
    });

    test('contadorDetectadoSql lee la última detección guardada; sin análisis, falso', async () => {
      const conContador = await crearFlota();
      const sinAnalisis = await crearFlota();
      await guardarAnalisisCombustible(handle.db, {
        vehiculoId: conContador.vehiculo.id,
        empresaId: conContador.empresa.id,
        analisis: analisisVacio('2026-10-21T12:00:00.000Z', '2026-11-20T12:00:00.000Z'),
      });
      const leer = async (id: string) =>
        (
          await handle.db
            .select({ contador: contadorDetectadoSql })
            .from(schema.vehicles)
            .where(eq(schema.vehicles.id, id))
        )[0]?.contador;
      expect(await leer(conContador.vehiculo.id)).toBe(true);
      expect(await leer(sinAnalisis.vehiculo.id)).toBe(false);
    });

    test('Booster Fleet no ve el análisis de un camión que no manda combustible', async () => {
      const { empresa, vehiculo } = await crearFlota();
      await guardarAnalisisCombustible(handle.db, {
        vehiculoId: vehiculo.id,
        empresaId: empresa.id,
        analisis: analisisVacio(
          '2026-10-21T12:00:00.000Z',
          '2026-11-20T12:00:00.000Z',
          '89',
          SIN_COMBUSTIBLE,
        ),
      });
      expect((await leerAnalisisDeEmpresa(handle.db, empresa.id)).has(vehiculo.id)).toBe(false);
      // Booster sí lo ve en su panel.
      const panel = await listarAnalisisPlataforma(handle.db);
      expect(
        panel.find((f) => f.vehiculoId === vehiculo.id)?.analisis?.fuente_detectada.fuente,
      ).toBe('ninguna');
    });

    test('un resultado de otra versión del método se trata como ausente', async () => {
      const { empresa, vehiculo } = await crearFlota();
      const viejo = {
        ...analisisVacio('2026-10-21T12:00:00.000Z', '2026-11-20T12:00:00.000Z'),
        version_metodo: VERSION_METODO_COMBUSTIBLE + 99,
      };
      await handle.db.insert(schema.analisisCombustible).values({
        vehiculoId: vehiculo.id,
        empresaId: empresa.id,
        versionMetodo: viejo.version_metodo,
        calculadoEn: new Date(viejo.calculado_en),
        desde: new Date(viejo.desde),
        hasta: new Date(viejo.hasta),
        resultado: viejo,
      });
      expect((await leerAnalisisDeEmpresa(handle.db, empresa.id)).has(vehiculo.id)).toBe(false);
    });

    test('el panel ve los camiones con fuente configurada, con o sin análisis', async () => {
      const { empresa, vehiculo } = await crearFlota();
      const sinAnalisis = await crearFlota();
      await guardarAnalisisCombustible(handle.db, {
        vehiculoId: vehiculo.id,
        empresaId: empresa.id,
        analisis: analisisVacio('2026-10-21T12:00:00.000Z', '2026-11-20T12:00:00.000Z'),
      });
      const filas = await listarAnalisisPlataforma(handle.db);
      const deEste = filas.find((f) => f.vehiculoId === vehiculo.id);
      expect(deEste?.empresaNombre).toBe(empresa.legalName);
      expect(deEste?.fuenteCombustibleCan).toBe('83');
      expect(deEste?.analisis?.desde).toBe('2026-10-21T12:00:00.000Z');
      expect(filas.find((f) => f.vehiculoId === sinAnalisis.vehiculo.id)?.analisis).toBeNull();
    });
  });
});
