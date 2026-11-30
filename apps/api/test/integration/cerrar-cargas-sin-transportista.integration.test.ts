import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { cerrarCargasSinTransportista } from '../../src/services/cerrar-cargas-sin-transportista.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * Frente 1 de `.specs/asignacion-el-generador-elige` (§9, decisión 10) contra
 * Postgres real: una carga en `ofertas_enviadas` pasa a `expirado` cuando su
 * ventana de retiro terminó sin transportista, no cuando vencen sus ofertas.
 */
const noop = (): void => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => logger,
} as never;

const HORA = 3_600_000;
const AHORA = new Date('2026-12-02T15:00:00.000Z');
const antes = (horas: number) => new Date(AHORA.getTime() - horas * HORA);
const despues = (horas: number) => new Date(AHORA.getTime() + horas * HORA);

describe('integration: cierre de cargas sin transportista', () => {
  let handle: TestDbHandle;
  let generadora: typeof schema.empresas.$inferSelect;
  let transportista: typeof schema.empresas.$inferSelect;

  function uno<T>(rows: T[]): T {
    const r = rows[0];
    if (!r) {
      throw new Error('fixture no creado');
    }
    return r;
  }

  async function planId(): Promise<string> {
    const [plan] = await handle.db
      .insert(schema.plans)
      .values({
        slug: 'gratis',
        name: 'Plan cierre',
        description: 'fixture',
        monthlyPriceClp: 0,
        features: {},
      })
      .onConflictDoNothing({ target: schema.plans.slug })
      .returning({ id: schema.plans.id });
    const id =
      plan?.id ??
      (await handle.db.select({ id: schema.plans.id }).from(schema.plans).limit(1)).at(0)?.id;
    if (!id) {
      throw new Error('fixture: plan no disponible');
    }
    return id;
  }

  async function empresa(tag: string, generador: boolean) {
    const suffix = randomUUID().slice(0, 8);
    return uno(
      await handle.db
        .insert(schema.empresas)
        .values({
          legalName: `${tag} ${suffix}`,
          rut: rutAleatorio(),
          contactEmail: `${tag}-${suffix}@empresa.invalid`,
          contactPhone: '+56911111111',
          addressStreet: 'Calle 1',
          addressCity: 'Santiago',
          addressRegion: 'RM',
          isTransportista: !generador,
          isGeneradorCarga: generador,
          status: 'activa',
          planId: await planId(),
        })
        .returning(),
    );
  }

  async function viaje(
    status: string,
    ventana: { inicio: Date | null; fin: Date | null },
  ): Promise<typeof schema.trips.$inferSelect> {
    return uno(
      await handle.db
        .insert(schema.trips)
        .values({
          trackingCode: randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase(),
          generadorCargaEmpresaId: generadora.id,
          originAddressRaw: 'A',
          destinationAddressRaw: 'B',
          cargoType: 'carga_seca',
          cargoWeightKg: 1000,
          pickupDateRaw: '2026-12-01',
          pickupWindowStart: ventana.inicio,
          pickupWindowEnd: ventana.fin,
          status: status as never,
        })
        .returning(),
    );
  }

  async function oferta(tripId: string, expiresAt: Date, status = 'pendiente') {
    return uno(
      await handle.db
        .insert(schema.offers)
        .values({
          tripId,
          empresaId: transportista.id,
          score: 80,
          proposedPriceClp: 100_000,
          expiresAt,
          status: status as never,
        })
        .returning(),
    );
  }

  const estadoViaje = async (id: string) =>
    uno(await handle.db.select().from(schema.trips).where(eq(schema.trips.id, id))).status;
  const estadoOferta = async (id: string) =>
    uno(await handle.db.select().from(schema.offers).where(eq(schema.offers.id, id))).status;
  const eventos = async (tripId: string) =>
    await handle.db.select().from(schema.tripEvents).where(eq(schema.tripEvents.tripId, tripId));

  beforeAll(async () => {
    handle = createTestDb();
    generadora = await empresa('generadora', true);
    transportista = await empresa('transportista', false);
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  test('ventana de retiro terminada sin transportista: la carga expira con sus ofertas', async () => {
    const vencida = await viaje('ofertas_enviadas', { inicio: antes(6), fin: antes(2) });
    const pendiente = await oferta(vencida.id, antes(5));

    const r = await cerrarCargasSinTransportista({ db: handle.db, logger, ahora: AHORA });

    expect(r.expiradas).toContain(vencida.id);
    expect(await estadoViaje(vencida.id)).toBe('expirado');
    expect(await estadoOferta(pendiente.id)).toBe('expirada');
    const [evento] = await eventos(vencida.id);
    expect(evento).toMatchObject({
      eventType: 'oferta_expirada',
      source: 'sistema',
      payload: { reason: 'ventana_de_retiro_vencida', ofertas_expiradas: 1 },
    });
  });

  test('ofertas vencidas con la ventana todavía abierta: la carga sigue reclamable', async () => {
    const abierta = await viaje('ofertas_enviadas', { inicio: antes(1), fin: despues(3) });
    const pendiente = await oferta(abierta.id, antes(0.5));

    const r = await cerrarCargasSinTransportista({ db: handle.db, logger, ahora: AHORA });

    expect(r.expiradas).not.toContain(abierta.id);
    expect(await estadoViaje(abierta.id)).toBe('ofertas_enviadas');
    expect(await estadoOferta(pendiente.id)).toBe('pendiente');
    expect(await eventos(abierta.id)).toEqual([]);
  });

  test('no toca cargas asignadas, sin ventana ni en otros estados', async () => {
    const asignada = await viaje('asignado', { inicio: antes(6), fin: antes(2) });
    const sinVentana = await viaje('ofertas_enviadas', { inicio: null, fin: null });
    const borrador = await viaje('borrador', { inicio: antes(6), fin: antes(2) });
    const entregada = await viaje('entregado', { inicio: antes(6), fin: antes(2) });

    const r = await cerrarCargasSinTransportista({ db: handle.db, logger, ahora: AHORA });

    for (const v of [asignada, sinVentana, borrador, entregada]) {
      expect(r.expiradas).not.toContain(v.id);
    }
    expect(await estadoViaje(asignada.id)).toBe('asignado');
    expect(await estadoViaje(sinVentana.id)).toBe('ofertas_enviadas');
    expect(await estadoViaje(borrador.id)).toBe('borrador');
    expect(await estadoViaje(entregada.id)).toBe('entregado');
  });

  test('las ofertas ya respondidas conservan su estado; correr dos veces no repite el cierre', async () => {
    const vencida = await viaje('ofertas_enviadas', { inicio: antes(8), fin: antes(4) });
    const rechazada = await oferta(vencida.id, antes(7), 'rechazada');

    const primera = await cerrarCargasSinTransportista({ db: handle.db, logger, ahora: AHORA });
    const segunda = await cerrarCargasSinTransportista({ db: handle.db, logger, ahora: AHORA });

    expect(primera.expiradas).toContain(vencida.id);
    expect(segunda.expiradas).toEqual([]);
    expect(await estadoOferta(rechazada.id)).toBe('rechazada');
    expect(await eventos(vencida.id)).toHaveLength(1);
  });

  test('respeta el tope por corrida y deja el resto para la siguiente', async () => {
    const a = await viaje('ofertas_enviadas', { inicio: antes(30), fin: antes(20) });
    const b = await viaje('ofertas_enviadas', { inicio: antes(29), fin: antes(19) });

    const primera = await cerrarCargasSinTransportista({
      db: handle.db,
      logger,
      ahora: AHORA,
      tope: 1,
    });
    expect(primera.expiradas).toEqual([a.id]);
    expect(await estadoViaje(b.id)).toBe('ofertas_enviadas');

    const segunda = await cerrarCargasSinTransportista({ db: handle.db, logger, ahora: AHORA });
    expect(segunda.expiradas).toEqual([b.id]);
  });
});
