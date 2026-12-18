import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * `.specs/vin-ficha-camion/spec.md` §10, criterios 9 a 11: la migración que
 * carga el VIN de siete camiones de la flota.
 *
 * globalSetup aplica las migraciones sobre una base vacía, así que los
 * `UPDATE` no encontraron filas. Acá se crean los vehículos y se ejecuta el
 * texto de cada sentencia, leído del archivo `.sql`.
 */
const UP = readFileSync(
  new URL('../../drizzle/0107_vehiculos_vin_flota.sql', import.meta.url),
  'utf8',
);
const DOWN = readFileSync(
  new URL('../../drizzle/down/0107_vehiculos_vin_flota.down.sql', import.meta.url),
  'utf8',
);

/** Patente → VIN, copiados del mensaje del PO del 2026-12-18, no del `.sql`. */
const CARGA: Record<string, string> = {
  RCPC20: '1M1AN4HYXNM003236',
  JLKT54: '1M1AW07Y4HM081099',
  KZXB64: '9BSR6X200K3941966',
  KZBB26: '9BSR6X200K3942041',
  PLFL57: '9BSR6X200M3983906',
  VFZH68: '9BSR6X200S4103962',
  JWTH77: '1M1AW07Y0HM084792',
};
const OTRA_PATENTE = 'ZZVF01';
const OTRO_VIN = 'YS2R4X20005399401';
const PATENTES = [...Object.keys(CARGA), OTRA_PATENTE];

/** Las sentencias de un archivo, sin las líneas de comentario. */
function sentencias(sql: string, separador: string | RegExp): string[] {
  return sql
    .split(separador)
    .map((trozo) =>
      trozo
        .split('\n')
        .filter((linea) => !linea.trimStart().startsWith('--'))
        .join('\n')
        .trim(),
    )
    .filter((trozo) => trozo.length > 0);
}
const sentenciasUp = () => sentencias(UP, '--> statement-breakpoint');
const sentenciasDown = () => sentencias(DOWN, /;\s*$/m).map((s) => s.replace(/;$/, ''));

describe('integration: migración 0107 — VIN de la flota', () => {
  let handle: TestDbHandle;
  let empresaId: string;

  beforeAll(async () => {
    handle = createTestDb();
    const { db } = handle;
    const suffix = randomUUID().slice(0, 8);
    const [plan] = await db
      .insert(schema.plans)
      .values({
        slug: 'gratis',
        name: `Plan vin flota ${suffix}`,
        description: 'fixture',
        monthlyPriceClp: 0,
        features: {},
      })
      .onConflictDoNothing({ target: schema.plans.slug })
      .returning({ id: schema.plans.id });
    const planId =
      plan?.id ?? (await db.select({ id: schema.plans.id }).from(schema.plans).limit(1)).at(0)?.id;
    if (!planId) {
      throw new Error('fixture: plan no disponible');
    }
    const [empresa] = await db
      .insert(schema.empresas)
      .values({
        legalName: `Transportes VIN flota ${suffix}`,
        rut: rutAleatorio(),
        contactEmail: `vin-flota-${suffix}@empresa.invalid`,
        contactPhone: '+56911111111',
        addressStreet: 'Calle Falsa 123',
        addressCity: 'Santiago',
        addressRegion: 'RM',
        isTransportista: true,
        planId,
      })
      .returning({ id: schema.empresas.id });
    if (!empresa) {
      throw new Error('fixture: empresa no creada');
    }
    empresaId = empresa.id;
  });

  async function borrarVehiculos(): Promise<void> {
    await handle.db.delete(schema.vehicles).where(inArray(schema.vehicles.plate, PATENTES));
  }
  beforeEach(borrarVehiculos);
  afterAll(async () => {
    await borrarVehiculos();
    await handle.pool.end();
  });

  async function crear(vinPorPatente: Record<string, string | null>): Promise<void> {
    await handle.db.insert(schema.vehicles).values(
      Object.entries(vinPorPatente).map(([plate, vin]) => ({
        empresaId,
        plate,
        vin,
        vehicleType: 'camion_pesado' as const,
        capacityKg: 15000,
      })),
    );
  }
  async function leer(): Promise<Record<string, string | null>> {
    const filas = await handle.db
      .select({ plate: schema.vehicles.plate, vin: schema.vehicles.vin })
      .from(schema.vehicles)
      .where(inArray(schema.vehicles.plate, PATENTES));
    return Object.fromEntries(filas.map((f) => [f.plate, f.vin]));
  }
  async function correr(lista: string[]): Promise<number> {
    let filas = 0;
    for (const sentencia of lista) {
      filas += (await handle.pool.query(sentencia)).rowCount ?? 0;
    }
    return filas;
  }
  const sinVin = (patentes: string[]) => Object.fromEntries(patentes.map((p) => [p, null]));

  test('el archivo trae siete sentencias y todas son UPDATE de vehiculos', () => {
    const lista = sentenciasUp();
    expect(lista).toHaveLength(7);
    for (const sentencia of lista) {
      expect(sentencia).toMatch(/^UPDATE\s+vehiculos\b/i);
    }
  });

  test('criterio 9: escribe el VIN de cada patente, no toca otra y repetirla no cambia nada', async () => {
    await crear(sinVin(PATENTES));

    expect(await correr(sentenciasUp())).toBe(7);
    expect(await leer()).toEqual({ ...CARGA, [OTRA_PATENTE]: null });

    expect(await correr(sentenciasUp())).toBe(0);
    expect(await leer()).toEqual({ ...CARGA, [OTRA_PATENTE]: null });
  });

  test('criterio 9: sin esas patentes en la base no escribe nada', async () => {
    await crear({ [OTRA_PATENTE]: null });
    expect(await correr(sentenciasUp())).toBe(0);
    expect(await leer()).toEqual({ [OTRA_PATENTE]: null });
  });

  test('criterio 10: conserva un VIN ya escrito en la patente', async () => {
    await crear({ ...sinVin(Object.keys(CARGA)), PLFL57: OTRO_VIN });

    expect(await correr(sentenciasUp())).toBe(6);
    expect(await leer()).toEqual({ ...CARGA, PLFL57: OTRO_VIN });
  });

  test('criterio 10: si el VIN ya está en otro vehículo, no falla y no escribe', async () => {
    await crear({ ...sinVin(Object.keys(CARGA)), [OTRA_PATENTE]: CARGA.RCPC20 ?? null });

    expect(await correr(sentenciasUp())).toBe(6);
    expect(await leer()).toEqual({ ...CARGA, RCPC20: null, [OTRA_PATENTE]: CARGA.RCPC20 });
  });

  test('criterio 11: el reverso borra los VIN de la carga y no uno distinto', async () => {
    await crear({ ...CARGA, PLFL57: OTRO_VIN, [OTRA_PATENTE]: null });

    expect(await correr(sentenciasDown())).toBe(6);
    expect(await leer()).toEqual({
      ...sinVin(Object.keys(CARGA)),
      PLFL57: OTRO_VIN,
      [OTRA_PATENTE]: null,
    });
  });
});
