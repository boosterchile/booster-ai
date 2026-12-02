import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { createMePrimerViajeRoutes } from '../../src/routes/me-primer-viaje.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * Criterio 5 de `.specs/frente4-alta-primer-viaje`: `GET /me/primer-viaje`
 * contra Postgres real. Cada prueba crea su propia empresa, así que no se
 * pisan; una segunda empresa con todo hecho comprueba que las lecturas no
 * cruzan de empresa.
 */
describe('integration: GET /me/primer-viaje', () => {
  let handle: TestDbHandle;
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

  let ajena: { id: string };
  afterAll(async () => {
    await handle.pool.end();
  });

  function uno<T>(rows: T[]): T {
    const r = rows[0];
    if (!r) {
      throw new Error('fixture no creado');
    }
    return r;
  }

  const sufijo = () => randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();

  async function empresa(roles: { transportista: boolean; generador: boolean }) {
    const { db } = handle;
    const s = sufijo();
    const plan = uno(await db.select({ id: schema.plans.id }).from(schema.plans).limit(1));
    return uno(
      await db
        .insert(schema.empresas)
        .values({
          legalName: `Primer viaje ${s}`,
          rut: rutAleatorio(),
          contactEmail: `primer-viaje-${s}@empresa.invalid`,
          contactPhone: '+56911111111',
          addressStreet: 'Calle 1',
          addressCity: 'Santiago',
          addressRegion: 'RM',
          isTransportista: roles.transportista,
          isGeneradorCarga: roles.generador,
          status: 'activa',
          planId: plan.id,
        })
        .returning(),
    );
  }

  async function camion(empresaId: string, estado: 'activo' | 'retirado' = 'activo') {
    return uno(
      await handle.db
        .insert(schema.vehicles)
        .values({
          empresaId,
          plate: `PV${sufijo().slice(0, 6)}`,
          vehicleType: 'camion_mediano',
          capacityKg: 5000,
          vehicleStatus: estado,
        })
        .returning(),
    ).id;
  }

  /** Ficha de conductor recién invitada: la cuenta todavía sin activar. */
  async function conductor(empresaId: string) {
    const { db } = handle;
    const s = sufijo();
    const user = uno(
      await db
        .insert(schema.users)
        .values({
          firebaseUid: `pending-rut:${s}`,
          email: `conductor-${s}@empresa.invalid`,
          fullName: 'Conductora Primer Viaje',
          rut: rutAleatorio(),
          status: 'pendiente_verificacion',
        })
        .returning(),
    );
    await db.insert(schema.conductores).values({
      userId: user.id,
      empresaId,
      licenseClass: 'A4',
      licenseNumber: `L-${s}`,
      licenseExpiry: '2030-01-01',
    });
  }

  /** Un viaje con su asignación y, si se pide, su certificado emitido. */
  async function viaje(opts: {
    transportistaId: string | null;
    generadorId?: string | null;
    estadoViaje?: 'esperando_match' | 'asignado' | 'entregado' | 'borrador' | 'cancelado';
    estadoAsignacion?: 'asignado' | 'entregado' | 'cancelado';
    certificado?: boolean;
    propio?: boolean;
  }) {
    const { db } = handle;
    const trip = uno(
      await db
        .insert(schema.trips)
        .values({
          trackingCode: `PV${sufijo()}`,
          generadorCargaEmpresaId: opts.generadorId ?? null,
          originAddressRaw: 'Origen',
          destinationAddressRaw: 'Destino',
          cargoType: 'carga_seca',
          pickupDateRaw: '2026-12-01',
          origenAlta: opts.propio ? 'propio_transportista' : 'marketplace',
          clienteExternoNombre: opts.propio ? 'Cliente de prueba' : null,
          status: opts.estadoViaje ?? 'entregado',
        })
        .returning(),
    );
    if (opts.transportistaId) {
      await db.insert(schema.assignments).values({
        tripId: trip.id,
        empresaId: opts.transportistaId,
        agreedPriceClp: 100_000,
        status: opts.estadoAsignacion ?? 'entregado',
      });
    }
    if (opts.certificado) {
      await db.insert(schema.tripMetrics).values({
        tripId: trip.id,
        certificateIssuedAt: new Date('2026-12-01T12:00:00Z'),
        certificateSha256: '0'.repeat(64),
      });
    }
    return trip.id;
  }

  async function pedir(e: { id: string; isTransportista: boolean; isGeneradorCarga: boolean }) {
    const app = new Hono();
    app.use('*', async (c, next) => {
      c.set('userContext', {
        user: { id: 'u-int' },
        memberships: [],
        activeMembership: {
          membership: { id: 'm-int', role: 'dueno', empresaId: e.id },
          empresa: e,
        },
        impersonatedBy: null,
      } as never);
      await next();
    });
    app.route('/me/primer-viaje', createMePrimerViajeRoutes({ db: handle.db, logger }));
    const res = await app.request('/me/primer-viaje');
    expect(res.status).toBe(200);
    return (await res.json()) as {
      tipo: string;
      pasos: { clave: string; hecho: boolean }[];
      completo: boolean;
    };
  }

  const hechos = (r: { pasos: { clave: string; hecho: boolean }[] }) =>
    Object.fromEntries(r.pasos.map((p) => [p.clave, p.hecho]));

  beforeAll(async () => {
    handle = createTestDb();
    // Otra empresa, transportista y generadora, con todo hecho: nada suyo
    // debe contar para las demás.
    ajena = await empresa({ transportista: true, generador: true });
    await camion(ajena.id);
    await conductor(ajena.id);
    await viaje({ transportistaId: ajena.id, generadorId: ajena.id, certificado: true });
  });

  test('transportista vacía: los cuatro pasos pendientes', async () => {
    const e = await empresa({ transportista: true, generador: false });
    const r = await pedir(e);
    expect(r).toEqual({
      tipo: 'transportista',
      pasos: [
        { clave: 'camion', hecho: false },
        { clave: 'conductor', hecho: false },
        { clave: 'viaje', hecho: false },
        { clave: 'certificado', hecho: false },
      ],
      completo: false,
    });
  });

  test('transportista con camión y conductor (invitación pendiente)', async () => {
    const e = await empresa({ transportista: true, generador: false });
    await camion(e.id);
    await conductor(e.id);
    const r = await pedir(e);
    expect(hechos(r)).toEqual({ camion: true, conductor: true, viaje: false, certificado: false });
    expect(r.completo).toBe(false);
  });

  test('un camión retirado y un viaje cancelado no cuentan', async () => {
    const e = await empresa({ transportista: true, generador: false });
    await camion(e.id, 'retirado');
    await viaje({ transportistaId: e.id, estadoViaje: 'cancelado', estadoAsignacion: 'cancelado' });
    const r = await pedir(e);
    expect(hechos(r)).toEqual({
      camion: false,
      conductor: false,
      viaje: false,
      certificado: false,
    });
  });

  test('transportista con un viaje entregado sin certificado', async () => {
    const e = await empresa({ transportista: true, generador: false });
    await camion(e.id);
    await conductor(e.id);
    await viaje({ transportistaId: e.id, propio: true });
    const r = await pedir(e);
    expect(hechos(r)).toEqual({ camion: true, conductor: true, viaje: true, certificado: false });
    expect(r.completo).toBe(false);
  });

  test('transportista con certificado de su viaje propio: completo', async () => {
    const e = await empresa({ transportista: true, generador: false });
    await camion(e.id);
    await conductor(e.id);
    await viaje({ transportistaId: e.id, propio: true, certificado: true });
    const r = await pedir(e);
    expect(hechos(r)).toEqual({ camion: true, conductor: true, viaje: true, certificado: true });
    expect(r.completo).toBe(true);
  });

  test('transportista con certificado de una carga del mercado que entregó: completo', async () => {
    const e = await empresa({ transportista: true, generador: false });
    await camion(e.id);
    await viaje({ transportistaId: e.id, generadorId: ajena.id, certificado: true });
    const r = await pedir(e);
    expect(r.completo).toBe(true);
  });

  test('generador sin cargas: los tres pasos pendientes', async () => {
    const e = await empresa({ transportista: false, generador: true });
    const r = await pedir(e);
    expect(r).toEqual({
      tipo: 'generador',
      pasos: [
        { clave: 'carga', hecho: false },
        { clave: 'tomada', hecho: false },
        { clave: 'certificado', hecho: false },
      ],
      completo: false,
    });
  });

  test('generador con una carga publicada que nadie tomó, y un borrador', async () => {
    const e = await empresa({ transportista: false, generador: true });
    await viaje({ transportistaId: null, generadorId: e.id, estadoViaje: 'esperando_match' });
    await viaje({ transportistaId: null, generadorId: e.id, estadoViaje: 'borrador' });
    const r = await pedir(e);
    expect(hechos(r)).toEqual({ carga: true, tomada: false, certificado: false });
  });

  test('generador con una carga entregada y certificada: completo', async () => {
    const e = await empresa({ transportista: false, generador: true });
    await viaje({ transportistaId: ajena.id, generadorId: e.id, certificado: true });
    const r = await pedir(e);
    expect(hechos(r)).toEqual({ carga: true, tomada: true, certificado: true });
    expect(r.completo).toBe(true);
  });

  test('con los dos roles: generador sin flota, transportista con un camión', async () => {
    const e = await empresa({ transportista: true, generador: true });
    expect((await pedir(e)).tipo).toBe('generador');
    await camion(e.id);
    const r = await pedir(e);
    expect(r.tipo).toBe('transportista');
    expect(hechos(r)).toEqual({ camion: true, conductor: false, viaje: false, certificado: false });
  });
});
