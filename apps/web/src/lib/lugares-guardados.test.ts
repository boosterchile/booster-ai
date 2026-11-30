import { describe, expect, it } from 'vitest';
import {
  type LugarUsado,
  type SucursalLugar,
  lugarDeSucursal,
  opcionElegida,
  opcionesDeEntrega,
  opcionesDeRetiro,
} from './lugares-guardados.js';

const bodega: SucursalLugar = {
  id: 'suc-1',
  nombre: 'Bodega Coquimbo',
  address_street: 'Miraflores 475',
  address_city: 'Coquimbo',
  address_region: 'IV',
  latitude: -29.9533,
  longitude: -71.3436,
  is_active: true,
};

function usado(parcial: Partial<LugarUsado>): LugarUsado {
  return {
    address_raw: 'Av. Balmaceda 1111, La Serena',
    region_code: 'IV',
    comuna_code: '04101',
    latitude: -29.912,
    longitude: -71.251,
    retiros: 0,
    entregas: 6,
    ultimo_uso: '2026-11-20T12:00:00.000Z',
    ...parcial,
  };
}

describe('lugarDeSucursal', () => {
  it('arma dirección, región, comuna por nombre y punto', () => {
    expect(lugarDeSucursal(bodega)).toMatchObject({
      clave: 'sucursal:suc-1',
      titulo: 'Bodega Coquimbo',
      detalle: 'Miraflores 475, Coquimbo · sucursal',
      direccion: 'Miraflores 475, Coquimbo',
      region: 'IV',
      comunaCode: '04102',
      latitude: -29.9533,
      longitude: -71.3436,
    });
  });

  it('sin punto propio hereda el de una carga que salió de esa dirección', () => {
    const lugar = lugarDeSucursal({ ...bodega, latitude: null, longitude: null }, [
      usado({ address_raw: 'miraflores 475,  coquimbo', latitude: -29.95, longitude: -71.34 }),
    ]);
    expect(lugar).toMatchObject({ latitude: -29.95, longitude: -71.34 });
  });

  it('una región que no existe no produce lugar', () => {
    expect(lugarDeSucursal({ ...bodega, address_region: 'RM' })).toBeNull();
  });
});

describe('opciones de retiro y de entrega', () => {
  const usados = [
    usado({}),
    usado({ address_raw: 'Av. Costanera 600, Coquimbo', comuna_code: '04102', entregas: 4 }),
    usado({ address_raw: 'Miraflores 475, Coquimbo', retiros: 10, entregas: 0 }),
    usado({ address_raw: 'Ruta 41 km 60, Vicuña', retiros: 2, entregas: 0 }),
  ];

  it('retiro: sucursales primero y después donde ya se retiró, sin repetir la sucursal', () => {
    const opciones = opcionesDeRetiro([bodega], usados);
    expect(opciones.map((o) => o.titulo)).toEqual(['Bodega Coquimbo', 'Ruta 41 km 60, Vicuña']);
    expect(opciones[1]?.detalle).toBe('2 retiros');
  });

  it('entrega: los destinos más usados primero y las sucursales al final', () => {
    const opciones = opcionesDeEntrega([bodega], usados);
    expect(opciones.map((o) => o.titulo)).toEqual([
      'Av. Balmaceda 1111, La Serena',
      'Av. Costanera 600, Coquimbo',
      'Bodega Coquimbo',
    ]);
    expect(opciones[0]?.detalle).toBe('6 entregas');
  });

  it('una sucursal inactiva no se ofrece', () => {
    expect(opcionesDeRetiro([{ ...bodega, is_active: false }], [])).toEqual([]);
  });

  it('opcionElegida reconoce lo que el formulario ya tiene', () => {
    const opciones = opcionesDeEntrega([bodega], usados);
    expect(
      opcionElegida(opciones, { direccion: 'av. balmaceda 1111, la serena', region: 'IV' })?.titulo,
    ).toBe('Av. Balmaceda 1111, La Serena');
    expect(opcionElegida(opciones, { direccion: 'Otra calle 123', region: 'IV' })).toBeNull();
    expect(opcionElegida(opciones, { direccion: '', region: '' })).toBeNull();
  });
});
