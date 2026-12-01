import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import {
  alRechazarInvitacion,
  cerrarInvitacionesDirectas,
  invitadoDirecta,
  transportistasConocidos,
} from '../../src/services/asignacion-directa.js';
import { runMatching } from '../../src/services/matching.js';
import { acceptOffer, rejectOffer } from '../../src/services/offer-actions.js';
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
 * La forma «Directa» contra Postgres real (`.specs/asignacion-el-generador-elige`,
 * frente 5, criterio 8; ADR-095 §1 y decisión 5).
 */
describe('integration: «Directa», el generador invita a un transportista conocido', () => {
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
          pickupDateRaw: 'desistimiento',
          pickupWindowStart: new Date(ahora + retiroEnHoras * HORA),
          pickupWindowEnd: new Date(ahora + (retiroEnHoras + 4) * HORA),
          proposedPriceClp: 100_000,
          status: 'esperando_match',
          ...extra,
        })
        .returning(),
    );
  }

  const emparejar = (tripId: string) =>
    runMatching({ db: handle.db, logger, tripId, elegibilidad: 'vigente' });
  const ofertasPendientes = async (tripId: string) =>
    (await handle.db.select().from(schema.offers).where(eq(schema.offers.tripId, tripId))).filter(
      (o) => o.status === 'pendiente',
    );
  const viajeAhora = async (id: string) =>
    uno(await handle.db.select().from(schema.trips).where(eq(schema.trips.id, id)));
  const eventos = async (tripId: string) =>
    await handle.db.select().from(schema.tripEvents).where(eq(schema.tripEvents.tripId, tripId));

  /** Un viaje ya entregado por `quien` para la generadora: lo hace «conocido». */
  async function entregado(quien: Empresa) {
    const viaje = await publicada('XIII', -100, { status: 'entregado' });
    await handle.db.insert(schema.assignments).values({
      tripId: viaje.id,
      empresaId: quien.id,
      agreedPriceClp: 100_000,
      status: 'entregado',
      deliveredAt: new Date(Date.now() - 96 * HORA),
    });
  }

  /** Una carga «Directa» para `invitado`, lista para el matching. */
  const directa = (
    region: string,
    invitado: Empresa,
    extra: Partial<typeof schema.trips.$inferInsert> = {},
  ) =>
    publicada(region, 72, {
      formaAsignacion: 'directa',
      transportistaInvitadoEmpresaId: invitado.id,
      formaSiNoAcepta: 'automatica',
      plazoEleccionHasta: new Date(Date.now() + 24 * HORA),
      ...extra,
    });

  beforeAll(async () => {
    handle = createTestDb();
    generadora = await empresa('generadora', true);
    dueno = await usuario('Dueña generadora');
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  test('conocidos: solo quien ya entregó un viaje para el generador y hoy puede recibir cargas', async () => {
    const conocido = await empresa('conocido', false);
    const frecuente = await empresa('frecuente', false);
    const extrano = await empresa('extrano', false);
    await entregado(conocido);
    await entregado(frecuente);
    await entregado(frecuente);

    const lista = await transportistasConocidos(handle.db, { generadorEmpresaId: generadora.id });
    expect(lista.map((t) => [t.empresaId, t.viajesEntregados])).toEqual([
      [frecuente.id, 2],
      [conocido.id, 1],
    ]);
    expect(lista[0]?.ultimoEntregadoEn).toBeInstanceOf(Date);

    const saber = (id: string) =>
      invitadoDirecta(handle.db, { generadorEmpresaId: generadora.id, transportistaEmpresaId: id });
    expect(await saber(conocido.id)).toEqual({ conocido: true, disponible: true });
    expect(await saber(extrano.id)).toEqual({ conocido: false, disponible: false });
    expect(await saber(generadora.id)).toEqual({ conocido: false, disponible: false });

    // Suspendido: sigue siendo conocido, pero no se le puede invitar ni aparece en la lista.
    await handle.db
      .update(schema.empresas)
      .set({ spotSuspendidaHasta: new Date(Date.now() + 5 * 24 * HORA) })
      .where(eq(schema.empresas.id, conocido.id));
    expect(await saber(conocido.id)).toEqual({ conocido: true, disponible: false });
    expect(
      (await transportistasConocidos(handle.db, { generadorEmpresaId: generadora.id })).map(
        (t) => t.empresaId,
      ),
    ).toEqual([frecuente.id]);
    // Otra generadora no hereda los conocidos de esta.
    const otra = await empresa('otra-generadora', true);
    expect(await transportistasConocidos(handle.db, { generadorEmpresaId: otra.id })).toEqual([]);
  });

  test('el matching le ofrece la carga solo al invitado, aunque no tenga zona; otro no puede reclamarla', async () => {
    const region = await regionLibre();
    const invitado = { empresa: await empresa('invitado', false), usuario: await usuario('Inv') };
    const otro = await transportista(region, 'otro');
    const viaje = await directa(region, invitado.empresa);

    const r = await emparejar(viaje.id);
    expect(r.offersCreated).toBe(1);
    const [oferta] = await ofertasPendientes(viaje.id);
    expect(oferta).toMatchObject({ empresaId: invitado.empresa.id, proposedPriceClp: 100_000 });
    expect(oferta?.expiresAt).toEqual(viaje.plazoEleccionHasta);
    expect((await viajeAhora(viaje.id)).status).toBe('ofertas_enviadas');

    await expect(
      reclamarViaje({
        db: handle.db,
        logger,
        tripId: viaje.id,
        empresaId: otro.empresa.id,
        userId: otro.usuario.id,
      }),
    ).rejects.toMatchObject({ name: 'ViajeNoReclamableError', reason: 'carga_directa' });

    // Aceptar asigna, como en la automática.
    const aceptada = await acceptOffer({
      db: handle.db,
      logger,
      offerId: oferta?.id ?? '',
      empresaId: invitado.empresa.id,
      userId: invitado.usuario.id,
    });
    expect(aceptada.postulada).toBe(false);
    expect(await viajeAhora(viaje.id)).toMatchObject({
      status: 'asignado',
      formaAsignacion: 'directa',
    });
  });

  test('si el invitado rechaza, la carga pasa de inmediato a la forma siguiente y se oferta a los demás', async () => {
    const region = await regionLibre();
    // Con zona en la región: sin la regla, el matching siguiente lo volvería a invitar.
    const invitado = await transportista(region, 'rechaza');
    const a = await transportista(region, 'a');
    const b = await transportista(region, 'b');
    const viaje = await directa(region, invitado.empresa);
    await emparejar(viaje.id);
    const [oferta] = await ofertasPendientes(viaje.id);

    // Otra empresa no cambia nada.
    expect(
      await alRechazarInvitacion(
        { db: handle.db, logger },
        { tripId: viaje.id, empresaId: a.empresa.id },
      ),
    ).toBe(false);

    await rejectOffer({
      db: handle.db,
      logger,
      offerId: oferta?.id ?? '',
      empresaId: invitado.empresa.id,
      userId: invitado.usuario.id,
    });
    expect(
      await alRechazarInvitacion(
        { db: handle.db, logger },
        { tripId: viaje.id, empresaId: invitado.empresa.id },
      ),
    ).toBe(true);
    expect(await viajeAhora(viaje.id)).toMatchObject({
      status: 'esperando_match',
      formaAsignacion: 'automatica',
      plazoEleccionHasta: null,
      // Queda registrado a quién se había invitado.
      transportistaInvitadoEmpresaId: invitado.empresa.id,
    });
    const paso = (await eventos(viaje.id)).find((e) => e.eventType === 'plazo_eleccion_vencido');
    expect(paso?.payload).toMatchObject({
      forma: 'directa',
      motivo: 'invitacion_rechazada',
      resultado: 'pasa_a_automatica',
    });

    await emparejar(viaje.id);
    expect((await ofertasPendientes(viaje.id)).map((o) => o.empresaId).sort()).toEqual(
      [a.empresa.id, b.empresa.id].sort(),
    );
  });

  test('si no responde dentro del plazo, el trabajo la pasa a «Elijo yo» con un plazo nuevo; es idempotente', async () => {
    const region = await regionLibre();
    const invitado = { empresa: await empresa('callado', false), usuario: await usuario('Call') };
    await transportista(region, 'c');
    const viaje = await directa(region, invitado.empresa, { formaSiNoAcepta: 'elijo_yo' });
    await emparejar(viaje.id);

    // Antes del plazo no pasa nada.
    const antes = await cerrarInvitacionesDirectas({ db: handle.db, logger });
    expect(antes.reabiertas).not.toContain(viaje.id);

    const despues = new Date(Date.now() + 25 * HORA);
    const cierre = await cerrarInvitacionesDirectas({ db: handle.db, logger, ahora: despues });
    expect(cierre.reabiertas).toContain(viaje.id);
    const v = await viajeAhora(viaje.id);
    expect(v).toMatchObject({
      status: 'esperando_match',
      formaAsignacion: 'elijo_yo',
      invitadosMax: 5,
    });
    expect(v.plazoEleccionHasta?.getTime()).toBeGreaterThan(despues.getTime());
    expect(
      (
        await handle.db
          .select()
          .from(schema.offers)
          .where(and(eq(schema.offers.tripId, viaje.id), eq(schema.offers.status, 'pendiente')))
      ).length,
    ).toBe(0);

    const otra = await cerrarInvitacionesDirectas({ db: handle.db, logger, ahora: despues });
    expect(otra.reabiertas).not.toContain(viaje.id);
  });

  test('«Elijo yo» como forma siguiente necesita tiempo para elegir: si no cabe, queda automática', async () => {
    const region = await regionLibre();
    const invitado = await empresa('tarde', false);
    const viaje = await directa(region, invitado, {
      formaSiNoAcepta: 'elijo_yo',
      pickupWindowStart: new Date(Date.now() + 3 * HORA),
      pickupWindowEnd: new Date(Date.now() + 7 * HORA),
      plazoEleccionHasta: new Date(Date.now() + HORA),
    });
    await emparejar(viaje.id);
    await cerrarInvitacionesDirectas({
      db: handle.db,
      logger,
      ahora: new Date(Date.now() + 70 * 60_000),
    });
    expect(await viajeAhora(viaje.id)).toMatchObject({
      status: 'esperando_match',
      formaAsignacion: 'automatica',
      plazoEleccionHasta: null,
      invitadosMax: null,
    });
  });

  test('si el invitado ya no puede recibir cargas, el matching pasa a la forma siguiente en la misma pasada', async () => {
    const region = await regionLibre();
    const invitado = await transportista(region, 'suspendido');
    const d = await transportista(region, 'd');
    await handle.db
      .update(schema.empresas)
      .set({ spotSuspendidaHasta: new Date(Date.now() + 5 * 24 * HORA) })
      .where(eq(schema.empresas.id, invitado.empresa.id));
    const viaje = await directa(region, invitado.empresa);

    await emparejar(viaje.id);
    expect((await ofertasPendientes(viaje.id)).map((o) => o.empresaId)).toEqual([d.empresa.id]);
    expect(await viajeAhora(viaje.id)).toMatchObject({
      status: 'ofertas_enviadas',
      formaAsignacion: 'automatica',
    });
    const paso = (await eventos(viaje.id)).find((e) => e.eventType === 'plazo_eleccion_vencido');
    expect(paso?.payload).toMatchObject({ motivo: 'invitado_no_disponible' });
  });
});
