import { describe, expect, it } from 'vitest';
import { type FilaCargaLugares, lugaresUsados } from './lugares-usados.js';

function carga(parcial: Partial<FilaCargaLugares> & { createdAt: Date }): FilaCargaLugares {
  return {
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
    ...parcial,
  };
}

const dia = (n: number) => new Date(Date.UTC(2026, 10, n, 12));

describe('lugaresUsados', () => {
  it('cuenta retiros y entregas por separado en cada lugar', () => {
    const lugares = lugaresUsados([carga({ createdAt: dia(1) }), carga({ createdAt: dia(2) })]);
    expect(lugares).toHaveLength(2);
    const bodega = lugares.find((l) => l.address_raw === 'Miraflores 475, Coquimbo');
    const mercado = lugares.find((l) => l.address_raw === 'Av. Balmaceda 1111, La Serena');
    expect(bodega).toMatchObject({ retiros: 2, entregas: 0, region_code: 'IV' });
    expect(mercado).toMatchObject({ retiros: 0, entregas: 2, comuna_code: '04101' });
    expect(mercado?.latitude).toBeCloseTo(-29.912, 5);
    expect(mercado?.longitude).toBeCloseTo(-71.251, 5);
    expect(mercado?.ultimo_uso).toBe(dia(2).toISOString());
  });

  it('une la misma dirección aunque cambien mayúsculas y espacios, y separa por región', () => {
    const lugares = lugaresUsados([
      carga({ createdAt: dia(1), destinationAddressRaw: 'Av.  Balmaceda 1111,  La Serena ' }),
      carga({ createdAt: dia(2), destinationAddressRaw: 'av. balmaceda 1111, la serena' }),
      carga({ createdAt: dia(3), destinationRegionCode: 'XIII' }),
    ]);
    const mercados = lugares.filter((l) => l.entregas > 0);
    expect(mercados.map((l) => [l.region_code, l.entregas]).sort()).toEqual([
      ['IV', 2],
      ['XIII', 1],
    ]);
  });

  it('toma dirección, comuna y coordenadas de la carga más reciente que las tenga', () => {
    const lugares = lugaresUsados([
      carga({
        createdAt: dia(5),
        destinationComunaCode: null,
        destinationLatitude: null,
        destinationLongitude: null,
      }),
      carga({
        createdAt: dia(3),
        destinationLatitude: '-29.9000000',
        destinationLongitude: '-71.2000000',
      }),
      carga({
        createdAt: dia(1),
        destinationComunaCode: '04103',
        destinationLatitude: '-29.5000000',
        destinationLongitude: '-71.5000000',
      }),
    ]);
    const mercado = lugares.find((l) => l.entregas === 3);
    expect(mercado?.latitude).toBeCloseTo(-29.9, 5);
    expect(mercado?.comuna_code).toBe('04101');
    expect(mercado?.ultimo_uso).toBe(dia(5).toISOString());
  });

  it('deja las coordenadas en null si ninguna carga las tiene completas', () => {
    const [lugar] = lugaresUsados([
      carga({
        createdAt: dia(1),
        originAddressRaw: 'Av. Balmaceda 1111, La Serena',
        originLatitude: '-29.9',
        originLongitude: null,
        destinationLatitude: null,
        destinationLongitude: null,
      }),
    ]);
    expect(lugar).toMatchObject({ latitude: null, longitude: null, retiros: 1, entregas: 1 });
  });

  it('ordena por uso y, a igual uso, por el más reciente; respeta el tope', () => {
    const lugares = lugaresUsados(
      [
        carga({ createdAt: dia(1), destinationAddressRaw: 'Destino viejo 100' }),
        carga({ createdAt: dia(4), destinationAddressRaw: 'Destino nuevo 200' }),
        carga({ createdAt: dia(2), destinationAddressRaw: 'Destino frecuente 300' }),
        carga({ createdAt: dia(3), destinationAddressRaw: 'Destino frecuente 300' }),
      ],
      3,
    );
    expect(lugares.map((l) => l.address_raw)).toEqual([
      'Miraflores 475, Coquimbo',
      'Destino frecuente 300',
      'Destino nuevo 200',
    ]);
  });

  it('omite los extremos sin región o sin dirección', () => {
    const lugares = lugaresUsados([
      carga({ createdAt: dia(1), originRegionCode: null, destinationAddressRaw: '   ' }),
    ]);
    expect(lugares).toEqual([]);
  });
});
