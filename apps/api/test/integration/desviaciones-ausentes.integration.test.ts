import { randomUUID } from 'node:crypto';
import { VERSION_METODO_COMBUSTIBLE } from '@booster-ai/shared-schemas';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import {
  type CoberturaCorrida,
  marcarDesviacionesAusentes,
} from '../../src/services/desviaciones-combustible.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * `.specs/desviaciones-fuera-del-metodo`, entrega 1, contra Postgres real: el
 * trabajo marca las desviaciones abiertas que no vinieron en la corrida, y
 * solo esas.
 */
const HORA = 3_600_000;
const DIA = 24 * HORA;
const AHORA = new Date('2026-12-08T18:07:00.000Z');
const VENTANA_DESDE = new Date(AHORA.getTime() - 30 * DIA);
const COBERTURA: CoberturaCorrida = {
  primerNivelMs: VENTANA_DESDE.getTime(),
  ultimoNivelMs: AHORA.getTime(),
  tieneNivel: true,
};

describe('integration: desviaciones que el método deja de detectar', () => {
  let handle: TestDbHandle;
  let planId: string;

  function uno<T>(rows: T[]): T {
    const r = rows[0];
    if (!r) {
      throw new Error('fixture no creado');
    }
    return r;
  }

  async function crearCamion() {
    const s = randomUUID().slice(0, 8);
    const empresa = uno(
      await handle.db
        .insert(schema.empresas)
        .values({
          legalName: `Ausentes ${s}`,
          rut: rutAleatorio(),
          contactEmail: `a-${s}@empresa.invalid`,
          contactPhone: '+56911111111',
          addressStreet: 'Calle 1',
          addressCity: 'Coquimbo',
          addressRegion: 'IV',
          isTransportista: true,
          isGeneradorCarga: false,
          status: 'activa',
          planId,
        })
        .returning({ id: schema.empresas.id }),
    );
    const vehiculo = uno(
      await handle.db
        .insert(schema.vehicles)
        .values({
          empresaId: empresa.id,
          plate: randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase(),
          vehicleType: 'camion_mediano',
          unitType: 'camion_rigido',
          capacityKg: 10_000,
        })
        .returning({ id: schema.vehicles.id }),
    );
    return { empresaId: empresa.id, vehiculoId: vehiculo.id };
  }

  /** Los datos guardados llevan más cosas; acá basta una para ver que no se pierden. */
  const DATOS = { lugar: 'Bodega Norte', umbral_puntos: 8 };

  async function sembrar(
    camion: { empresaId: string; vehiculoId: string },
    filas: Array<Partial<typeof schema.desviacionesCombustible.$inferInsert> & { inicio: Date }>,
  ) {
    const creadas = await handle.db
      .insert(schema.desviacionesCombustible)
      .values(
        filas.map((f) => ({
          vehiculoId: camion.vehiculoId,
          empresaId: camion.empresaId,
          fin: new Date(f.inicio.getTime() + 40 * 60_000),
          estado: 'sin_confirmar',
          datos: DATOS,
          evidencia: {},
          ...f,
        })),
      )
      .returning({ id: schema.desviacionesCombustible.id });
    return creadas.map((c) => c.id);
  }

  async function leer(id: string) {
    return uno(
      await handle.db
        .select({
          estado: schema.desviacionesCombustible.estado,
          datos: schema.desviacionesCombustible.datos,
          actualizadaEn: schema.desviacionesCombustible.actualizadaEn,
        })
        .from(schema.desviacionesCombustible)
        .where(eq(schema.desviacionesCombustible.id, id)),
    );
  }

  const marcaDe = async (id: string) =>
    ((await leer(id)).datos as { marca?: { tipo: string } }).marca?.tipo ?? null;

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

  test('marca la ausente dentro de la ventana y la que salió de ella; deja la que vino en la corrida', async () => {
    const camion = await crearCamion();
    const dentro = new Date(AHORA.getTime() - 10 * DIA);
    const fuera = new Date(VENTANA_DESDE.getTime() - DIA);
    const presente = new Date(AHORA.getTime() - 3 * DIA);
    const [idDentro, idFuera, idPresente] = await sembrar(camion, [
      { inicio: dentro },
      { inicio: fuera },
      { inicio: presente },
    ]);
    const r = await marcarDesviacionesAusentes(handle.db, {
      vehiculoId: camion.vehiculoId,
      iniciosEnCorrida: [presente],
      ventanaDesde: VENTANA_DESDE,
      cobertura: COBERTURA,
      ahora: AHORA,
    });
    expect(r).toEqual({
      marcas: { retirada_por_metodo: 1, cerrada_por_antiguedad: 1, confirmada_sin_deteccion: 0 },
      omitidas: [],
    });
    const retirada = await leer(idDentro ?? '');
    expect(retirada.estado).toBe('sin_confirmar');
    expect(retirada.actualizadaEn.toISOString()).toBe(AHORA.toISOString());
    // La marca se agrega; lo demás que había en los datos sigue ahí.
    expect(retirada.datos).toEqual({
      ...DATOS,
      marca: {
        tipo: 'retirada_por_metodo',
        en: AHORA.toISOString(),
        version_metodo: VERSION_METODO_COMBUSTIBLE,
      },
    });
    expect(await marcaDe(idFuera ?? '')).toBe('cerrada_por_antiguedad');
    expect(await marcaDe(idPresente ?? '')).toBeNull();
  });

  test('correr de nuevo no vuelve a marcar', async () => {
    const camion = await crearCamion();
    const [id] = await sembrar(camion, [{ inicio: new Date(AHORA.getTime() - 10 * DIA) }]);
    const entrada = {
      vehiculoId: camion.vehiculoId,
      iniciosEnCorrida: [],
      ventanaDesde: VENTANA_DESDE,
      cobertura: COBERTURA,
    };
    await marcarDesviacionesAusentes(handle.db, { ...entrada, ahora: AHORA });
    const despues = new Date(AHORA.getTime() + HORA);
    const r = await marcarDesviacionesAusentes(handle.db, { ...entrada, ahora: despues });
    expect(r.marcas.retirada_por_metodo).toBe(0);
    expect((await leer(id ?? '')).actualizadaEn.toISOString()).toBe(AHORA.toISOString());
  });

  test('las congeladas, las resueltas por Booster y las descartadas no cambian', async () => {
    const camion = await crearCamion();
    const dia = (n: number) => new Date(AHORA.getTime() - n * DIA);
    const ids = await sembrar(camion, [
      { inicio: dia(5), estado: 'confirmada', congeladaEn: dia(4) },
      {
        inicio: dia(6),
        resolucion: 'explicada',
        causa: 'Carga registrada tarde por el cliente.',
        resueltaEn: dia(2),
      },
      { inicio: dia(7), estado: 'descartada' },
      // Fuera de la ventana y ya resuelta: tampoco.
      {
        inicio: dia(40),
        resolucion: 'confirmada',
        causa: 'Faltó combustible.',
        resueltaEn: dia(35),
      },
    ]);
    const r = await marcarDesviacionesAusentes(handle.db, {
      vehiculoId: camion.vehiculoId,
      iniciosEnCorrida: [],
      ventanaDesde: VENTANA_DESDE,
      cobertura: COBERTURA,
      ahora: AHORA,
    });
    expect(r.marcas).toEqual({
      retirada_por_metodo: 0,
      cerrada_por_antiguedad: 0,
      confirmada_sin_deteccion: 0,
    });
    for (const id of ids) {
      expect(await marcaDe(id)).toBeNull();
    }
  });

  test('una confirmada sin congelar queda marcada para Booster y sigue confirmada', async () => {
    const camion = await crearCamion();
    const [id] = await sembrar(camion, [
      { inicio: new Date(AHORA.getTime() - 2 * DIA), estado: 'confirmada' },
    ]);
    const r = await marcarDesviacionesAusentes(handle.db, {
      vehiculoId: camion.vehiculoId,
      iniciosEnCorrida: [],
      ventanaDesde: VENTANA_DESDE,
      cobertura: COBERTURA,
      ahora: AHORA,
    });
    expect(r.marcas.confirmada_sin_deteccion).toBe(1);
    expect((await leer(id ?? '')).estado).toBe('confirmada');
    expect(await marcaDe(id ?? '')).toBe('confirmada_sin_deteccion');
  });

  test('sin nivel en la corrida no retira nada y dice por qué', async () => {
    const camion = await crearCamion();
    const [id] = await sembrar(camion, [{ inicio: new Date(AHORA.getTime() - 10 * DIA) }]);
    const r = await marcarDesviacionesAusentes(handle.db, {
      vehiculoId: camion.vehiculoId,
      iniciosEnCorrida: [],
      ventanaDesde: VENTANA_DESDE,
      cobertura: { primerNivelMs: null, ultimoNivelMs: null, tieneNivel: false },
      ahora: AHORA,
    });
    expect(r.omitidas).toEqual([{ id, motivo: 'sin_nivel' }]);
    expect(await marcaDe(id ?? '')).toBeNull();
  });

  test('las desviaciones de otro camión no se tocan', async () => {
    const camion = await crearCamion();
    const otro = await crearCamion();
    const [idOtro] = await sembrar(otro, [{ inicio: new Date(AHORA.getTime() - 10 * DIA) }]);
    await marcarDesviacionesAusentes(handle.db, {
      vehiculoId: camion.vehiculoId,
      iniciosEnCorrida: [],
      ventanaDesde: VENTANA_DESDE,
      cobertura: COBERTURA,
      ahora: AHORA,
    });
    expect(await marcaDe(idOtro ?? '')).toBeNull();
  });
});
