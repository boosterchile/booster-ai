import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../db/client.js';
import {
  TOPE_CIERRE_POR_CORRIDA,
  cerrarCargasSinTransportista,
} from './cerrar-cargas-sin-transportista.js';

/**
 * El comportamiento contra Postgres real está en
 * `test/integration/cerrar-cargas-sin-transportista.integration.test.ts`.
 * Acá, con una base simulada, las ramas que dependen de una carrera: la carga
 * cambió entre la lectura de candidatas y el bloqueo de su fila.
 */
const AHORA = new Date('2026-12-02T15:00:00.000Z');
const HACE_UNA_HORA = new Date(AHORA.getTime() - 3_600_000);

const logger = { info: vi.fn() } as unknown as Parameters<
  typeof cerrarCargasSinTransportista
>[0]['logger'];

interface FilaBloqueada {
  status: string;
  pickupWindowEnd: Date | null;
}

function dbSimulada(candidatas: string[], bloqueadas: Record<string, FilaBloqueada | undefined>) {
  const limiteCandidatas = vi.fn(async () => candidatas.map((id) => ({ id })));
  const eventos: unknown[] = [];
  const actualizaciones: unknown[] = [];
  const hacerTx = (id: string) => ({
    select: () => ({
      from: () => ({
        where: () => ({
          for: () => ({ limit: async () => (bloqueadas[id] ? [bloqueadas[id]] : []) }),
        }),
      }),
    }),
    update: () => ({
      set: (valores: unknown) => {
        actualizaciones.push(valores);
        return {
          // El UPDATE de ofertas pide `returning`; el de la carga se espera directo.
          where: () =>
            Object.assign(Promise.resolve<unknown[]>([]), {
              returning: async () => [{ id: 'o1' }, { id: 'o2' }],
            }),
        };
      },
    }),
    insert: () => ({
      values: async (v: unknown) => {
        eventos.push(v);
      },
    }),
  });
  let turno = 0;
  const db = {
    select: () => ({
      from: () => ({ where: () => ({ orderBy: () => ({ limit: limiteCandidatas }) }) }),
    }),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const id = candidatas[turno] ?? '';
      turno += 1;
      return await fn(hacerTx(id));
    },
  } as unknown as Db;
  return { db, eventos, actualizaciones, limiteCandidatas };
}

describe('cerrarCargasSinTransportista', () => {
  it('cierra la carga, expira sus ofertas pendientes y deja el evento', async () => {
    const { db, eventos, actualizaciones, limiteCandidatas } = dbSimulada(['v1'], {
      v1: { status: 'ofertas_enviadas', pickupWindowEnd: HACE_UNA_HORA },
    });
    const r = await cerrarCargasSinTransportista({ db, logger, ahora: AHORA });
    expect(r).toEqual({ expiradas: ['v1'], ofertasExpiradas: 2 });
    expect(limiteCandidatas).toHaveBeenCalledWith(TOPE_CIERRE_POR_CORRIDA);
    expect(actualizaciones).toEqual([
      { status: 'expirada', respondedAt: AHORA },
      { status: 'expirado', updatedAt: AHORA },
    ]);
    expect(eventos).toEqual([
      {
        tripId: 'v1',
        eventType: 'oferta_expirada',
        payload: { reason: 'ventana_de_retiro_vencida', ofertas_expiradas: 2 },
        source: 'sistema',
      },
    ]);
  });

  it('salta la carga que alguien tomó, anuló o reprogramó antes del bloqueo', async () => {
    const { db, eventos, actualizaciones } = dbSimulada(['tomada', 'borrada', 'movida', 'sin'], {
      tomada: { status: 'asignado', pickupWindowEnd: HACE_UNA_HORA },
      borrada: undefined,
      movida: { status: 'ofertas_enviadas', pickupWindowEnd: new Date(AHORA.getTime() + 60_000) },
      sin: { status: 'ofertas_enviadas', pickupWindowEnd: null },
    });
    const r = await cerrarCargasSinTransportista({ db, logger, ahora: AHORA, tope: 10 });
    expect(r).toEqual({ expiradas: [], ofertasExpiradas: 0 });
    expect(actualizaciones).toEqual([]);
    expect(eventos).toEqual([]);
  });

  it('sin candidatas no abre transacciones', async () => {
    const { db } = dbSimulada([], {});
    const transaccion = vi.spyOn(db, 'transaction');
    const r = await cerrarCargasSinTransportista({ db, logger });
    expect(r.expiradas).toEqual([]);
    expect(transaccion).not.toHaveBeenCalled();
  });
});
