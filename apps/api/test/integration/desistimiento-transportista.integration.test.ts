import { randomUUID } from 'node:crypto';
import { and, eq, notExists } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { asignacionDelViaje } from '../../src/db/asignacion-del-viaje.js';
import * as schema from '../../src/db/schema.js';
import {
  declararNoPresentacion,
  desistioDeLaCarga,
  desistirDeViaje,
  empresaSuspendida,
  listarDesistimientosDeEmpresa,
  listarDesistimientosPlataforma,
  registrarEvidencia,
  resolverDesistimiento,
} from '../../src/services/desistimiento-transportista.js';
import { runMatching } from '../../src/services/matching.js';
import { acceptOffer } from '../../src/services/offer-actions.js';
import { ViajeNoReclamableError, reclamarViaje } from '../../src/services/reclamar-viaje.js';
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
const DIA = 24 * HORA;

/**
 * Desistimiento del transportista contra Postgres real
 * (`.specs/asignacion-el-generador-elige`, criterio 9; ADR-095 §4).
 */
describe('integration: el transportista desiste y la carga vuelve a buscar transportista', () => {
  let handle: TestDbHandle;
  let generadora: typeof schema.empresas.$inferSelect;
  let dueno: typeof schema.users.$inferSelect;
  let admin: typeof schema.users.$inferSelect;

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

  /** La empresa acepta su oferta pendiente y queda con el viaje. */
  async function aceptar(tripId: string, quien: { empresa: Empresa; usuario: { id: string } }) {
    const oferta = (await ofertasPendientes(tripId)).find((o) => o.empresaId === quien.empresa.id);
    if (!oferta) {
      throw new Error('fixture: la empresa no tiene oferta pendiente');
    }
    const r = await acceptOffer({
      db: handle.db,
      logger,
      offerId: oferta.id,
      empresaId: quien.empresa.id,
      userId: quien.usuario.id,
    });
    if (r.postulada) {
      throw new Error('fixture: se esperaba una asignación');
    }
    return r.assignment;
  }

  /** Una carga ya asignada a `quien`, con el retiro en `retiroEnHoras`. */
  async function asignada(
    region: string,
    quien: { empresa: Empresa; usuario: { id: string } },
    retiroEnHoras: number,
  ) {
    const viaje = await publicada(region, retiroEnHoras);
    await emparejar(viaje.id);
    return { viaje, asignacion: await aceptar(viaje.id, quien) };
  }

  const viajeAhora = async (id: string) =>
    uno(await handle.db.select().from(schema.trips).where(eq(schema.trips.id, id)));
  const empresaAhora = async (id: string) =>
    uno(await handle.db.select().from(schema.empresas).where(eq(schema.empresas.id, id)));
  const asignacionAhora = async (id: string) =>
    uno(await handle.db.select().from(schema.assignments).where(eq(schema.assignments.id, id)));

  const desistir = (
    asignacionId: string,
    quien: { empresa: Empresa; usuario: { id: string } },
    extra: { causa?: schema.CausaDesistimiento; ahora?: Date } = {},
  ) =>
    desistirDeViaje(
      { db: handle.db, logger },
      {
        assignmentId: asignacionId,
        empresaId: quien.empresa.id,
        userId: quien.usuario.id,
        ...extra,
      },
    );

  beforeAll(async () => {
    handle = createTestDb();
    generadora = await empresa('generadora', true);
    dueno = await usuario('Dueña generadora');
    admin = await usuario('Personal de Booster');
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  test('desiste a tiempo: la carga vuelve a buscar transportista con las mismas condiciones y no lo invita de nuevo', async () => {
    const region = await regionLibre();
    const uno_ = await transportista(region, 'desiste');
    const dos = await transportista(region, 'reemplaza');
    const { viaje, asignacion } = await asignada(region, uno_, 72);
    const enlace = asignacion.publicTrackingToken;
    expect(enlace).toBeTruthy();

    const r = await desistir(asignacion.id, uno_);
    expect(r).toMatchObject({
      ok: true,
      desistimiento: { tardio: false, motivoTardio: null, noPresentacion: false, causa: null },
    });

    const reabierto = await viajeAhora(viaje.id);
    expect(reabierto).toMatchObject({
      status: 'esperando_match',
      formaAsignacion: 'automatica',
      proposedPriceClp: 100_000,
      cargoWeightKg: 1000,
      trackingCode: viaje.trackingCode,
    });
    expect(reabierto.pickupWindowStart).toEqual(viaje.pickupWindowStart);
    const anterior = await asignacionAhora(asignacion.id);
    expect(anterior).toMatchObject({ status: 'cancelado', cancelledByActor: 'transportista' });
    expect(anterior.sustituidaEn).toBeInstanceOf(Date);
    expect((await empresaAhora(uno_.empresa.id)).spotSuspendidaHasta).toBeNull();

    // Vuelve a ofertarse: solo al que no desistió.
    await emparejar(viaje.id);
    const invitadas = (await ofertasPendientes(viaje.id)).map((o) => o.empresaId);
    expect(invitadas).toEqual([dos.empresa.id]);

    const nueva = await aceptar(viaje.id, dos);
    expect((await viajeAhora(viaje.id)).status).toBe('asignado');
    const delViaje = await handle.db
      .select({ id: schema.assignments.id })
      .from(schema.assignments)
      .where(asignacionDelViaje(viaje.id));
    expect(delViaje).toEqual([{ id: nueva.id }]);
    // El destinatario conserva su enlace de seguimiento.
    expect((await asignacionAhora(nueva.id)).publicTrackingToken).toBe(enlace);
    expect((await asignacionAhora(asignacion.id)).publicTrackingToken).toBeNull();
  });

  test('quien desistió tampoco puede reclamar esa carga', async () => {
    const region = await regionLibre();
    const quien = await transportista(region, 'reclama');
    await transportista(region, 'otra');
    const { viaje, asignacion } = await asignada(region, quien, 72);
    await desistir(asignacion.id, quien);
    await emparejar(viaje.id);
    await expect(
      reclamarViaje({
        db: handle.db,
        logger,
        tripId: viaje.id,
        empresaId: quien.empresa.id,
        userId: quien.usuario.id,
      }),
    ).rejects.toMatchObject({ name: 'ViajeNoReclamableError', reason: 'desistio_de_esta_carga' });

    // Ni la ve entre las cargas abiertas; la otra empresa de la región, sí.
    const abiertasPara = async (empresaId: string) =>
      (
        await handle.db
          .select({ id: schema.trips.id })
          .from(schema.trips)
          .where(and(eq(schema.trips.id, viaje.id), notExists(desistioDeLaCarga(empresaId))))
      ).length;
    expect(await abiertasPara(quien.empresa.id)).toBe(0);
    expect(await abiertasPara(generadora.id)).toBe(1);
    expect(await empresaSuspendida(handle.db, quien.empresa.id)).toBe(false);
  });

  test('a menos de 2 horas es tardío: el primero es un aviso, el segundo suspende 7 días y el tercero 30', async () => {
    const region = await regionLibre();
    const quien = await transportista(region, 'tardio');
    const otra = await transportista(region, 'seria');

    const primero = await asignada(region, quien, 1);
    const r1 = await desistir(primero.asignacion.id, quien);
    expect(r1).toMatchObject({
      ok: true,
      desistimiento: {
        tardio: true,
        motivoTardio: 'menos_de_2_horas',
        suspension: { hasta: null, revision: false, puntos: 1 },
      },
    });
    expect((await empresaAhora(quien.empresa.id)).spotSuspendidaHasta).toBeNull();

    const segundo = await asignada(region, quien, 1);
    const antes = Date.now();
    const r2 = await desistir(segundo.asignacion.id, quien);
    expect(r2.ok && r2.desistimiento.suspension).toMatchObject({ revision: false, puntos: 2 });
    const hasta7 = (await empresaAhora(quien.empresa.id)).spotSuspendidaHasta;
    expect(hasta7?.getTime()).toBeGreaterThanOrEqual(antes + 7 * DIA);
    expect(hasta7?.getTime()).toBeLessThan(antes + 7 * DIA + 60_000);

    // Suspendida: el matching no la invita y no puede reclamar.
    const nueva = await publicada(region, 72);
    await emparejar(nueva.id);
    expect((await ofertasPendientes(nueva.id)).map((o) => o.empresaId)).toEqual([otra.empresa.id]);
    const reclamo = reclamarViaje({
      db: handle.db,
      logger,
      tripId: nueva.id,
      empresaId: quien.empresa.id,
      userId: quien.usuario.id,
    });
    await expect(reclamo).rejects.toBeInstanceOf(ViajeNoReclamableError);
    await expect(reclamo).rejects.toMatchObject({ reason: 'empresa_suspendida' });

    // El tercero llega por una carga que tenía asignada desde antes.
    const tercero = await publicada(region, 1);
    const [oferta] = await handle.db
      .insert(schema.offers)
      .values({
        tripId: tercero.id,
        empresaId: quien.empresa.id,
        score: 500,
        proposedPriceClp: 100_000,
        expiresAt: new Date(Date.now() + HORA),
      })
      .returning();
    await handle.db
      .update(schema.trips)
      .set({ status: 'ofertas_enviadas' })
      .where(eq(schema.trips.id, tercero.id));
    const aceptada = await acceptOffer({
      db: handle.db,
      logger,
      offerId: oferta?.id ?? '',
      empresaId: quien.empresa.id,
      userId: quien.usuario.id,
    });
    if (aceptada.postulada) {
      throw new Error('fixture: se esperaba una asignación');
    }
    const r3 = await desistir(aceptada.assignment.id, quien);
    expect(r3.ok && r3.desistimiento.suspension).toMatchObject({ revision: true, puntos: 3 });
    const hasta30 = (await empresaAhora(quien.empresa.id)).spotSuspendidaHasta;
    expect(hasta30?.getTime()).toBeGreaterThanOrEqual(antes + 30 * DIA);

    const plataforma = await listarDesistimientosPlataforma(handle.db);
    expect(plataforma.suspensiones.map((s) => s.empresaId)).toContain(quien.empresa.id);
    expect(plataforma.desistimientos.filter((d) => d.empresaId === quien.empresa.id)).toHaveLength(
      3,
    );
  });

  test('con causa declarada no cuenta mientras Booster no resuelve; rechazada cuenta y acreditada no', async () => {
    const region = await regionLibre();
    const quien = await transportista(region, 'con-causa');

    const a = await asignada(region, quien, 1);
    const ra = await desistir(a.asignacion.id, quien, { causa: 'corte_de_ruta' });
    const b = await asignada(region, quien, 1);
    const rb = await desistir(b.asignacion.id, quien, { causa: 'averia_o_accidente_vehiculo' });
    if (!ra.ok || !rb.ok) {
      throw new Error('fixture: desistimientos no registrados');
    }
    // Dos tardíos, los dos con causa pendiente: no hay suspensión.
    expect(rb.desistimiento.suspension).toEqual({ hasta: null, revision: false, puntos: 0 });

    // El respaldo entra dentro de 24 horas; después, no.
    expect(
      await registrarEvidencia(handle.db, {
        desistimientoId: ra.desistimiento.id,
        empresaId: quien.empresa.id,
        ruta: 'file:/tmp/respaldo.jpg',
      }),
    ).toEqual({ ok: true });
    expect(
      await registrarEvidencia(handle.db, {
        desistimientoId: rb.desistimiento.id,
        empresaId: quien.empresa.id,
        ruta: 'file:/tmp/tarde.jpg',
        ahora: new Date(Date.now() + 25 * HORA),
      }),
    ).toEqual({ ok: false, code: 'fuera_de_plazo' });

    const propias = await listarDesistimientosDeEmpresa(handle.db, {
      empresaId: quien.empresa.id,
    });
    expect(propias.desistimientos.map((d) => [d.causa, d.tieneEvidencia, d.resolucion])).toEqual(
      expect.arrayContaining([
        ['corte_de_ruta', true, 'pendiente'],
        ['averia_o_accidente_vehiculo', false, 'pendiente'],
      ]),
    );

    // Booster rechaza las dos: pasan a contar y la empresa queda suspendida.
    const resolver = (id: string, resolucion: 'acreditada' | 'rechazada') =>
      resolverDesistimiento(
        { db: handle.db, logger },
        { desistimientoId: id, adminUserId: admin.id, resolucion },
      );
    await resolver(ra.desistimiento.id, 'rechazada');
    const rechazadas = await resolver(rb.desistimiento.id, 'rechazada');
    expect(rechazadas.ok && rechazadas.suspension.puntos).toBe(2);
    expect((await empresaAhora(quien.empresa.id)).spotSuspendidaHasta).toBeInstanceOf(Date);
    // Una causa ya resuelta no se resuelve de nuevo.
    expect(await resolver(rb.desistimiento.id, 'acreditada')).toEqual({
      ok: false,
      code: 'no_resoluble',
    });

    // Un tercero con causa acreditada no cuenta.
    const otro = await transportista(region, 'acreditado');
    const c = await asignada(region, otro, 1);
    const rc = await desistir(c.asignacion.id, otro, { causa: 'orden_de_autoridad' });
    if (!rc.ok) {
      throw new Error('fixture: desistimiento no registrado');
    }
    const acreditada = await resolver(rc.desistimiento.id, 'acreditada');
    expect(acreditada.ok && acreditada.suspension).toEqual({
      hasta: null,
      revision: false,
      puntos: 0,
    });
  });

  test('no presentación: la declara el generador al terminar la ventana, cuenta dos y Booster puede revertirla', async () => {
    const region = await regionLibre();
    const quien = await transportista(region, 'no-llega');
    const { viaje, asignacion } = await asignada(region, quien, 72);

    const declarar = (ahora?: Date) =>
      declararNoPresentacion(
        { db: handle.db, logger },
        {
          tripId: viaje.id,
          generadorEmpresaId: generadora.id,
          userId: dueno.id,
          ...(ahora ? { ahora } : {}),
        },
      );
    // Con la ventana abierta no se puede.
    expect(await declarar()).toMatchObject({
      ok: false,
      code: 'not_declarable',
      motivo: 'ventana_abierta',
    });
    // Otra empresa generadora no encuentra la carga.
    expect(
      await declararNoPresentacion(
        { db: handle.db, logger },
        { tripId: viaje.id, generadorEmpresaId: quien.empresa.id, userId: dueno.id },
      ),
    ).toEqual({ ok: false, code: 'trip_not_found' });

    await handle.db
      .update(schema.trips)
      .set({
        pickupWindowStart: new Date(Date.now() - 5 * HORA),
        pickupWindowEnd: new Date(Date.now() - HORA),
      })
      .where(eq(schema.trips.id, viaje.id));
    const r = await declarar();
    expect(r).toMatchObject({
      ok: true,
      desistimiento: {
        tardio: true,
        noPresentacion: true,
        motivoTardio: 'no_presentacion',
        suspension: { puntos: 2, revision: false },
      },
    });
    expect((await viajeAhora(viaje.id)).status).toBe('esperando_match');
    expect((await asignacionAhora(asignacion.id)).sustituidaEn).toBeInstanceOf(Date);
    expect((await empresaAhora(quien.empresa.id)).spotSuspendidaHasta).toBeInstanceOf(Date);
    expect(await empresaSuspendida(handle.db, quien.empresa.id)).toBe(true);

    if (!r.ok) {
      throw new Error('fixture: no presentación no registrada');
    }
    const revertida = await resolverDesistimiento(
      { db: handle.db, logger },
      { desistimientoId: r.desistimiento.id, adminUserId: admin.id, resolucion: 'acreditada' },
    );
    expect(revertida.ok && revertida.suspension).toEqual({
      hasta: null,
      revision: false,
      puntos: 0,
    });
    expect((await empresaAhora(quien.empresa.id)).spotSuspendidaHasta).toBeNull();
  });

  test('no se desiste de un viaje ajeno ni de uno ya retirado', async () => {
    const region = await regionLibre();
    const quien = await transportista(region, 'propio');
    const ajeno = await transportista(region, 'ajeno');
    const { viaje, asignacion } = await asignada(region, quien, 72);

    expect(await desistir(asignacion.id, ajeno)).toEqual({
      ok: false,
      code: 'assignment_not_found',
    });

    await handle.db
      .update(schema.trips)
      .set({ status: 'en_proceso' })
      .where(eq(schema.trips.id, viaje.id));
    await handle.db
      .update(schema.assignments)
      .set({ status: 'recogido', pickedUpAt: new Date() })
      .where(eq(schema.assignments.id, asignacion.id));
    expect(await desistir(asignacion.id, quien)).toEqual({
      ok: false,
      code: 'not_desistible',
      estado: 'en_proceso',
    });
    expect((await asignacionAhora(asignacion.id)).sustituidaEn).toBeNull();
  });

  test('una carga «Elijo yo» vuelve con un plazo nuevo; si ya no cabe, pasa a automática', async () => {
    const region = await regionLibre();
    const quien = await transportista(region, 'elegido');

    const conTiempo = await asignada(region, quien, 72);
    await handle.db
      .update(schema.trips)
      .set({ formaAsignacion: 'elijo_yo', plazoEleccionHasta: new Date(Date.now() - HORA) })
      .where(eq(schema.trips.id, conTiempo.viaje.id));
    await desistir(conTiempo.asignacion.id, quien);
    const v1 = await viajeAhora(conTiempo.viaje.id);
    expect(v1.formaAsignacion).toBe('elijo_yo');
    expect(v1.plazoEleccionHasta?.getTime()).toBeGreaterThan(Date.now());

    const sinTiempo = await asignada(region, await transportista(region, 'apurado'), 2.2);
    const apurado = uno(
      await handle.db
        .select()
        .from(schema.assignments)
        .where(eq(schema.assignments.id, sinTiempo.asignacion.id)),
    );
    await handle.db
      .update(schema.trips)
      .set({ formaAsignacion: 'elijo_yo', plazoEleccionHasta: new Date(Date.now() - HORA) })
      .where(eq(schema.trips.id, sinTiempo.viaje.id));
    await desistirDeViaje(
      { db: handle.db, logger },
      { assignmentId: apurado.id, empresaId: apurado.empresaId, userId: dueno.id },
    );
    expect(await viajeAhora(sinTiempo.viaje.id)).toMatchObject({
      status: 'esperando_match',
      formaAsignacion: 'automatica',
      plazoEleccionHasta: null,
    });
  });
});
