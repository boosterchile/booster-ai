/**
 * Siembra de la prueba «viaje propio hasta el certificado»
 * (`.specs/frente7-flota-diaria`, criterio 4). Deja lo que el dueño necesita
 * para registrar un viaje propio por la interfaz y llevarlo a la entrega:
 *
 *   Transportes Viaje Propio E2E SpA   53535353-0   transportista
 *     Dueña      51515151-6 · clave 482913
 *     Conductor  50505050-9 · clave 135790 · cuenta ya activada
 *     Camión     VPE001
 *   Cliente Registrado E2E SpA         52525252-3   generadora de carga
 *     Dueña      49494949-0 · clave 482913
 *     (id fijo: el formulario de viaje propio pide el id de la empresa)
 *
 * Deja además un viaje entregado del cliente con la transportista (`VPE-HIST01`):
 * sin ese historial el API no deja registrar un viaje propio a su nombre.
 * Los viajes de la prueba los crea la prueba. Cancela los viajes que una corrida
 * anterior dejó abiertos, para que el conductor no vea dos.
 *
 * Idempotente. Requiere DATABASE_URL, Redis y el emulador de Auth.
 * Uso: pnpm --filter @booster-ai/api seed:viaje-propio-e2e
 */
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';

import { randomUUID } from 'node:crypto';
import { createLogger } from '@booster-ai/logger';
import { and, eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import pg from 'pg';
import * as schema from '../src/db/schema.js';
import {
  assignments,
  conductores,
  empresas,
  memberships,
  plans,
  trips,
  users,
  vehicles,
} from '../src/db/schema.js';
import { hashClaveNumerica } from '../src/services/clave-numerica.js';
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  leftoverCancellationPatch,
  requireSafeDatabaseUrl,
} from './seed-conductor-e2e-cleanup.js';

export const RUT_TRANSPORTISTA_VP = '53535353-0';
export const RUT_CLIENTE_VP = '52525252-3';
export const RUT_DUENA_VP = '51515151-6';
export const RUT_CONDUCTOR_VP = '50505050-9';
export const RUT_DUENA_CLIENTE_VP = '49494949-0';
/** El formulario pide el id de la empresa generadora: la prueba escribe este. */
export const ID_CLIENTE_VP = '5e2e0000-0000-4000-8000-000000000052';
export const PATENTE_VP = 'VPE001';
const CODIGO_HISTORIAL = 'VPE-HIST01';
const CLAVE_DUENA = '482913';
const CLAVE_CONDUCTOR = '135790';

const logger = createLogger({
  service: 'seed-viaje-propio-e2e',
  version: '0.0.0-e2e',
  level: 'info',
  pretty: true,
});

function emailSintetico(rut: string): string {
  return `users+${rut.replace(/[^0-9kK]/g, '').toLowerCase()}@boosterchile.invalid`;
}

async function upsertFirebase(uid: string, email: string, displayName: string): Promise<void> {
  const { getAuth } = await import('firebase-admin/auth');
  const auth = getAuth();
  try {
    await auth.getUser(uid);
  } catch (err) {
    if ((err as { code?: string }).code !== 'auth/user-not-found') {
      throw err;
    }
    await auth.createUser({ uid, email, displayName });
  }
}

async function limpiarRateLimitsLogin(): Promise<void> {
  const redis = new Redis({
    host: process.env.REDIS_HOST ?? '127.0.0.1',
    port: Number(process.env.REDIS_PORT ?? 6379),
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });
  await redis.connect();
  try {
    const claves = await redis.keys('rl:login-rut:*');
    if (claves.length > 0) {
      await redis.del(...claves);
    }
  } finally {
    redis.disconnect();
  }
}

