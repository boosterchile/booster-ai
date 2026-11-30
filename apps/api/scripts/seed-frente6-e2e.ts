/**
 * Siembra de la prueba «publicar y repetir»
 * (`.specs/frente6-publicar-repetir`, criterio 5). Una generadora con una
 * sucursal y una carga entregada hacia un destino:
 *
 *   Frutas Frente Seis E2E SpA   62626262-7   generadora de carga
 *   Dueña  60606060-2 · clave 482913
 *   Sucursal «Bodega Coquimbo» · Miraflores 475, Coquimbo
 *   Carga entregada BOO-F6E2E1 · Bodega Coquimbo → Av. Balmaceda 1111, La Serena
 *
 * Idempotente: las cargas que la prueba publicó en una corrida anterior quedan
 * canceladas, así los lugares usados parten siempre de la carga sembrada.
 * Requiere DATABASE_URL, Redis y el emulador de Auth.
 * Uso: pnpm --filter @booster-ai/api seed:frente6-e2e
 */
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';

import { createLogger } from '@booster-ai/logger';
import { and, eq, ne } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import pg from 'pg';
import * as schema from '../src/db/schema.js';
import { empresas, memberships, plans, sucursalesEmpresa, trips, users } from '../src/db/schema.js';
import { hashClaveNumerica } from '../src/services/clave-numerica.js';
import { requireSafeDatabaseUrl } from './seed-conductor-e2e-cleanup.js';

const RUT_EMPRESA = '62626262-7';
const NOMBRE_EMPRESA = 'Frutas Frente Seis E2E SpA';
const RUT_DUENA = '60606060-2';
const CLAVE = '482913';
const CODIGO_ENTREGADA = 'BOO-F6E2E1';

const SUCURSAL = {
  nombre: 'Bodega Coquimbo',
  addressStreet: 'Miraflores 475',
  addressCity: 'Coquimbo',
  addressRegion: 'IV',
  latitude: '-29.9533000',
  longitude: '-71.3436000',
  operatingHours: 'Lunes a sábado, 08:00 a 18:00',
  isActive: true,
  deletedAt: null,
};

const CARGA_ENTREGADA = {
  originAddressRaw: 'Miraflores 475, Coquimbo',
  originRegionCode: 'IV',
  originComunaCode: '04102',
  originLatitude: '-29.9533000',
  originLongitude: '-71.3436000',
  destinationAddressRaw: 'Av. Balmaceda 1111, La Serena',
  destinationRegionCode: 'IV',
  destinationComunaCode: '04101',
  destinationLatitude: '-29.9120000',
  destinationLongitude: '-71.2510000',
  cargoType: 'carga_seca' as const,
  cargoWeightKg: 10000,
  cargoDescription: 'Fruta en cajas',
  pickupDateRaw: '2026-11-24',
  pickupWindowStart: new Date('2026-11-24T18:00:00.000Z'),
  pickupWindowEnd: new Date('2026-11-24T20:00:00.000Z'),
  proposedPriceClp: 60000,
  consigneeName: 'Marta Rojas',
  notes: 'Andén 2',
  reference: 'PO-77',
  status: 'entregado' as const,
};

const logger = createLogger({
  service: 'seed-frente6-e2e',
  version: '0.0.0-e2e',
  level: 'info',
  pretty: true,
});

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

    const uid = `e2e-f6-${RUT_DUENA}`;
    const email = 'users+606060602@boosterchile.invalid';
    const nombre = 'Paula Frente Seis E2E';
    await upsertFirebase(uid, email, nombre);
    const datosUsuario = {
      firebaseUid: uid,
      email,
      claveNumericaHash: hashClaveNumerica(CLAVE),
      status: 'activo' as const,
    };
    let duenaId = (await db.select({ id: users.id }).from(users).where(eq(users.rut, RUT_DUENA)))[0]
      ?.id;
    if (duenaId) {
      await db.update(users).set(datosUsuario).where(eq(users.id, duenaId));
    } else {
      duenaId = (
        await db
          .insert(users)
          .values({ ...datosUsuario, fullName: nombre, phone: '+56944444444', rut: RUT_DUENA })
          .returning({ id: users.id })
      )[0]?.id;
    }
    if (!duenaId) {
      throw new Error('no se insertó la dueña de la prueba');
    }

    const datosEmpresa = {
      status: 'activa' as const,
      isTransportista: false,
      isGeneradorCarga: true,
    };
    let empresaId = (
      await db.select({ id: empresas.id }).from(empresas).where(eq(empresas.rut, RUT_EMPRESA))
    )[0]?.id;
    if (empresaId) {
      await db.update(empresas).set(datosEmpresa).where(eq(empresas.id, empresaId));
    } else {
      empresaId = (
        await db
          .insert(empresas)
          .values({
            ...datosEmpresa,
            planId: plan.id,
            legalName: NOMBRE_EMPRESA,
            rut: RUT_EMPRESA,
            contactEmail: `${RUT_EMPRESA}@boosterchile.invalid`,
            contactPhone: '+56911111111',
            addressStreet: 'Miraflores 475',
            addressCity: 'Coquimbo',
            addressRegion: 'IV',
          })
          .returning({ id: empresas.id })
      )[0]?.id;
    }
    if (!empresaId) {
      throw new Error('no se pudo crear la empresa de la prueba');
    }

    await db.delete(memberships).where(eq(memberships.userId, duenaId));
    await db.insert(memberships).values({
      userId: duenaId,
      empresaId,
      role: 'dueno',
      status: 'activa',
      joinedAt: new Date(),
    });

    // Una sola sucursal, siempre la misma.
    const sucursalId = (
      await db
        .select({ id: sucursalesEmpresa.id })
        .from(sucursalesEmpresa)
        .where(eq(sucursalesEmpresa.empresaId, empresaId))
        .limit(1)
    )[0]?.id;
    if (sucursalId) {
      await db.update(sucursalesEmpresa).set(SUCURSAL).where(eq(sucursalesEmpresa.id, sucursalId));
    } else {
      await db.insert(sucursalesEmpresa).values({ ...SUCURSAL, empresaId });
    }

    // Lo que publicó una corrida anterior deja de contar como lugar usado.
    await db
      .update(trips)
      .set({ status: 'cancelado' })
      .where(
        and(eq(trips.generadorCargaEmpresaId, empresaId), ne(trips.trackingCode, CODIGO_ENTREGADA)),
      );
    const datosCarga = {
      ...CARGA_ENTREGADA,
      generadorCargaEmpresaId: empresaId,
      createdByUserId: duenaId,
    };
    const cargaId = (
      await db.select({ id: trips.id }).from(trips).where(eq(trips.trackingCode, CODIGO_ENTREGADA))
    )[0]?.id;
    if (cargaId) {
      await db.update(trips).set(datosCarga).where(eq(trips.id, cargaId));
    } else {
      await db.insert(trips).values({ ...datosCarga, trackingCode: CODIGO_ENTREGADA });
    }

    await limpiarRateLimitsLogin();
    logger.info(
      { empresa: RUT_EMPRESA, duena: RUT_DUENA, carga: CODIGO_ENTREGADA },
      'seed frente6 listo',
    );
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  logger.error({ err }, 'seed frente6 falló');
  process.exit(1);
});
