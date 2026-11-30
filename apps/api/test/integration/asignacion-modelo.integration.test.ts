import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * Migración 0097 contra Postgres real (`.specs/asignacion-el-generador-elige`
 * §4.1, frente 2): el modelo existe, las cargas nacen en `automatica` y las
 * restricciones rechazan lo que no corresponde.
 */
describe('integration: modelo de la asignación en que el generador elige (0097)', () => {
  let handle: TestDbHandle;
  beforeAll(() => {
    handle = createTestDb();
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  const valoresEnum = async (tipo: string) =>
    (
      await handle.db.execute<{ v: string }>(
        sql`SELECT unnest(enum_range(NULL::${sql.raw(tipo)}))::text AS v`,
      )
    ).rows.map((r) => r.v);

  const viajeBase = () => ({
    trackingCode: `AS${randomUUID().replace(/-/g, '').slice(0, 9).toUpperCase()}`,
    originAddressRaw: 'A',
    destinationAddressRaw: 'B',
    cargoType: 'carga_seca' as const,
    cargoWeightKg: 1000,
    pickupDateRaw: '2026-12-10',
  });

  test('estado_viaje tiene esperando_eleccion después de ofertas_enviadas, y estado_oferta los tres nuevos', async () => {
    const viaje = await valoresEnum('estado_viaje');
    expect(viaje).toEqual([...schema.tripStatusEnum.enumValues]);
    expect(viaje.indexOf('esperando_eleccion')).toBe(viaje.indexOf('ofertas_enviadas') + 1);
    expect(await valoresEnum('estado_oferta')).toEqual([...schema.offerStatusEnum.enumValues]);
  });

  test('una carga nace en automática, sin plazo, invitados, tope ni invitado', async () => {
    const [v] = await handle.db.insert(schema.trips).values(viajeBase()).returning();
    expect(v).toMatchObject({
      formaAsignacion: 'automatica',
      plazoEleccionHasta: null,
      invitadosMax: null,
      precioMaximoClp: null,
      transportistaInvitadoEmpresaId: null,
      formaSiNoAcepta: null,
    });
  });

  test('guarda una carga con «Pido ofertas», plazo, invitados y tope, y pasa a esperando_eleccion', async () => {
    const plazo = new Date('2026-12-09T15:00:00.000Z');
    const [v] = await handle.db
      .insert(schema.trips)
      .values({
        ...viajeBase(),
        formaAsignacion: 'pido_ofertas',
        plazoEleccionHasta: plazo,
        invitadosMax: 8,
        precioMaximoClp: 250_000,
        status: 'ofertas_enviadas',
      })
      .returning();
    if (!v) {
      throw new Error('fixture: viaje no creado');
    }
    const [despues] = await handle.db
      .update(schema.trips)
      .set({ status: 'esperando_eleccion' })
      .where(eq(schema.trips.id, v.id))
      .returning();
    expect(despues).toMatchObject({
      formaAsignacion: 'pido_ofertas',
      plazoEleccionHasta: plazo,
      invitadosMax: 8,
      precioMaximoClp: 250_000,
      status: 'esperando_eleccion',
    });
  });

  test('las restricciones rechazan una forma desconocida, cero invitados, tope cero y directa → directa', async () => {
    const insertar = (extra: Record<string, unknown>) =>
      handle.db.insert(schema.trips).values({ ...viajeBase(), ...extra } as never);
    await expect(insertar({ formaAsignacion: 'subasta' })).rejects.toThrow();
    await expect(insertar({ invitadosMax: 0 })).rejects.toThrow();
    await expect(insertar({ precioMaximoClp: 0 })).rejects.toThrow();
    await expect(
      insertar({ formaAsignacion: 'directa', formaSiNoAcepta: 'directa' }),
    ).rejects.toThrow();
    await insertar({ formaAsignacion: 'directa', formaSiNoAcepta: 'elijo_yo' });
  });

  test('empresas.spot_suspendida_hasta y desistimientos_transportista existen con sus restricciones', async () => {
    const columnas = await handle.db.execute<{ column_name: string; is_nullable: string }>(sql`
      SELECT column_name, is_nullable FROM information_schema.columns
      WHERE (table_name = 'empresas' AND column_name = 'spot_suspendida_hasta')
         OR table_name = 'desistimientos_transportista'
      ORDER BY column_name`);
    const nombres = columnas.rows.map((c) => c.column_name);
    expect(nombres).toEqual(
      expect.arrayContaining([
        'spot_suspendida_hasta',
        'asignacion_id',
        'viaje_id',
        'empresa_id',
        'desistido_en',
        'tardio',
        'no_presentacion',
        'causa',
        'resolucion',
      ]),
    );
    const restricciones = await handle.db.execute<{ conname: string }>(sql`
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'desistimientos_transportista'::regclass AND contype = 'c'`);
    expect(restricciones.rows.map((r) => r.conname).sort()).toEqual([
      'chk_desistimientos_causa',
      'chk_desistimientos_resolucion',
    ]);
  });
});