async function main(): Promise<void> {
  const databaseUrl = requireSafeDatabaseUrl(
    process.env.DATABASE_URL ?? process.env.TEST_DATABASE_URL,
  );
  const { initializeApp } = await import('firebase-admin/app');
  initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID ?? 'booster-ai-dev' });
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    const plan = (await db.select({ id: plans.id }).from(plans).limit(1))[0];
    if (!plan) {
      throw new Error('sin planes seedeados; la migración 0002 debería haberlos creado');
    }
    const planId: string = plan.id;

    async function upsertEmpresa(opts: {
      id?: string;
      rut: string;
      razonSocial: string;
      transportista: boolean;
    }): Promise<string> {
      const datos = {
        status: 'activa' as const,
        isTransportista: opts.transportista,
        isGeneradorCarga: !opts.transportista,
        // La huella y el certificado del viaje dependen de la medición.
        carbonMeasurementEnabled: true,
      };
      const found = (
        await db.select({ id: empresas.id }).from(empresas).where(eq(empresas.rut, opts.rut))
      )[0];
      if (found) {
        await db.update(empresas).set(datos).where(eq(empresas.id, found.id));
        return found.id;
      }
      const id = (
        await db
          .insert(empresas)
          .values({
            ...datos,
            ...(opts.id ? { id: opts.id } : {}),
            planId,
            legalName: opts.razonSocial,
            rut: opts.rut,
            contactEmail: `${opts.rut.toLowerCase()}@boosterchile.invalid`,
            contactPhone: '+56911111111',
            addressStreet: 'Calle E2E 7',
            addressCity: 'Santiago',
            addressRegion: 'RM',
          })
          .returning({ id: empresas.id })
      )[0]?.id;
      if (!id) {
        throw new Error(`no se insertó la empresa ${opts.rut}`);
      }
      return id;
    }

    async function upsertPersona(opts: {
      rut: string;
      nombre: string;
      clave: string;
      empresaId: string;
      rol: 'dueno' | 'conductor';
    }): Promise<string> {
      const uid = `e2e-vp-${opts.rut}`;
      const email = emailSintetico(opts.rut);
      await upsertFirebase(uid, email, opts.nombre);
      const datos = {
        firebaseUid: uid,
        email,
        claveNumericaHash: hashClaveNumerica(opts.clave),
        status: 'activo' as const,
      };
      let userId = (await db.select({ id: users.id }).from(users).where(eq(users.rut, opts.rut)))[0]
        ?.id;
      if (userId) {
        await db.update(users).set(datos).where(eq(users.id, userId));
      } else {
        userId = (
          await db
            .insert(users)
            .values({ ...datos, fullName: opts.nombre, phone: '+56922222222', rut: opts.rut })
            .returning({ id: users.id })
        )[0]?.id;
      }
      if (!userId) {
        throw new Error(`no se insertó el usuario ${opts.rut}`);
      }
      await db.delete(memberships).where(eq(memberships.userId, userId));
      await db.insert(memberships).values({
        userId,
        empresaId: opts.empresaId,
        role: opts.rol,
        status: 'activa',
        joinedAt: new Date(),
      });
      return userId;
    }

    const transportistaId = await upsertEmpresa({
      rut: RUT_TRANSPORTISTA_VP,
      razonSocial: 'Transportes Viaje Propio E2E SpA',
      transportista: true,
    });
    const clienteId = await upsertEmpresa({
      id: ID_CLIENTE_VP,
      rut: RUT_CLIENTE_VP,
      razonSocial: 'Cliente Registrado E2E SpA',
      transportista: false,
    });
    if (clienteId !== ID_CLIENTE_VP) {
      throw new Error(
        `la empresa ${RUT_CLIENTE_VP} ya existía con otro id (${clienteId}); la prueba escribe ${ID_CLIENTE_VP}`,
      );
    }

    await upsertPersona({
      rut: RUT_DUENA_VP,
      nombre: 'Dueña Viaje Propio E2E',
      clave: CLAVE_DUENA,
      empresaId: transportistaId,
      rol: 'dueno',
    });
    await upsertPersona({
      rut: RUT_DUENA_CLIENTE_VP,
      nombre: 'Dueña Cliente Registrado E2E',
      clave: CLAVE_DUENA,
      empresaId: clienteId,
      rol: 'dueno',
    });
    const conductorUserId = await upsertPersona({
      rut: RUT_CONDUCTOR_VP,
      nombre: 'Conductor Viaje Propio E2E',
      clave: CLAVE_CONDUCTOR,
      empresaId: transportistaId,
      rol: 'conductor',
    });

    // La ficha del conductor, como la deja `POST /conductores` con la cuenta
    // activada. Sin ella no se le puede asignar un viaje.
    const ficha = {
      empresaId: transportistaId,
      licenseClass: 'A5' as const,
      licenseNumber: `E2E-${RUT_CONDUCTOR_VP}`,
      licenseExpiry: '2099-01-01',
      isExtranjero: false,
      driverStatus: 'activo' as const,
      deletedAt: null,
    };
    const fichaExistente = (
      await db
        .select({ id: conductores.id })
        .from(conductores)
        .where(eq(conductores.userId, conductorUserId))
    )[0];
    if (fichaExistente) {
      await db.update(conductores).set(ficha).where(eq(conductores.id, fichaExistente.id));
    } else {
      await db.insert(conductores).values({ ...ficha, userId: conductorUserId });
    }

    const camion = (
      await db.select({ id: vehicles.id }).from(vehicles).where(eq(vehicles.plate, PATENTE_VP))
    )[0];
    if (camion) {
      await db
        .update(vehicles)
        .set({ empresaId: transportistaId, vehicleStatus: 'activo' })
        .where(eq(vehicles.id, camion.id));
    } else {
      await db.insert(vehicles).values({
        empresaId: transportistaId,
        plate: PATENTE_VP,
        vehicleType: 'camion_pesado',
        capacityKg: 20_000,
        fuelType: 'diesel',
        unitCategory: 'motriz',
        unitType: 'camion_rigido',
        vehicleStatus: 'activo',
      });
    }

    // Vínculo comercial: `POST /viajes-propios` solo acepta un generador con
    // el que la transportista ya tuvo una asignación. Un viaje entregado de
    // antes, del cliente con esta transportista.
    let viajeHistorialId = (
      await db.select({ id: trips.id }).from(trips).where(eq(trips.trackingCode, CODIGO_HISTORIAL))
    )[0]?.id;
    if (!viajeHistorialId) {
      viajeHistorialId = (
        await db
          .insert(trips)
          .values({
            trackingCode: CODIGO_HISTORIAL,
            generadorCargaEmpresaId: clienteId,
            originAddressRaw: 'Av. Origen 100, Santiago',
            destinationAddressRaw: 'Av. Destino 200, Valparaíso',
            cargoType: 'carga_seca',
            pickupDateRaw: '2026-11-20',
            status: 'entregado',
          })
          .returning({ id: trips.id })
      )[0]?.id;
      if (!viajeHistorialId) {
        throw new Error('no se insertó el viaje del historial');
      }
      await db.insert(assignments).values({
        tripId: viajeHistorialId,
        offerId: null,
        empresaId: transportistaId,
        vehicleId: null,
        status: 'entregado',
        agreedPriceClp: 150_000,
        deliveredAt: new Date('2026-11-21T12:00:00.000Z'),
        publicTrackingToken: randomUUID(),
      });
    }

    // Viajes abiertos de una corrida anterior: el conductor vería dos.
    const abiertos = await db
      .select({ id: assignments.id, tripId: assignments.tripId })
      .from(assignments)
      .where(
        and(
          eq(assignments.empresaId, transportistaId),
          inArray(assignments.status, [...ACTIVE_ASSIGNMENT_STATUSES]),
        ),
      );
    if (abiertos.length > 0) {
      await db
        .update(assignments)
        .set(leftoverCancellationPatch(new Date()))
        .where(
          inArray(
            assignments.id,
            abiertos.map((a) => a.id),
          ),
        );
      await db
        .update(trips)
        .set({ status: 'cancelado' })
        .where(
          inArray(
            trips.id,
            abiertos.map((a) => a.tripId),
          ),
        );
    }

    await limpiarRateLimitsLogin();
    logger.info(
      {
        transportista: RUT_TRANSPORTISTA_VP,
        cliente: RUT_CLIENTE_VP,
        cancelados: abiertos.length,
      },
      'seed viaje-propio listo',
    );
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  logger.error({ err }, 'seed viaje-propio falló');
  process.exit(1);
});
