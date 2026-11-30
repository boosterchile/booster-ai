import { type RegionCode, comunasDeRegion, regionCodeSchema } from '@booster-ai/shared-schemas';

/**
 * Lugares que el generador ya tiene y puede elegir al publicar sin escribir
 * una dirección (`.specs/frente6-publicar-repetir` §Salidas 3): sus sucursales
 * y las direcciones de sus cargas anteriores.
 */

export interface SucursalLugar {
  id: string;
  nombre: string;
  address_street: string;
  address_city: string;
  address_region: string;
  latitude: number | null;
  longitude: number | null;
  is_active: boolean;
}

export interface LugarUsado {
  address_raw: string;
  region_code: string;
  comuna_code: string | null;
  latitude: number | null;
  longitude: number | null;
  retiros: number;
  entregas: number;
  ultimo_uso: string;
}

export interface LugarGuardado {
  /** Estable entre renders: sirve de `value` del control y de `key`. */
  clave: string;
  titulo: string;
  detalle: string;
  direccion: string;
  region: RegionCode;
  comunaCode: string;
  latitude: number | null;
  longitude: number | null;
  sucursalId: string | null;
}

const TOPE_RETIROS_USADOS = 4;
const TOPE_ENTREGAS_USADAS = 6;

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('es');
}

/** Dos lugares son el mismo si coinciden dirección y región. */
export function mismoLugar(
  a: { direccion: string; region: string },
  b: { direccion: string; region: string },
): boolean {
  return a.region === b.region && normalizar(a.direccion) === normalizar(b.direccion);
}

function veces(n: number, singular: string, plural: string): string {
  return n === 1 ? `1 ${singular}` : `${n} ${plural}`;
}

function comunaPorNombre(region: RegionCode, nombre: string): string {
  const buscada = normalizar(nombre);
  return comunasDeRegion(region).find((c) => normalizar(c.name) === buscada)?.code ?? '';
}

export function lugarDeSucursal(
  sucursal: SucursalLugar,
  usados: readonly LugarUsado[] = [],
): LugarGuardado | null {
  const region = regionCodeSchema.safeParse(sucursal.address_region);
  if (!region.success) {
    return null;
  }
  const direccion = `${sucursal.address_street.trim()}, ${sucursal.address_city.trim()}`;
  // Una sucursal sin punto hereda el de una carga que ya salió de esa dirección.
  const usado = usados.find((u) =>
    mismoLugar(
      { direccion, region: region.data },
      { direccion: u.address_raw, region: u.region_code },
    ),
  );
  const conPunto = sucursal.latitude !== null && sucursal.longitude !== null;
  return {
    clave: `sucursal:${sucursal.id}`,
    titulo: sucursal.nombre,
    detalle: `${direccion} · sucursal`,
    direccion,
    region: region.data,
    comunaCode: comunaPorNombre(region.data, sucursal.address_city) || (usado?.comuna_code ?? ''),
    latitude: conPunto ? sucursal.latitude : (usado?.latitude ?? null),
    longitude: conPunto ? sucursal.longitude : (usado?.longitude ?? null),
    sucursalId: sucursal.id,
  };
}

function lugarUsado(usado: LugarUsado, tipo: 'retiros' | 'entregas'): LugarGuardado | null {
  const region = regionCodeSchema.safeParse(usado.region_code);
  if (!region.success) {
    return null;
  }
  return {
    clave: `usado:${usado.region_code}:${normalizar(usado.address_raw)}`,
    titulo: usado.address_raw,
    detalle:
      tipo === 'retiros'
        ? veces(usado.retiros, 'retiro', 'retiros')
        : veces(usado.entregas, 'entrega', 'entregas'),
    direccion: usado.address_raw,
    region: region.data,
    comunaCode: usado.comuna_code ?? '',
    latitude: usado.latitude,
    longitude: usado.longitude,
    sucursalId: null,
  };
}

function sucursalesComoLugares(
  sucursales: readonly SucursalLugar[],
  usados: readonly LugarUsado[],
): LugarGuardado[] {
  return sucursales
    .filter((s) => s.is_active)
    .map((s) => lugarDeSucursal(s, usados))
    .filter((l): l is LugarGuardado => l !== null);
}

function usadosComoLugares(
  usados: readonly LugarUsado[],
  tipo: 'retiros' | 'entregas',
  deSucursales: readonly LugarGuardado[],
  tope: number,
): LugarGuardado[] {
  return usados
    .filter((u) => u[tipo] > 0)
    .slice()
    .sort((a, b) => b[tipo] - a[tipo] || b.ultimo_uso.localeCompare(a.ultimo_uso))
    .map((u) => lugarUsado(u, tipo))
    .filter((l): l is LugarGuardado => l !== null)
    .filter((l) => !deSucursales.some((s) => mismoLugar(s, l)))
    .slice(0, tope);
}

/** Retiro: primero las sucursales, después donde ya se retiró. */
export function opcionesDeRetiro(
  sucursales: readonly SucursalLugar[],
  usados: readonly LugarUsado[],
): LugarGuardado[] {
  const propias = sucursalesComoLugares(sucursales, usados);
  return [...propias, ...usadosComoLugares(usados, 'retiros', propias, TOPE_RETIROS_USADOS)];
}

/** Entrega: primero donde ya se entregó, después las sucursales. */
export function opcionesDeEntrega(
  sucursales: readonly SucursalLugar[],
  usados: readonly LugarUsado[],
): LugarGuardado[] {
  const propias = sucursalesComoLugares(sucursales, usados);
  return [...usadosComoLugares(usados, 'entregas', propias, TOPE_ENTREGAS_USADAS), ...propias];
}

/** La opción que corresponde a lo que el formulario tiene hoy, si alguna. */
export function opcionElegida(
  opciones: readonly LugarGuardado[],
  actual: { direccion: string; region: string },
): LugarGuardado | null {
  if (actual.direccion.trim().length === 0) {
    return null;
  }
  return opciones.find((o) => mismoLugar(o, actual)) ?? null;
}
