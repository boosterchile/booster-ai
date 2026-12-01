import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  asignacionDelViaje,
  asignacionVigente,
  viajeDeLaAsignacion,
} from '../../src/db/asignacion-del-viaje.js';
import * as schema from '../../src/db/schema.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * Migración 0099 contra Postgres real (`.specs/asignacion-el-generador-elige`,
 * frente 4 parte 1): con dos asignaciones en un viaje, la del que desistió
 * (sustituida) y la del reemplazo, «la asignación del viaje» es la segunda.
 *
 * El UNIQUE de `viaje_id` sigue en la tabla hasta la parte 2. Cada prueba lo
 * quita dentro de una transacción que se revierte, para ensayar el estado que
 * la parte 2 deja y no tocar la base de las demás pruebas.
 */
describe('integration: la asignación del viaje con una asignación sustituida (0099)', () => {
  let handle: TestDbHandle;
  beforeAll(() => {
    handle = createTestDb();
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  class Revertir extends Error {}
  type Tx = Parameters<Parameters<TestDbHandle['db']['transaction']>[0]>[0];

  /** Corre `cuerpo` sin el UNIQUE de viaje_id y revierte todo al terminar. */
  async function sinUnicoPorViaje(cuerpo: (tx: Tx) => Promise<void>): Promise<void> {
    await handle.db
      .transaction(async (tx) => {
        await tx.execute(
          sql`ALTER TABLE asignaciones DROP CONSTRAINT IF EXISTS asignaciones_viaje_id_key`,
        );
        await cuerpo(tx);
        throw new Revertir();
      })
      .catch((err: unknown) => {
        if (!(err instanceof Revertir)) {
          throw err;
        }
      });
  }

  function uno<T>(rows: T[]): T {
    const r = rows[0];
    if (!r) {
      throw new Error('fixture no creado');
    }
    return r;
  }

  async function empresa(tx: Tx, tag: string) {
    const suffix = randomUUID().slice(0, 8);
    const plan = uno(await tx.select({ id: schema.plans.id }).from(schema.plans).limit(1));
    return uno(
      await tx
        .insert(schema.empresas)
        .values({
          legalName: `${tag} ${suffix}`,
          rut: rutAleatorio(),
          contactEmail: `${tag}-${suffix}@empresa.invalid`,
          contactPhone: '+56911111111',
          addressStreet: 'Calle 1',
          addressCity: 'Santiago',
          addressRegion: 'RM',
          isTransportista: true,
          status: 'activa',
          planId: plan.id,
        })
        .returning(),
    );
  }

  /** Un viaje asignado con dos filas: la de quien desistió y la del reemplazo. */
  async function viajeConReemplazo(tx: Tx) {
    const desistio = await empresa(tx, 'desistio');
    const reemplazo = await empresa(tx, 'reemplazo');
    const viaje = uno(
      await tx
        .insert(schema.trips)
        .values({
          trackingCode: `AV${randomUUID().replace(/-/g, '').slice(0, 9).toUpperCase()}`,
          originAddressRaw: 'A',
          destinationAddressRaw: 'B',
          cargoType: 'carga_seca',
          cargoWeightKg: 1000,
          pickupDateRaw: '2026-12-10',
          status: 'asignado',
        })
        .returning(),
    );
    const sustituida = uno(
      await tx
        .insert(schema.assignments)
        .values({
          tripId: viaje.id,
          empresaId: desistio.id,
          agreedPriceClp: 100_000,
          status: 'cancelado',
          cancelledByActor: 'transportista',
          cancelledAt: new Date(),
          sustituidaEn: new Date(),
        })
        .returning(),
    );
    const vigente = uno(
      await tx
        .insert(schema.assignments)
        .values({ tripId: viaje.id, empresaId: reemplazo.id, agreedPriceClp: 100_000 })
        .returning(),
    );
    return { viaje, sustituida, vigente, reemplazo };
  }

  test('la columna nace en NULL y el índice único parcial existe', async () => {
    const columna = await handle.db.execute<{ is_nullable: string; column_default: string | null }>(
      sql`SELECT is_nullable, column_default FROM information_schema.columns
          WHERE table_name = 'asignaciones' AND column_name = 'sustituida_en'`,
    );
    expect(columna.rows).toEqual([{ is_nullable: 'YES', column_default: null }]);
    const indice = await handle.db.execute<{ indexdef: string }>(
      sql`SELECT indexdef FROM pg_indexes WHERE indexname = 'uq_asignaciones_viaje_vigente'`,
    );
    expect(indice.rows[0]?.indexdef).toMatch(
      /UNIQUE INDEX.*\(viaje_id\) WHERE \(sustituida_en IS NULL\)/,
    );
  });

  test('del viaje a su asignación: una sola fila, la del reemplazo', async () => {
    await sinUnicoPorViaje(async (tx) => {
      const { viaje, vigente, reemplazo } = await viajeConReemplazo(tx);

      const porJoin = await tx
        .select({ id: schema.assignments.id, empresaId: schema.assignments.empresaId })
        .from(schema.trips)
        .innerJoin(schema.assignments, asignacionDelViaje())
        .where(eq(schema.trips.id, viaje.id));
      expect(porJoin).toEqual([{ id: vigente.id, empresaId: reemplazo.id }]);

      const porId = await tx
        .select({ id: schema.assignments.id })
        .from(schema.assignments)
        .where(asignacionDelViaje(viaje.id));
      expect(porId).toEqual([{ id: vigente.id }]);

      // Sin el filtro salen las dos: es lo que el guardián impide escribir.
      const aMano = await tx
        .select({ id: schema.assignments.id })
        .from(schema.assignments)
        .where(sql`${schema.assignments.tripId} = ${viaje.id}`);
      expect(aMano).toHaveLength(2);
    });
  });

  test('de una asignación ya identificada a su viaje: la sustituida también lo encuentra', async () => {
    await sinUnicoPorViaje(async (tx) => {
      const { viaje, sustituida } = await viajeConReemplazo(tx);
      const filas = await tx
        .select({ viajeId: schema.trips.id, estado: schema.assignments.status })
        .from(schema.assignments)
        .innerJoin(schema.trips, viajeDeLaAsignacion())
        .where(eq(schema.assignments.id, sustituida.id));
      expect(filas).toEqual([{ viajeId: viaje.id, estado: 'cancelado' }]);
    });
  });

  test('una lista de asignaciones con datos del viaje deja fuera la sustituida', async () => {
    await sinUnicoPorViaje(async (tx) => {
      const { viaje, sustituida, vigente } = await viajeConReemplazo(tx);
      const lista = await tx
        .select({ id: schema.assignments.id })
        .from(schema.assignments)
        .innerJoin(schema.trips, asignacionDelViaje())
        .where(eq(schema.trips.id, viaje.id));
      expect(lista.map((f) => f.id)).toEqual([vigente.id]);
      const sustituidas = await tx
        .select({ id: schema.assignments.id })
        .from(schema.assignments)
        .where(sql`${schema.assignments.tripId} = ${viaje.id} AND NOT (${asignacionVigente})`);
      expect(sustituidas).toEqual([{ id: sustituida.id }]);
    });
  });

  test('el índice parcial no deja dos asignaciones sin sustituir en un viaje', async () => {
    await sinUnicoPorViaje(async (tx) => {
      const { viaje, reemplazo } = await viajeConReemplazo(tx);
      const error = await tx
        .transaction(async (interna) => {
          await interna
            .insert(schema.assignments)
            .values({ tripId: viaje.id, empresaId: reemplazo.id, agreedPriceClp: 1 });
        })
        .then(
          () => null,
          (err: unknown) => err,
        );
      const causa = (error as { cause?: { constraint?: string } } | null)?.cause;
      expect(causa?.constraint).toBe('uq_asignaciones_viaje_vigente');
    });
  });
});
