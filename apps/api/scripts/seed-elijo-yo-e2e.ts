/**
 * Siembra de la prueba «Elijo yo» (`.specs/asignacion-el-generador-elige`,
 * criterio 12). Una generadora, dos transportistas y una carga con forma
 * `elijo_yo` ya ofrecida a las dos:
 *
 *   Generadora Elijo Yo E2E SpA     59595959-4   dueña    56565656-2
 *   Transportes Elijo Uno E2E SpA   58585858-7   dueño    55555555-5
 *   Transportes Elijo Dos E2E SpA   57575757-K   dueña    54545454-8
 *   Clave de las tres personas: 482913
 *
 * La carga se siembra ya publicada porque la forma «Elijo yo» está apagada por
 * defecto en el api (`ASIGNACION_FORMAS_ACTIVAS`): publicar con esa forma se
 * prueba en las pruebas del api y del formulario.
 *
 * Idempotente: las cargas de la generadora de una corrida anterior quedan
 * canceladas y sus ofertas vencidas. Cada corrida crea una carga nueva e
 * imprime su código en la última línea: `SEED_ELIJO_YO {"codigo":"…"}`.
 *
 * Requiere DATABASE_URL, Redis y el emulador de Auth.
 * Uso: pnpm --filter @booster-ai/api seed:elijo-yo-e2e
 */
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';

