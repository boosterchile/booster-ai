import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { resumenRetornosDelMes } from '../../src/services/resumen-retornos.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * `.specs/retornos-vacios`: la lectura de `GET /assignments/retornos-mes`
 * contra Postgres real. Comprueba lo que el doble de la base no puede: el
 * corte del mes en hora de Santiago, el filtro por empresa y qué asignaciones
 * entran. Cada prueba crea su propia empresa, así no se pisan.
 */
describe('integration: resumen de retornos del mes', () => {
  let handle: TestDbHandle;
  beforeAll(() => {
    handle = createTestDb();
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  // 20 de noviembre al mediodía de Santiago: las ventanas de 48 horas de las
  // entregas del día 10 ya cerraron.
  const AHORA = new Date('2026-11-20T15:00:00Z');
  const ENTREGA = new Date('2026-11-10T15:00:00Z');
  const horas = (h: number) => new Date(ENTREGA.getTime() + h * 3_600_000);

  function uno<T>(rows: T[]): T {
    const r = rows[0];
    if (!r) {
      throw new Error('fixture no creado');
    }
    return r;
  }

  async function empresaConCamiones(cuantos: number) {
    const { db } = handle;
    const suffix = randomUUID().slice(0, 8);
    const plan = uno(await db.select({ id: schema.plans.id }).from(schema.plans).limit(1));
    const empresa = uno(
      await db
        .insert(schema.empresas)
        .values({
          legalName: `Retornos ${suffix}`,
          rut: rutAleatorio(),
          contactEmail: `retornos-${suffix}@empresa.invalid`,
          contactPhone: '+56911111111',
          addressStreet: 'Calle 1',
          addressCity: 'Santiago',
          addressRegion: 'RM',
          isTransportista: true,
          status: 'activa',
          planId: plan.id,
        })
        .returning(),
    );
    const camiones: string[] = [];
    for (let i = 0; i < cuantos; i++) {
      const v = uno(
        await db
          .insert(schema.vehicles)
          .values({
            empresaId: empresa.id,
            plate: `R${i}${randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`,
            vehicleType: 'camion_mediano',
            capacityKg: 5000,
          })
          .returning(),
      );
      camiones.push(v.id);
    }
    return { empresaId: empresa.id, camiones };
  }

  /** Un viaje de Santiago (XIII) a Puerto Montt (X), salvo que se diga otra cosa. */
  async function viaje(opts: {
    empresaId: string;
    vehiculoId: string | null;
    entregadoEn?: Date | null;
    recogidoEn?: Date | null;
    ventanaRetiro?: Date | null;
    origen?: string;
    destino?: string;
    origenAlta?: 'marketplace' | 'propio_transportista';
    estado?: 'asignado' | 'recogido' | 'entregado' | 'cancelado';
  }) {
    const { db } = handle;
    const entregadoEn = opts.entregadoEn === undefined ? ENTREGA : opts.entregadoEn;
    const fila = uno(
      await db
        .insert(schema.trips)
        .values({
          trackingCode: `RV${randomUUID().replace(/-/g, '').slice(0, 9).toUpperCase()}`,
          originAddressRaw: 'Origen',
          originRegionCode: opts.origen ?? 'XIII',
          destinationAddressRaw: 'Destino',
          destinationRegionCode: opts.destino ?? 'X',
          cargoType: 'carga_seca',
          cargoWeightKg: 1000,
          pickupDateRaw: '2026-11-09',
          pickupWindowStart: opts.ventanaRetiro ?? null,
          origenAlta: opts.origenAlta ?? 'marketplace',
          // Un viaje propio exige su cliente externo (`ck_viajes_cliente_propio`).
          clienteExternoNombre:
            opts.origenAlta === 'propio_transportista' ? 'Cliente de prueba' : null,
          status: entregadoEn ? 'entregado' : 'asignado',
        })
        .returning(),
    );
    await db.insert(schema.assignments).values({
      tripId: fila.id,
      empresaId: opts.empresaId,
      vehicleId: opts.vehiculoId,
      agreedPriceClp: 100_000,
      status: opts.estado ?? (entregadoEn ? 'entregado' : 'asignado'),
      pickedUpAt: opts.recogidoEn === undefined ? horas(-24) : opts.recogidoEn,
      deliveredAt: entregadoEn,
    });
    return fila.id;
  }

  const resumen = (empresaId: string, ahora: Date = AHORA) =>
    resumenRetornosDelMes({ db: handle.db as never, transportistaEmpresaId: empresaId, ahora });

  test('un retorno vacío y uno con carga de un viaje propio, sin mezclar camiones', async () => {
    const { empresaId, camiones } = await empresaConCamiones(2);
    const [a, b] = camiones as [string, string];
    await viaje({ empresaId, vehiculoId: a });
    await viaje({ empresaId, vehiculoId: b });
    // El camión B retira al día siguiente en Puerto Montt un viaje propio, aún sin entregar.
    await viaje({
      empresaId,
      vehiculoId: b,
      entregadoEn: null,
      recogidoEn: null,
      ventanaRetiro: horas(20),
      origen: 'X',
      destino: 'XIII',
      origenAlta: 'propio_transportista',
    });

    const r = await resumen(empresaId);
    expect(r.mes).toBe('2026-11');
    expect(r.viajesEntregados).toBe(2);
    expect(r.retornos).toEqual({ conCarga: 1, vacios: 1, porResolver: 0 });
    expect(r.kmVacios).toBe(1188);
    expect(r.kmEvitados).toBe(1188);
    expect(r.kmEvitadosSpot).toBe(0);
  });

  test('el viaje siguiente de Booster Spot se lleva el mérito aparte', async () => {
    const { empresaId, camiones } = await empresaConCamiones(1);
    const [a] = camiones as [string];
    await viaje({ empresaId, vehiculoId: a, origenAlta: 'propio_transportista' });
    await viaje({
      empresaId,
      vehiculoId: a,
      entregadoEn: null,
      recogidoEn: horas(10),
      origen: 'X',
      destino: 'XIII',
    });
    const r = await resumen(empresaId);
    expect(r.retornos.conCarga).toBe(1);
    expect(r.kmEvitadosSpot).toBe(1188);
  });

  test('el mes se corta en hora de Santiago', async () => {
    const { empresaId, camiones } = await empresaConCamiones(1);
    const [a] = camiones as [string];
    // 30 de noviembre a las 23:00 de Santiago: en UTC ya es 1 de diciembre.
    const limite = new Date('2026-12-01T02:00:00Z');
    await viaje({
      empresaId,
      vehiculoId: a,
      entregadoEn: limite,
      recogidoEn: new Date('2026-11-30T12:00:00Z'),
    });
    const enNoviembre = await resumen(empresaId, new Date('2026-12-01T02:30:00Z'));
    expect(enNoviembre.mes).toBe('2026-11');
    expect(enNoviembre.viajesEntregados).toBe(1);
    expect(enNoviembre.retornos.porResolver).toBe(1);

    const enDiciembre = await resumen(empresaId, new Date('2026-12-10T15:00:00Z'));
    expect(enDiciembre.mes).toBe('2026-12');
    expect(enDiciembre.viajesEntregados).toBe(0);
  });

  test('no entran los viajes de otra empresa, los cancelados ni los que no tienen camión', async () => {
    const propia = await empresaConCamiones(1);
    const ajena = await empresaConCamiones(1);
    const [a] = propia.camiones as [string];
    const [otro] = ajena.camiones as [string];
    await viaje({ empresaId: propia.empresaId, vehiculoId: a });
    await viaje({ empresaId: ajena.empresaId, vehiculoId: otro });
    await viaje({ empresaId: propia.empresaId, vehiculoId: null });
    // Cancelado que habría cubierto el retorno: no cuenta.
    await viaje({
      empresaId: propia.empresaId,
      vehiculoId: a,
      entregadoEn: null,
      recogidoEn: null,
      ventanaRetiro: horas(20),
      origen: 'X',
      destino: 'XIII',
      estado: 'cancelado',
    });

    const r = await resumen(propia.empresaId);
    expect(r.viajesEntregados).toBe(1);
    expect(r.retornos).toEqual({ conCarga: 0, vacios: 1, porResolver: 0 });
  });

  test('una empresa sin viajes responde ceros', async () => {
    const { empresaId } = await empresaConCamiones(0);
    const r = await resumen(empresaId);
    expect(r.viajesEntregados).toBe(0);
    expect(r.retornos).toEqual({ conCarga: 0, vacios: 0, porResolver: 0 });
    expect(r.kmVacios).toBe(0);
  });
});
