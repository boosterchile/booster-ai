/**
 * Siembra de la prueba «del alta al primer viaje»
 * (`.specs/frente4-alta-primer-viaje`, criterio 1). La prueba crea todo lo
 * demás por la interfaz (la solicitud, la empresa, el camión, el conductor y
 * el viaje), con RUT y correos nuevos en cada corrida. Esta siembra deja solo
 * lo que la interfaz no puede crear:
 *
 *   Admin de plataforma   68686868-0 · correo admin-alta@booster-e2e.test
 *                         clave Firebase E2eAlta99 (ADR-093: login Booster con
 *                         correo y clave). Marcada como personal de Booster
 *                         (`es_admin_plataforma`) y activa, con un correo real:
 *                         así recibe el aviso de solicitud nueva. El admin de
 *                         la lista de respaldo del E2E tiene un correo de
 *                         relleno (`@boosterchile.invalid`), que no recibe.
 *
 * Limpia además los límites de intentos que la prueba usa (solicitud, login,
 * activación y código nuevo), para que un reintento no choque con un 429.
 *
 * Idempotente. Requiere DATABASE_URL, Redis y el emulador de Auth.
 * Uso: pnpm --filter @booster-ai/api seed:alta-e2e
 */
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';

import { createLogger } from '@booster-ai/logger';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import pg from 'pg';
import * as schema from '../src/db/schema.js';
import { memberships, users } from '../src/db/schema.js';
import { requireSafeDatabaseUrl } from './seed-conductor-e2e-cleanup.js';

export const RUT_ADMIN_ALTA = '68686868-0';
export const EMAIL_ADMIN_ALTA = 'admin-alta@booster-e2e.test';
export const CLAVE_FIREBASE_ADMIN_ALTA = 'E2eAlta99';
const UID_ADMIN_ALTA = `e2e-admin-alta-${RUT_ADMIN_ALTA}`;

const logger = createLogger({
  service: 'seed-alta-e2e',
  version: '0.0.0-e2e',
  level: 'info',
  pretty: true,
});

async function upsertFirebaseAdmin(): Promise<void> {
  const { getAuth } = await import('firebase-admin/auth');
  const auth = getAuth();
  const datos = {
    email: EMAIL_ADMIN_ALTA,
    displayName: 'Admin Alta E2E',
    password: CLAVE_FIREBASE_ADMIN_ALTA,
    emailVerified: true,
    disabled: false,
  };
  try {
    await auth.getUser(UID_ADMIN_ALTA);
    await auth.updateUser(UID_ADMIN_ALTA, datos);
  } catch (err) {
    if ((err as { code?: string }).code !== 'auth/user-not-found') {
      throw err;
    }
    await auth.createUser({ uid: UID_ADMIN_ALTA, ...datos });
  }
}

async function limpiarRateLimits(): Promise<number> {
  const redis = new Redis({
    host: process.env.REDIS_HOST ?? '127.0.0.1',
    port: Number(process.env.REDIS_PORT ?? 6379),
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });
  await redis.connect();
  try {
    let borradas = 0;
    for (const patron of [
      'rl:signup-request:*',
      'rl:login-rut:*',
      'rl:activar-cuenta:*',
      'rl:activar-cuenta-rut:*',
      'rl:activar-codigo-nuevo*',
      'rl:driver-activate*',
    ]) {
      const claves = await redis.keys(patron);
      if (claves.length > 0) {
        borradas += await redis.del(...claves);
      }
    }
    return borradas;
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
    await upsertFirebaseAdmin();
    const datos = {
      firebaseUid: UID_ADMIN_ALTA,
      email: EMAIL_ADMIN_ALTA,
      fullName: 'Admin Alta E2E',
      status: 'activo' as const,
      isPlatformAdmin: true,
      // ADR-102: el admin del E2E gestiona al personal.
      rolPersonalBooster: 'administrador' as const,
    };
    const found = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.rut, RUT_ADMIN_ALTA))
      .limit(1);
    let adminId = found[0]?.id;
    if (adminId) {
      await db.update(users).set(datos).where(eq(users.id, adminId));
    } else {
      const inserted = await db
        .insert(users)
        .values({ ...datos, rut: RUT_ADMIN_ALTA, phone: '+56933333333' })
        .returning({ id: users.id });
      adminId = inserted[0]?.id;
    }
    if (!adminId) {
      throw new Error('no se pudo dejar al admin de la prueba');
    }
    // El personal de Booster no pertenece a ninguna empresa.
    await db.delete(memberships).where(eq(memberships.userId, adminId));

    const borradas = await limpiarRateLimits();
    logger.info({ admin: RUT_ADMIN_ALTA, borradas }, 'seed alta E2E listo');
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  logger.error({ err }, 'seed alta E2E falló');
  process.exit(1);
});
