import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { desistirDeViaje } from '../../src/services/desistimiento-transportista.js';
import {
  cerrarPlazosDeEleccion,
  elegirPostulante,
  listarPostulantes,
} from '../../src/services/eleccion-transportista.js';
import { runMatching } from '../../src/services/matching.js';
import { PrecioDeOfertaError, acceptOffer } from '../../src/services/offer-actions.js';
import { reclamarViaje } from '../../src/services/reclamar-viaje.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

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

/**
 * La forma «Pido ofertas» contra Postgres real
 * (`.specs/asignacion-el-generador-elige`, frente 6, criterio 7; ADR-095 §3).
 * Tasa congelada de 5 %: una oferta de 95.000 es un viaje de 100.000.
 */
describe('integration: «Pido ofertas», el transportista propone su precio', () => {
  let handle: TestDbHandle;
  let generadora: typeof schema.empresas.$inferSelect;
  let dueno: typeof schema.users.$inferSelect;

  type Empresa = typeof schema.empresas.$inferSelect;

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
        name: 'Plan desistimiento',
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

  async function empresa(tag: string, generador: boolean): Promise<Empresa> {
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

  /** Un transportista con zona de recogida en la región y un camión que sirve. */
  async function transportista(region: string, tag: string) {
    const t = await empresa(tag, false);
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
    return { empresa: t, usuario: await usuario(`Despachador ${tag}`) };
  }

  async function publicada(
    region: string,
    retiroEnHoras: number,
    extra: Partial<typeof schema.trips.$inferInsert> = {},
  ) {
    const ahora = Date.now();
    return uno(
      await handle.db
        .insert(schema.trips)
        .values({
          trackingCode: randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase(),
          generadorCargaEmpresaId: generadora.id,
          createdByUserId: dueno.id,
          originAddressRaw: 'Av. Origen 100',
          originRegionCode: region,
          destinationAddressRaw: 'Av. Destino 200',
          destinationRegionCode: 'V',
          cargoType: 'carga_seca',
          cargoWeightKg: 1000,
          pickupDateRaw: 'pido-ofertas',
          pickupWindowStart: new Date(ahora + retiroEnHoras * HORA),
          pickupWindowEnd: new Date(ahora + (retiroEnHoras + 4) * HORA),
          proposedPriceClp: null,
          comisionPctAplicada: '5.00',
          status: 'esperando_match',
          ...extra,
        })
        .returning(),
    );
  }

  const emparejar = (tripId: string) =>
    runMatching({ db: handle.db, logger, tripId, elegibilidad: 'vigente' });
  const viajeAhora = async (id: string) =>
    uno(await handle.db.select().from(schema.trips).where(eq(schema.trips.id, id)));
  const eventos = async (tripId: string) =>
    await handle.db.select().from(schema.tripEvents).where(eq(schema.tripEvents.tripId, tripId));

  /** Una carga «Pido ofertas», lista para el matching. */
  const pideOfertas = (region: string, extra: Partial<typeof schema.trips.$inferInsert> = {}) =>
    publicada(region, 72, {
      formaAsignacion: 'pido_ofertas',
      plazoEleccionHasta: new Date(Date.now() + 24 * HORA),
      invitadosMax: 5,
      precioMaximoClp: 100_000,
      ...extra,
    });

  type Quien = Awaited<ReturnType<typeof transportista>>;
  const ofertaDe = async (tripId: string, quien: Quien) =>
    uno(
      (await handle.db.select().from(schema.offers).where(eq(schema.offers.tripId, tripId))).filter(
        (o) => o.empresaId === quien.empresa.id,
      ),
    );
  const postular = (tripId: string, quien: Quien, precioNetoClp?: number) =>
    ofertaDe(tripId, quien).then((o) =>
      acceptOffer({
        db: handle.db,
        logger,
        offerId: o.id,
        empresaId: quien.empresa.id,
        userId: quien.usuario.id,
        ...(precioNetoClp !== undefined ? { precioNetoClp } : {}),
      }),
    );
  const elegir = (tripId: string, offerId: string) =>
    elegirPostulante({
      db: handle.db,
      logger,
      tripId,
      generadorEmpresaId: generadora.id,
      offerId,
      userId: dueno.id,
      origen: 'generador',
    });

  beforeAll(async () => {
    handle = createTestDb();
    generadora = await empresa('generadora', true);
    dueno = await usuario('Dueña generadora');
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  test('la invitación nace sin precio y dura lo que el plazo de la carga', async () => {
    const region = await regionLibre();
    const a = await transportista(region, 'a');
    await transportista(region, 'b');
    const viaje = await pideOfertas(region);

    expect(await emparejar(viaje.id)).toMatchObject({ offersCreated: 2 });
    const oferta = await ofertaDe(viaje.id, a);
    expect(oferta).toMatchObject({ status: 'pendiente', proposedPriceClp: null });
    expect(oferta.expiresAt.getTime()).toBe(viaje.plazoEleccionHasta?.getTime());
    expect(await viajeAhora(viaje.id)).toMatchObject({ status: 'ofertas_enviadas' });
  });

  test('postular exige un precio y no acepta uno sobre el tope', async () => {
    const region = await regionLibre();
    const a = await transportista(region, 'a');
    const viaje = await pideOfertas(region);
    await emparejar(viaje.id);

    await expect(postular(viaje.id, a)).rejects.toMatchObject({
      name: 'PrecioDeOfertaError',
      code: 'falta_precio',
    });
    const sobre = await postular(viaje.id, a, 95_001).catch((e: unknown) => e);
    expect(sobre).toBeInstanceOf(PrecioDeOfertaError);
    expect(sobre).toMatchObject({ code: 'oferta_sobre_el_maximo', maximoNetoClp: 95_000 });
    // Ninguno de los dos intentos dejó huella.
    expect(await ofertaDe(viaje.id, a)).toMatchObject({
      status: 'pendiente',
      proposedPriceClp: null,
    });
    expect(await viajeAhora(viaje.id)).toMatchObject({ status: 'ofertas_enviadas' });
  });

  test('criterio 7: con 5 % y una oferta de 95.000 el generador ve 100.000 y el transportista acuerda 95.000', async () => {
    const region = await regionLibre();
    const a = await transportista(region, 'a');
    const b = await transportista(region, 'b');
    const viaje = await pideOfertas(region);
    await emparejar(viaje.id);

    expect(await postular(viaje.id, a, 95_000)).toMatchObject({ postulada: true });
    expect(await postular(viaje.id, b, 90_250)).toMatchObject({ postulada: true });
    expect(await ofertaDe(viaje.id, a)).toMatchObject({
      status: 'postulada',
      proposedPriceClp: 95_000,
    });
    expect(await viajeAhora(viaje.id)).toMatchObject({
      status: 'esperando_eleccion',
      proposedPriceClp: null,
    });

    const lista = await listarPostulantes({
      db: handle.db,
      tripId: viaje.id,
      generadorEmpresaId: generadora.id,
    });
    if (!lista.ok) {
      throw new Error('la carga es de la generadora');
    }
    const precios = new Map(lista.postulantes.map((p) => [p.empresaId, p.precioViajeClp]));
    expect(precios.get(a.empresa.id)).toBe(100_000);
    expect(precios.get(b.empresa.id)).toBe(95_000);
    // El generador nunca recibe lo que pidió cada transportista. 95.000 sí
    // aparece: es el precio del viaje de `b`, no el neto de `a`.
    expect(JSON.stringify(lista)).not.toContain('90250');
    // Tampoco por los eventos de la carga, que el generador lee en su detalle.
    const texto = JSON.stringify(await eventos(viaje.id));
    expect(texto).not.toContain('90250');
    expect(texto).not.toMatch(/"(precio|neto)[a-z_]*":\s*95000/);

    const ofertaA = await ofertaDe(viaje.id, a);
    const r = await elegir(viaje.id, ofertaA.id);
    if (!r.ok) {
      throw new Error(`no eligió: ${r.code}`);
    }
    expect(r.assignment).toMatchObject({ empresaId: a.empresa.id, agreedPriceClp: 95_000 });
    expect(await viajeAhora(viaje.id)).toMatchObject({
      status: 'asignado',
      proposedPriceClp: 100_000,
    });
    expect(await ofertaDe(viaje.id, b)).toMatchObject({ status: 'reemplazada' });
  });

  test('sin tope, cualquier precio válido postula', async () => {
    const region = await regionLibre();
    const a = await transportista(region, 'a');
    const viaje = await pideOfertas(region, { precioMaximoClp: null });
    await emparejar(viaje.id);

    await postular(viaje.id, a, 1_900_000);
    const r = await elegir(viaje.id, (await ofertaDe(viaje.id, a)).id);
    expect(r).toMatchObject({ ok: true });
    expect(await viajeAhora(viaje.id)).toMatchObject({ proposedPriceClp: 2_000_000 });
  });

  test('una carga abierta se reclama con precio, y sin él no', async () => {
    const region = await regionLibre();
    const invitado = await transportista(region, 'invitado');
    const otro = await transportista(region, 'otro');
    const viaje = await pideOfertas(region, { invitadosMax: 1 });
    await emparejar(viaje.id);
    const ofertas = await handle.db
      .select()
      .from(schema.offers)
      .where(eq(schema.offers.tripId, viaje.id));
    expect(ofertas).toHaveLength(1);
    const sinInvitacion = ofertas[0]?.empresaId === invitado.empresa.id ? otro : invitado;

    const reclamar = (precioNetoClp?: number) =>
      reclamarViaje({
        db: handle.db,
        logger,
        tripId: viaje.id,
        empresaId: sinInvitacion.empresa.id,
        userId: sinInvitacion.usuario.id,
        ...(precioNetoClp !== undefined ? { precioNetoClp } : {}),
      });
    await expect(reclamar()).rejects.toMatchObject({ code: 'falta_precio' });
    await expect(reclamar(99_000)).rejects.toMatchObject({ code: 'oferta_sobre_el_maximo' });
    // Un reclamo rechazado no deja una oferta suelta.
    expect(
      await handle.db.select().from(schema.offers).where(eq(schema.offers.tripId, viaje.id)),
    ).toHaveLength(1);

    expect(await reclamar(80_000)).toMatchObject({ postulada: true, origen: 'reclamo' });
    expect(await ofertaDe(viaje.id, sinInvitacion)).toMatchObject({
      status: 'postulada',
      proposedPriceClp: 80_000,
    });
  });

  test('plazo vencido en una carga inmediata: se asigna al primero del orden con su precio', async () => {
    const region = await regionLibre();
    const a = await transportista(region, 'a');
    const viaje = await pideOfertas(region, {
      pickupWindowStart: new Date(Date.now() + 6 * HORA),
      pickupWindowEnd: new Date(Date.now() + 10 * HORA),
      plazoEleccionHasta: new Date(Date.now() + HORA),
    });
    await emparejar(viaje.id);
    await postular(viaje.id, a, 57_000);

    const cierre = await cerrarPlazosDeEleccion({
      db: handle.db,
      logger,
      ahora: new Date(Date.now() + 2 * HORA),
    });
    expect(cierre.asignadas).toContain(viaje.id);
    expect(await viajeAhora(viaje.id)).toMatchObject({
      status: 'asignado',
      proposedPriceClp: 60_000,
    });
    const [asignacion] = await handle.db
      .select()
      .from(schema.assignments)
      .where(eq(schema.assignments.tripId, viaje.id));
    expect(asignacion).toMatchObject({ empresaId: a.empresa.id, agreedPriceClp: 57_000 });
  });

  test('si el elegido desiste, la carga vuelve a pedir ofertas sin precio', async () => {
    const region = await regionLibre();
    const a = await transportista(region, 'a');
    const viaje = await pideOfertas(region);
    await emparejar(viaje.id);
    await postular(viaje.id, a, 95_000);
    const r = await elegir(viaje.id, (await ofertaDe(viaje.id, a)).id);
    if (!r.ok) {
      throw new Error(`no eligió: ${r.code}`);
    }

    await desistirDeViaje(
      { db: handle.db, logger },
      { assignmentId: r.assignment.id, empresaId: a.empresa.id, userId: a.usuario.id },
    );
    expect(await viajeAhora(viaje.id)).toMatchObject({
      status: 'esperando_match',
      formaAsignacion: 'pido_ofertas',
      proposedPriceClp: null,
      precioMaximoClp: 100_000,
    });
  });
});
