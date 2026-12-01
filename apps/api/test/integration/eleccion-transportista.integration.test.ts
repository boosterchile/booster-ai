import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import {
  cerrarPlazosDeEleccion,
  elegirPostulante,
  listarPostulantes,
  retirarPostulacion,
} from '../../src/services/eleccion-transportista.js';
import { runMatching } from '../../src/services/matching.js';
import { acceptOffer } from '../../src/services/offer-actions.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * «Elijo yo» contra Postgres real (`.specs/asignacion-el-generador-elige`,
 * frente 3; criterios 1 a 5): aceptar es postular, el generador elige, la
 * postulación se retira y el plazo se cierra solo.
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

describe('integration: «Elijo yo», el generador elige entre quienes postularon', () => {
  let handle: TestDbHandle;
  let generadora: typeof schema.empresas.$inferSelect;
  let dueno: typeof schema.users.$inferSelect;
  let transA: typeof schema.empresas.$inferSelect;
  let transB: typeof schema.empresas.$inferSelect;
  let usuarioA: typeof schema.users.$inferSelect;
  let usuarioB: typeof schema.users.$inferSelect;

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
        name: 'Plan elección',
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

  async function usuario(nombre: string) {
    const suffix = randomUUID().slice(0, 8);
    return uno(
      await handle.db
        .insert(schema.users)
        .values({
          firebaseUid: `fb-${suffix}`,
          email: `${suffix}@test.invalid`,
          fullName: nombre,
          rut: rutAleatorio(),
        })
        .returning(),
    );
  }

  /** Una carga con ofertas enviadas a A (mejor puntaje) y a B. */
  async function carga(
    extra: Partial<typeof schema.trips.$inferInsert> = {},
  ): Promise<{ viaje: typeof schema.trips.$inferSelect; ofertaA: string; ofertaB: string }> {
    const ahora = Date.now();
    const viaje = uno(
      await handle.db
        .insert(schema.trips)
        .values({
          trackingCode: randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase(),
          generadorCargaEmpresaId: generadora.id,
          createdByUserId: dueno.id,
          originAddressRaw: 'Av. Origen 100, Santiago',
          originRegionCode: 'XIII',
          destinationAddressRaw: 'Av. Destino 200, Valparaíso',
          destinationRegionCode: 'V',
          cargoType: 'carga_seca',
          cargoWeightKg: 1000,
          pickupDateRaw: '2026-12-10',
          pickupWindowStart: new Date(ahora + 72 * HORA),
          pickupWindowEnd: new Date(ahora + 76 * HORA),
          proposedPriceClp: 100_000,
          formaAsignacion: 'elijo_yo',
          plazoEleccionHasta: new Date(ahora + 24 * HORA),
          invitadosMax: 5,
          status: 'ofertas_enviadas',
          ...extra,
        })
        .returning(),
    );
    const oferta = async (empresaId: string, score: number) =>
      uno(
        await handle.db
          .insert(schema.offers)
          .values({
            tripId: viaje.id,
            empresaId,
            score,
            proposedPriceClp: 100_000,
            expiresAt: viaje.plazoEleccionHasta ?? new Date(ahora + HORA),
          })
          .returning(),
      ).id;
    return { viaje, ofertaA: await oferta(transA.id, 900), ofertaB: await oferta(transB.id, 700) };
  }

  const postular = (offerId: string, quien: 'A' | 'B') =>
    acceptOffer({
      db: handle.db,
      logger,
      offerId,
      empresaId: quien === 'A' ? transA.id : transB.id,
      userId: quien === 'A' ? usuarioA.id : usuarioB.id,
    });
  const estadoViaje = async (id: string) =>
    uno(await handle.db.select().from(schema.trips).where(eq(schema.trips.id, id))).status;
  const oferta = async (id: string) =>
    uno(await handle.db.select().from(schema.offers).where(eq(schema.offers.id, id)));
  const asignaciones = async (tripId: string) =>
    await handle.db.select().from(schema.assignments).where(eq(schema.assignments.tripId, tripId));
  const tiposDeEvento = async (tripId: string) =>
    (
      await handle.db.select().from(schema.tripEvents).where(eq(schema.tripEvents.tripId, tripId))
    ).map((e) => e.eventType);

  beforeAll(async () => {
    handle = createTestDb();
    generadora = await empresa('generadora', true);
    transA = await empresa('transportista-a', false);
    transB = await empresa('transportista-b', false);
    dueno = await usuario('Dueña generadora');
    usuarioA = await usuario('Despachador A');
    usuarioB = await usuario('Despachador B');
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  test('una carga automática se sigue asignando al primero que acepta', async () => {
    const { viaje, ofertaA, ofertaB } = await carga({
      formaAsignacion: 'automatica',
      plazoEleccionHasta: null,
      invitadosMax: null,
    });
    const r = await postular(ofertaA, 'A');
    expect(r.postulada).toBe(false);
    expect(await estadoViaje(viaje.id)).toBe('asignado');
    expect((await oferta(ofertaA)).status).toBe('aceptada');
    expect((await oferta(ofertaB)).status).toBe('reemplazada');
    expect(await asignaciones(viaje.id)).toHaveLength(1);
  });

  test('en «Elijo yo» aceptar es postular: sin asignación, y pueden postular dos', async () => {
    const { viaje, ofertaA, ofertaB } = await carga();

    const primera = await postular(ofertaA, 'A');
    expect(primera.postulada).toBe(true);
    expect((await oferta(ofertaA)).status).toBe('postulada');
    expect(await estadoViaje(viaje.id)).toBe('esperando_eleccion');
    expect(await asignaciones(viaje.id)).toEqual([]);
    expect((await oferta(ofertaB)).status).toBe('pendiente');

    const segunda = await postular(ofertaB, 'B');
    expect(segunda.postulada).toBe(true);
    expect((await oferta(ofertaB)).status).toBe('postulada');
    expect(await asignaciones(viaje.id)).toEqual([]);
    expect(await tiposDeEvento(viaje.id)).toEqual(['postulacion_recibida', 'postulacion_recibida']);

    await expect(postular(ofertaA, 'A')).rejects.toThrow(/postulada|pending/i);
  });

  test('el generador ve a los postulantes en el orden del matching', async () => {
    const { viaje, ofertaA, ofertaB } = await carga();
    await postular(ofertaB, 'B');
    await postular(ofertaA, 'A');

    const r = await listarPostulantes({
      db: handle.db,
      tripId: viaje.id,
      generadorEmpresaId: generadora.id,
    });
    if (!r.ok) {
      throw new Error(r.code);
    }
    expect(r.viaje).toMatchObject({ estado: 'esperando_eleccion', forma: 'elijo_yo' });
    expect(r.postulantes.map((p) => p.ofertaId)).toEqual([ofertaA, ofertaB]);
    expect(r.postulantes[0]).toMatchObject({
      empresaId: transA.id,
      empresaNombre: transA.legalName,
      viajesEnBooster: expect.any(Number),
      desistimientosTardios: 0,
    });

    const ajena = await listarPostulantes({
      db: handle.db,
      tripId: viaje.id,
      generadorEmpresaId: transA.id,
    });
    expect(ajena).toEqual({ ok: false, code: 'trip_not_found' });
  });

  test('elegir asigna a uno, deja a los demás sin efecto y el viaje sigue como cualquier otro', async () => {
    const { viaje, ofertaA, ofertaB } = await carga();
    await postular(ofertaA, 'A');
    await postular(ofertaB, 'B');

    const r = await elegirPostulante({
      db: handle.db,
      logger,
      tripId: viaje.id,
      generadorEmpresaId: generadora.id,
      offerId: ofertaB,
      userId: dueno.id,
      origen: 'generador',
    });
    if (!r.ok) {
      throw new Error(r.code);
    }
    expect(r.assignment).toMatchObject({
      tripId: viaje.id,
      empresaId: transB.id,
      offerId: ofertaB,
      agreedPriceClp: 100_000,
      status: 'asignado',
    });
    expect(await estadoViaje(viaje.id)).toBe('asignado');
    expect((await oferta(ofertaB)).status).toBe('elegida');
    expect((await oferta(ofertaA)).status).toBe('reemplazada');
    expect(await asignaciones(viaje.id)).toHaveLength(1);
    expect(await tiposDeEvento(viaje.id)).toEqual(
      expect.arrayContaining(['transportista_elegido', 'asignacion_creada']),
    );

    const otraVez = await elegirPostulante({
      db: handle.db,
      logger,
      tripId: viaje.id,
      generadorEmpresaId: generadora.id,
      offerId: ofertaA,
      userId: dueno.id,
      origen: 'generador',
    });
    expect(otraVez).toMatchObject({ ok: false, code: 'trip_no_elegible' });
  });

  test('dos elecciones a la vez dejan una sola asignación', async () => {
    const { viaje, ofertaA, ofertaB } = await carga();
    await postular(ofertaA, 'A');
    await postular(ofertaB, 'B');
    const elegir = (offerId: string) =>
      elegirPostulante({
        db: handle.db,
        logger,
        tripId: viaje.id,
        generadorEmpresaId: generadora.id,
        offerId,
        userId: dueno.id,
        origen: 'generador',
      });
    const resultados = await Promise.all([elegir(ofertaA), elegir(ofertaB)]);
    expect(resultados.filter((r) => r.ok)).toHaveLength(1);
    expect(await asignaciones(viaje.id)).toHaveLength(1);
    const estados = [(await oferta(ofertaA)).status, (await oferta(ofertaB)).status].sort();
    expect(estados).toEqual(['elegida', 'reemplazada']);
  });

  test('no se elige una oferta que no postuló, ni de otra carga, ni siendo otra empresa', async () => {
    const { viaje, ofertaA, ofertaB } = await carga();
    await postular(ofertaA, 'A');
    const base = {
      db: handle.db,
      logger,
      tripId: viaje.id,
      userId: dueno.id,
      origen: 'generador' as const,
    };
    expect(
      await elegirPostulante({ ...base, generadorEmpresaId: generadora.id, offerId: ofertaB }),
    ).toMatchObject({ ok: false, code: 'postulacion_no_encontrada' });
    expect(
      await elegirPostulante({ ...base, generadorEmpresaId: transB.id, offerId: ofertaA }),
    ).toMatchObject({ ok: false, code: 'trip_not_found' });
    expect(await asignaciones(viaje.id)).toEqual([]);
  });

  test('una postulación se retira mientras no fue elegida; después no', async () => {
    const { viaje, ofertaA, ofertaB } = await carga();
    await postular(ofertaA, 'A');
    await postular(ofertaB, 'B');

    const ajena = await retirarPostulacion({
      db: handle.db,
      logger,
      offerId: ofertaA,
      empresaId: transB.id,
      userId: usuarioB.id,
    });
    expect(ajena).toMatchObject({ ok: false, code: 'offer_forbidden' });

    const retiro = await retirarPostulacion({
      db: handle.db,
      logger,
      offerId: ofertaA,
      empresaId: transA.id,
      userId: usuarioA.id,
    });
    expect(retiro).toEqual({ ok: true });
    expect((await oferta(ofertaA)).status).toBe('retirada');
    expect(await estadoViaje(viaje.id)).toBe('esperando_eleccion');

    await elegirPostulante({
      db: handle.db,
      logger,
      tripId: viaje.id,
      generadorEmpresaId: generadora.id,
      offerId: ofertaB,
      userId: dueno.id,
      origen: 'generador',
    });
    const tarde = await retirarPostulacion({
      db: handle.db,
      logger,
      offerId: ofertaB,
      empresaId: transB.id,
      userId: usuarioB.id,
    });
    expect(tarde).toMatchObject({ ok: false, code: 'no_postulada', status: 'elegida' });
  });

  describe('plazo para elegir vencido', () => {
    const vencer = async (tripId: string) =>
      await handle.db
        .update(schema.trips)
        .set({ plazoEleccionHasta: new Date(Date.now() - 60_000) })
        .where(eq(schema.trips.id, tripId));
    const cerrar = () => cerrarPlazosDeEleccion({ db: handle.db, logger });

    test('carga inmediata con postulantes: queda asignada al primero del orden', async () => {
      const ahora = Date.now();
      const { viaje, ofertaA, ofertaB } = await carga({
        createdAt: new Date(ahora - 2 * HORA),
        pickupWindowStart: new Date(ahora + 6 * HORA),
        pickupWindowEnd: new Date(ahora + 8 * HORA),
      });
      await postular(ofertaB, 'B');
      await postular(ofertaA, 'A');
      await vencer(viaje.id);

      const r = await cerrar();
      expect(r.asignadas).toContain(viaje.id);
      expect(await estadoViaje(viaje.id)).toBe('asignado');
      expect((await oferta(ofertaA)).status).toBe('elegida');
      expect((await oferta(ofertaB)).status).toBe('reemplazada');
      expect(uno(await asignaciones(viaje.id)).empresaId).toBe(transA.id);
      expect(await tiposDeEvento(viaje.id)).toContain('plazo_eleccion_vencido');
    });

    test('carga programada con postulantes: vuelve a buscar transportista y sus postulaciones vencen', async () => {
      const { viaje, ofertaA } = await carga();
      await postular(ofertaA, 'A');
      await vencer(viaje.id);

      const r = await cerrar();
      expect(r.reabiertas).toContain(viaje.id);
      expect(await estadoViaje(viaje.id)).toBe('esperando_match');
      expect((await oferta(ofertaA)).status).toBe('expirada');
      expect(await asignaciones(viaje.id)).toEqual([]);
      const despues = uno(
        await handle.db.select().from(schema.trips).where(eq(schema.trips.id, viaje.id)),
      );
      expect(despues.plazoEleccionHasta?.getTime()).toBeGreaterThan(Date.now());
    });

    test('sin postulantes: la carga pasa a expirado', async () => {
      const { viaje, ofertaA } = await carga();
      await vencer(viaje.id);

      const r = await cerrar();
      expect(r.expiradas).toContain(viaje.id);
      expect(await estadoViaje(viaje.id)).toBe('expirado');
      expect((await oferta(ofertaA)).status).toBe('expirada');
    });

    test('con el plazo vigente no toca nada, y una carga automática nunca entra', async () => {
      const vigente = await carga();
      await postular(vigente.ofertaA, 'A');
      const automatica = await carga({
        formaAsignacion: 'automatica',
        plazoEleccionHasta: new Date(Date.now() - HORA),
      });

      const r = await cerrar();
      const tocadas = [...r.asignadas, ...r.reabiertas, ...r.expiradas];
      expect(tocadas).not.toContain(vigente.viaje.id);
      expect(tocadas).not.toContain(automatica.viaje.id);
      expect(await estadoViaje(vigente.viaje.id)).toBe('esperando_eleccion');
      expect(await estadoViaje(automatica.viaje.id)).toBe('ofertas_enviadas');
    });
  });

  describe('a quién invita el matching', () => {
    /** Región propia: las zonas de otras suites no aportan candidatas. */
    async function regionLibre(): Promise<string> {
      for (let intento = 0; intento < 64; intento++) {
        const region = randomUUID().replace(/-/g, '').slice(0, 4).toUpperCase();
        const ocupada = await handle.db
          .select({ id: schema.zones.id })
          .from(schema.zones)
          .where(eq(schema.zones.regionCode, region))
          .limit(1);
        if (ocupada.length === 0) {
          return region;
        }
      }
      throw new Error('fixture: no hay regionCode libre');
    }

    /** `n` transportistas con zona en una región propia y un camión que sirve. */
    async function regionCon(n: number): Promise<string> {
      const region = await regionLibre();
      for (let i = 0; i < n; i++) {
        const t = await empresa(`invitable-${i}`, false);
        await handle.db
          .insert(schema.zones)
          .values({ empresaId: t.id, regionCode: region, zoneType: 'recogida' });
        await handle.db.insert(schema.vehicles).values({
          empresaId: t.id,
          plate: randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase(),
          vehicleType: 'camion_mediano',
          unitType: 'camion_rigido',
          capacityKg: 10_000,
        });
      }
      return region;
    }

    async function publicada(region: string, extra: Partial<typeof schema.trips.$inferInsert>) {
      const ahora = Date.now();
      return uno(
        await handle.db
          .insert(schema.trips)
          .values({
            trackingCode: randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase(),
            generadorCargaEmpresaId: generadora.id,
            createdByUserId: dueno.id,
            originAddressRaw: 'A',
            originRegionCode: region,
            destinationAddressRaw: 'B',
            cargoType: 'carga_seca',
            cargoWeightKg: 1000,
            pickupDateRaw: '2026-12-10',
            pickupWindowStart: new Date(ahora + 72 * HORA),
            pickupWindowEnd: new Date(ahora + 76 * HORA),
            proposedPriceClp: 100_000,
            status: 'esperando_match',
            ...extra,
          })
          .returning(),
      );
    }
    const ofertasDe = async (tripId: string) =>
      await handle.db.select().from(schema.offers).where(eq(schema.offers.tripId, tripId));

    test('automática: 5 invitaciones de 60 minutos, como siempre', async () => {
      const region = await regionCon(7);
      const viaje = await publicada(region, {});
      const antes = Date.now();
      await runMatching({ db: handle.db, logger, tripId: viaje.id, elegibilidad: 'vigente' });
      const ofertas = await ofertasDe(viaje.id);
      expect(ofertas).toHaveLength(5);
      for (const o of ofertas) {
        const minutos = (o.expiresAt.getTime() - antes) / 60_000;
        expect(minutos).toBeGreaterThan(59);
        expect(minutos).toBeLessThan(61);
      }
    });

    test('«Elijo yo»: se invita a los que pidió el generador y la invitación dura el plazo', async () => {
      const region = await regionCon(7);
      const plazo = new Date(Date.now() + 20 * HORA);
      const viaje = await publicada(region, {
        formaAsignacion: 'elijo_yo',
        plazoEleccionHasta: plazo,
        invitadosMax: 2,
      });
      await runMatching({ db: handle.db, logger, tripId: viaje.id, elegibilidad: 'vigente' });
      const ofertas = await ofertasDe(viaje.id);
      expect(ofertas).toHaveLength(2);
      expect(ofertas.map((o) => o.expiresAt.getTime())).toEqual([plazo.getTime(), plazo.getTime()]);
      expect(await estadoViaje(viaje.id)).toBe('ofertas_enviadas');
    });

    test('«Elijo yo» con «todos»: se invita a todos los que cumplen', async () => {
      const region = await regionCon(7);
      const viaje = await publicada(region, {
        formaAsignacion: 'elijo_yo',
        plazoEleccionHasta: new Date(Date.now() + 20 * HORA),
        invitadosMax: null,
      });
      await runMatching({ db: handle.db, logger, tripId: viaje.id, elegibilidad: 'vigente' });
      expect(await ofertasDe(viaje.id)).toHaveLength(7);
    });
  });

  test('una empresa no puede tener dos postulaciones vivas en la misma carga', async () => {
    const { viaje, ofertaA } = await carga();
    await postular(ofertaA, 'A');
    const duplicada = handle.db.insert(schema.offers).values({
      tripId: viaje.id,
      empresaId: transA.id,
      score: 1,
      proposedPriceClp: 100_000,
      expiresAt: new Date(Date.now() + HORA),
      status: 'postulada',
      postulacionViva: true,
    });
    await expect(duplicada).rejects.toThrow();
    const vivas = await handle.db
      .select()
      .from(schema.offers)
      .where(and(eq(schema.offers.tripId, viaje.id), eq(schema.offers.postulacionViva, true)));
    expect(vivas).toHaveLength(1);
  });
});
