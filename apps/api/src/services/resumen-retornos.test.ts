import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../db/client.js';
import {
  type FilaViajeRetorno,
  puntoDelViaje,
  resumenRetornosDelMes,
  viajeParaRetorno,
} from './resumen-retornos.js';

const fila = (extra: Partial<FilaViajeRetorno> = {}): FilaViajeRetorno => ({
  tripId: 'viaje-1',
  vehicleId: 'camion-1',
  origenAlta: 'marketplace',
  originLatitude: '-33.4500000',
  originLongitude: '-70.6600000',
  originRegionCode: 'XIII',
  destinationLatitude: null,
  destinationLongitude: null,
  destinationRegionCode: 'X',
  pickedUpAt: new Date('2026-11-09T12:00:00Z'),
  pickupWindowStart: new Date('2026-11-09T10:00:00Z'),
  deliveredAt: new Date('2026-11-10T15:00:00Z'),
  ...extra,
});

describe('puntoDelViaje', () => {
  it('usa las coordenadas del viaje cuando existen', () => {
    expect(puntoDelViaje('-33.4500000', '-70.6600000', 'X')).toEqual({ lat: -33.45, lng: -70.66 });
  });

  it('si falta una coordenada usa el centro de la región', () => {
    expect(puntoDelViaje('-33.45', null, 'X')).toEqual({ lat: -41.4717, lng: -72.9367 });
    expect(puntoDelViaje(null, null, 'XIII')).toEqual({ lat: -33.4489, lng: -70.6693 });
  });

  it('una coordenada que no es un número cae al centro de la región', () => {
    expect(puntoDelViaje('abc', '-70.66', 'XIII')).toEqual({ lat: -33.4489, lng: -70.6693 });
  });

  it('sin coordenadas ni región conocida no hay punto', () => {
    expect(puntoDelViaje(null, null, null)).toBeNull();
    expect(puntoDelViaje(null, null, 'ZZ')).toBeNull();
  });
});

describe('viajeParaRetorno', () => {
  it('arma el viaje con el retiro confirmado y marca Booster Spot', () => {
    expect(viajeParaRetorno(fila())).toEqual({
      viajeId: 'viaje-1',
      vehiculoId: 'camion-1',
      origen: { lat: -33.45, lng: -70.66 },
      destino: { lat: -41.4717, lng: -72.9367 },
      retiradoEn: new Date('2026-11-09T12:00:00Z'),
      entregadoEn: new Date('2026-11-10T15:00:00Z'),
      esBoosterSpot: true,
    });
  });

  it('sin recogida confirmada usa el inicio de la ventana de retiro', () => {
    const v = viajeParaRetorno(fila({ pickedUpAt: null, deliveredAt: null }));
    expect(v?.retiradoEn).toEqual(new Date('2026-11-09T10:00:00Z'));
    expect(v?.entregadoEn).toBeNull();
  });

  it('entregado sin retiro ni ventana: el retiro es la entrega', () => {
    const v = viajeParaRetorno(fila({ pickedUpAt: null, pickupWindowStart: null }));
    expect(v?.retiradoEn).toEqual(new Date('2026-11-10T15:00:00Z'));
  });

  it('un viaje propio no es de Booster Spot', () => {
    expect(viajeParaRetorno(fila({ origenAlta: 'propio_transportista' }))?.esBoosterSpot).toBe(
      false,
    );
  });

  it('sin camión, o sin saber cuándo retira, no entra', () => {
    expect(viajeParaRetorno(fila({ vehicleId: null }))).toBeNull();
    expect(
      viajeParaRetorno(fila({ pickedUpAt: null, pickupWindowStart: null, deliveredAt: null })),
    ).toBeNull();
  });
});

describe('resumenRetornosDelMes', () => {
  function dbCon(filas: FilaViajeRetorno[]) {
    const where = vi.fn(async () => filas);
    const cadena = { from: vi.fn(() => cadena), innerJoin: vi.fn(() => cadena), where };
    const db = { select: vi.fn(() => cadena) };
    return { db: db as unknown as Db, where };
  }

  it('lee una vez y resume el mes en curso de Santiago', async () => {
    const { db, where } = dbCon([
      fila(),
      fila({ tripId: 'sin-camion', vehicleId: null }),
      // Entregado en octubre: no es un retorno de noviembre.
      fila({ tripId: 'octubre', deliveredAt: new Date('2026-10-20T15:00:00Z') }),
    ]);
    const r = await resumenRetornosDelMes({
      db,
      transportistaEmpresaId: 'empresa-1',
      ahora: new Date('2026-11-20T15:00:00Z'),
    });
    expect(where).toHaveBeenCalledTimes(1);
    expect(r.mes).toBe('2026-11');
    expect(r.viajesEntregados).toBe(1);
    expect(r.retornos).toEqual({ conCarga: 0, vacios: 1, porResolver: 0 });
    expect(r.kmVacios).toBeGreaterThan(1000);
  });

  it('una entrega reciente queda por resolver', async () => {
    const { db } = dbCon([fila()]);
    const r = await resumenRetornosDelMes({
      db,
      transportistaEmpresaId: 'empresa-1',
      ahora: new Date('2026-11-11T15:00:00Z'),
    });
    expect(r.retornos).toEqual({ conCarga: 0, vacios: 0, porResolver: 1 });
    expect(r.kmVacios).toBe(0);
  });
});
