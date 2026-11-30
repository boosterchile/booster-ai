/**
 * Siembra de la prueba «dos servicios, una aplicación»
 * (`.specs/frente5-dos-servicios`, criterio 4). Una persona dueña de tres
 * empresas, para cambiar entre ellas desde el menú de cuenta:
 *
 *   Flota Sola Dos Servicios E2E SpA        66666666-6  transportista sin Booster Spot
 *   Transportes Dos Servicios E2E SpA       65656565-9  transportista con servicio completo
 *   Generadora Dos Servicios E2E SpA        64646464-1  generadora de carga
 *
 *   Dueña  63636363-4 · clave 482913
 *
 * Idempotente. Requiere DATABASE_URL, Redis y el emulador de Auth.
 * Uso: pnpm --filter @booster-ai/api seed:dos-servicios-e2e
 */
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';

import { createLogger } from '@booster-ai/logger';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import pg from 'pg';
import * as schema from '../src/db/schema.js';
import { empresas, memberships, plans, users } from '../src/db/schema.js';
import { hashClaveNumerica } from '../src/services/clave-numerica.js';
import { requireSafeDatabaseUrl } from './seed-conductor-e2e-cleanup.js';

export const RUT_DUENA_DS = '63636363-4';
const CLAVE = '482913';
const EMPRESAS = [
  {
    rut: '66666666-6',
    nombre: 'Flota Sola Dos Servicios E2E SpA',
    transportista: true,
    generador: false,
    recibeOfertas: false,
  },
  {
    rut: '65656565-9',
    nombre: 'Transportes Dos Servicios E2E SpA',
    transportista: true,
    generador: false,
    recibeOfertas: true,
  },
  {
    rut: '64646464-1',
    nombre: 'Generadora Dos Servicios E2E SpA',
    transportista: false,
    generador: true,
    recibeOfertas: true,
  },
] as const;

const logger = createLogger({
  service: 'seed-dos-servicios-e2e',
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

    const uid = `e2e-ds-${RUT_DUENA_DS}`;
    const email = 'users+636363634@boosterchile.invalid';
    const nombre = 'Dueña Dos Servicios E2E';
    await upsertFirebase(uid, email, nombre);
    const datosUsuario = {
      firebaseUid: uid,
      email,
      claveNumericaHash: hashClaveNumerica(CLAVE),
      status: 'activo' as const,
    };
    let duenaId = (
      await db.select({ id: users.id }).from(users).where(eq(users.rut, RUT_DUENA_DS))
    )[0]?.id;
    if (duenaId) {
      await db.update(users).set(datosUsuario).where(eq(users.id, duenaId));
    } else {
      duenaId = (
        await db
          .insert(users)
          .values({ ...datosUsuario, fullName: nombre, phone: '+56933333333', rut: RUT_DUENA_DS })
          .returning({ id: users.id })
      )[0]?.id;
    }
    if (!duenaId) {
      throw new Error('no se insertó la dueña de la prueba');
    }

    await db.delete(memberships).where(eq(memberships.userId, duenaId));
    for (const e of EMPRESAS) {
      const datos = {
        status: 'activa' as const,
        isTransportista: e.transportista,
        isGeneradorCarga: e.generador,
        recibeOfertasCarga: e.recibeOfertas,
      };
      let empresaId = (
        await db.select({ id: empresas.id }).from(empresas).where(eq(empresas.rut, e.rut))
      )[0]?.id;
      if (empresaId) {
        await db.update(empresas).set(datos).where(eq(empresas.id, empresaId));
      } else {
        empresaId = (
          await db
            .insert(empresas)
            .values({
              ...datos,
              planId: plan.id,
              legalName: e.nombre,
              rut: e.rut,
              contactEmail: `${e.rut}@boosterchile.invalid`,
              contactPhone: '+56911111111',
              addressStreet: 'Calle E2E 5',
              addressCity: 'Santiago',
              addressRegion: 'RM',
            })
            .returning({ id: empresas.id })
        )[0]?.id;
      }
      if (!empresaId) {
        throw new Error(`no se pudo crear la empresa ${e.rut}`);
      }
      await db.insert(memberships).values({
        userId: duenaId,
        empresaId,
        role: 'dueno',
        status: 'activa',
        joinedAt: new Date(),
      });
    }

    await limpiarRateLimitsLogin();
    logger.info({ duena: RUT_DUENA_DS, empresas: EMPRESAS.length }, 'seed dos-servicios listo');
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  logger.error({ err }, 'seed dos-servicios falló');
  process.exit(1);
});