import { randomUUID } from 'node:crypto';
import { createLogger } from '@booster-ai/logger';
import { eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import pg from 'pg';
import * as schema from '../src/db/schema.js';
import { empresas, memberships, offers, plans, trips, users } from '../src/db/schema.js';
import { hashClaveNumerica } from '../src/services/clave-numerica.js';
import { requireSafeDatabaseUrl } from './seed-conductor-e2e-cleanup.js';

const CLAVE = '482913';
const HORA = 3_600_000;

const GENERADORA = {
  rut: '59595959-4',
  nombre: 'Generadora Elijo Yo E2E SpA',
  persona: { rut: '56565656-2', nombre: 'Paula Elijo Yo E2E', telefono: '+56955555551' },
};
const TRANSPORTISTAS = [
  {
    rut: '58585858-7',
    nombre: 'Transportes Elijo Uno E2E SpA',
    persona: { rut: '55555555-5', nombre: 'Dueño Elijo Uno E2E', telefono: '+56955555552' },
    puntaje: 900,
  },
  {
    rut: '57575757-K',
    nombre: 'Transportes Elijo Dos E2E SpA',
    persona: { rut: '54545454-8', nombre: 'Dueña Elijo Dos E2E', telefono: '+56955555553' },
    puntaje: 700,
  },
] as const;

const logger = createLogger({
  service: 'seed-elijo-yo-e2e',
  version: '0.0.0-e2e',
  level: 'info',
  pretty: true,
});

type Db = ReturnType<typeof drizzle<typeof schema>>;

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

/** Empresa por RUT con su única persona como dueña. Devuelve los dos ids. */
async function empresaConDueno(
  db: Db,
  planId: string,
  e: {
    rut: string;
    nombre: string;
    persona: { rut: string; nombre: string; telefono: string };
  },
  generadora: boolean,
): Promise<{ empresaId: string; userId: string }> {
  const digitos = e.persona.rut.replace(/[^0-9kK]/g, '').toLowerCase();
  const uid = `e2e-ey-${e.persona.rut}`;
  const email = `users+${digitos}@boosterchile.invalid`;
  await upsertFirebase(uid, email, e.persona.nombre);
  const datosUsuario = {
    firebaseUid: uid,
    email,
    claveNumericaHash: hashClaveNumerica(CLAVE),
    status: 'activo' as const,
  };
  let userId = (
    await db.select({ id: users.id }).from(users).where(eq(users.rut, e.persona.rut))
  )[0]?.id;
  if (userId) {
    await db.update(users).set(datosUsuario).where(eq(users.id, userId));
  } else {
    userId = (
      await db
        .insert(users)
        .values({
          ...datosUsuario,
          fullName: e.persona.nombre,
          phone: e.persona.telefono,
          rut: e.persona.rut,
        })
        .returning({ id: users.id })
    )[0]?.id;
  }
  if (!userId) {
    throw new Error(`no se insertó la persona ${e.persona.rut}`);
  }

  const datosEmpresa = {
    status: 'activa' as const,
    isTransportista: !generadora,
    isGeneradorCarga: generadora,
    recibeOfertasCarga: true,
  };
  let empresaId = (
    await db.select({ id: empresas.id }).from(empresas).where(eq(empresas.rut, e.rut))
  )[0]?.id;
  if (empresaId) {
    await db.update(empresas).set(datosEmpresa).where(eq(empresas.id, empresaId));
  } else {
    empresaId = (
      await db
        .insert(empresas)
        .values({
          ...datosEmpresa,
          planId,
          legalName: e.nombre,
          rut: e.rut,
          contactEmail: `${e.rut}@boosterchile.invalid`,
          contactPhone: '+56911111111',
          addressStreet: 'Calle E2E 9',
          addressCity: 'Coquimbo',
          addressRegion: 'IV',
        })
        .returning({ id: empresas.id })
    )[0]?.id;
  }
  if (!empresaId) {
    throw new Error(`no se pudo crear la empresa ${e.rut}`);
  }

  await db.delete(memberships).where(eq(memberships.userId, userId));
  await db.insert(memberships).values({
    userId,
    empresaId,
    role: 'dueno',
    status: 'activa',
    joinedAt: new Date(),
  });
  return { empresaId, userId };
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

    const generadora = await empresaConDueno(db, plan.id, GENERADORA, true);
    const transportistas: Array<{ empresaId: string; userId: string; puntaje: number }> = [];
    for (const t of TRANSPORTISTAS) {
      transportistas.push({
        ...(await empresaConDueno(db, plan.id, t, false)),
        puntaje: t.puntaje,
      });
    }

    // Lo de una corrida anterior queda fuera de juego: cargas canceladas y
    // ofertas vencidas, para que cada transportista vea una sola invitación.
    await db
      .update(trips)
      .set({ status: 'cancelado' })
      .where(eq(trips.generadorCargaEmpresaId, generadora.empresaId));
    await db
      .update(offers)
      .set({ status: 'expirada', postulacionViva: false })
      .where(
        inArray(
          offers.empresaId,
          transportistas.map((t) => t.empresaId),
        ),
      );

    const ahora = Date.now();
    const plazo = new Date(ahora + 24 * HORA);
    const codigo = `BOO-${randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
    const [carga] = await db
      .insert(trips)
      .values({
        trackingCode: codigo,
        generadorCargaEmpresaId: generadora.empresaId,
        createdByUserId: generadora.userId,
        originAddressRaw: 'Miraflores 475, Coquimbo',
        originRegionCode: 'IV',
        originComunaCode: '04102',
        destinationAddressRaw: 'Av. Balmaceda 1111, La Serena',
        destinationRegionCode: 'IV',
        destinationComunaCode: '04101',
        cargoType: 'carga_seca',
        cargoWeightKg: 10000,
        pickupDateRaw: 'elijo-yo-e2e',
        pickupWindowStart: new Date(ahora + 72 * HORA),
        pickupWindowEnd: new Date(ahora + 76 * HORA),
        proposedPriceClp: 180000,
        formaAsignacion: 'elijo_yo',
        plazoEleccionHasta: plazo,
        invitadosMax: 5,
        status: 'ofertas_enviadas',
      })
      .returning({ id: trips.id });
    if (!carga) {
      throw new Error('no se insertó la carga de la prueba');
    }
    await db.insert(offers).values(
      transportistas.map((t) => ({
        tripId: carga.id,
        empresaId: t.empresaId,
        score: t.puntaje,
        proposedPriceClp: 180000,
        expiresAt: plazo,
      })),
    );

    await limpiarRateLimitsLogin();
    logger.info({ carga: codigo, transportistas: transportistas.length }, 'seed elijo-yo listo');
    process.stdout.write(`\nSEED_ELIJO_YO ${JSON.stringify({ codigo })}\n`);
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  logger.error({ err }, 'seed elijo-yo falló');
  process.exit(1);
});
