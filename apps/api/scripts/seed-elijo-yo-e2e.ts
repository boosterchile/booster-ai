/**
 * Siembra de la prueba «Elijo yo» (`.specs/asignacion-el-generador-elige`,
 * criterio 12). Una generadora y dos transportistas que el matching invita a
 * una carga que se retira en la región de Coquimbo:
 *
 *   Generadora Elijo Yo E2E SpA     59595959-4   dueña    56565656-2
 *   Transportes Elijo Uno E2E SpA   58585858-7   dueño    55555555-5   camión de 12 t
 *   Transportes Elijo Dos E2E SpA   57575757-K   dueña    54545454-8   camión de 20 t
 *   Clave de las tres personas: 482913
 *
 * La carga no se siembra: la publica el generador desde el formulario, con la
 * forma «Elijo yo». Cada transportista tiene una zona de recogida en la región
 * IV y un camión activo; el de «Uno» se ajusta mejor a una carga de 10 t, así
 * que el matching lo ordena primero.
 *
 * Deja además un viaje ya entregado por «Uno» para la generadora: así es un
 * transportista conocido y se le puede invitar en la forma «Directa».
 *
 * Idempotente: las cargas de la generadora de una corrida anterior quedan
 * canceladas y las ofertas de los dos transportistas, vencidas.
 *
 * Requiere DATABASE_URL, Redis y el emulador de Auth.
 * Uso: pnpm --filter @booster-ai/api seed:elijo-yo-e2e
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
  empresas,
  memberships,
  offers,
  plans,
  trips,
  users,
  vehicles,
  zones,
} from '../src/db/schema.js';
import { hashClaveNumerica } from '../src/services/clave-numerica.js';
import { requireSafeDatabaseUrl } from './seed-conductor-e2e-cleanup.js';

const CLAVE = '482913';
const REGION = 'IV';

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
    camion: { patente: 'E2EEY1', capacidadKg: 12_000 },
  },
  {
    rut: '57575757-K',
    nombre: 'Transportes Elijo Dos E2E SpA',
    persona: { rut: '54545454-8', nombre: 'Dueña Elijo Dos E2E', telefono: '+56955555553' },
    camion: { patente: 'E2EEY2', capacidadKg: 20_000 },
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

/** Lo que el matching exige para invitar: zona de recogida y un camión activo con capacidad. */
async function zonaYCamion(
  db: Db,
  empresaId: string,
  camion: { patente: string; capacidadKg: number },
): Promise<void> {
  const zona = (
    await db
      .select({ id: zones.id })
      .from(zones)
      .where(and(eq(zones.empresaId, empresaId), eq(zones.regionCode, REGION)))
      .limit(1)
  )[0];
  if (zona) {
    await db.update(zones).set({ zoneType: 'ambos', isActive: true }).where(eq(zones.id, zona.id));
  } else {
    await db
      .insert(zones)
      .values({ empresaId, regionCode: REGION, zoneType: 'ambos', isActive: true });
  }
  const vehiculo = (
    await db
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(eq(vehicles.plate, camion.patente))
      .limit(1)
  )[0];
  if (vehiculo) {
    await db
      .update(vehicles)
      .set({ empresaId, vehicleStatus: 'activo', capacityKg: camion.capacidadKg })
      .where(eq(vehicles.id, vehiculo.id));
  } else {
    await db.insert(vehicles).values({
      empresaId,
      plate: camion.patente,
      vehicleType: 'camion_pesado',
      capacityKg: camion.capacidadKg,
      fuelType: 'diesel',
      unitCategory: 'motriz',
      unitType: 'camion_rigido',
      vehicleStatus: 'activo',
    });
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

    const generadora = await empresaConDueno(db, plan.id, GENERADORA, true);
    const transportistas: string[] = [];
    for (const t of TRANSPORTISTAS) {
      const { empresaId } = await empresaConDueno(db, plan.id, t, false);
      await zonaYCamion(db, empresaId, t.camion);
      transportistas.push(empresaId);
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
      .where(inArray(offers.empresaId, transportistas));

    // Un viaje ya entregado por «Uno» para la generadora: lo deja como
    // transportista conocido, a quien puede invitar en la forma «Directa».
    const [uno] = transportistas;
    if (uno) {
      const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000);
      const [entregado] = await db
        .insert(trips)
        .values({
          trackingCode: `BOO-${randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`,
          generadorCargaEmpresaId: generadora.empresaId,
          createdByUserId: generadora.userId,
          originAddressRaw: 'Miraflores 475, Coquimbo',
          originRegionCode: REGION,
          destinationAddressRaw: 'Av. Balmaceda 1111, La Serena',
          destinationRegionCode: REGION,
          cargoType: 'carga_seca',
          cargoWeightKg: 8000,
          pickupDateRaw: 'elijo-yo-e2e-entregado',
          pickupWindowStart: hace(6),
          pickupWindowEnd: hace(6),
          proposedPriceClp: 150000,
          status: 'entregado',
        })
        .returning({ id: trips.id });
      if (!entregado) {
        throw new Error('no se insertó el viaje entregado de la prueba');
      }
      await db.insert(assignments).values({
        tripId: entregado.id,
        empresaId: uno,
        agreedPriceClp: 150000,
        status: 'entregado',
        acceptedAt: hace(7),
        pickedUpAt: hace(6),
        deliveredAt: hace(5),
      });
    }

    await limpiarRateLimitsLogin();
    logger.info({ transportistas: transportistas.length }, 'seed elijo-yo listo');
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  logger.error({ err }, 'seed elijo-yo falló');
  process.exit(1);
});
