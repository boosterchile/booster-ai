/**
 * Lugares que una empresa generadora ya usó en sus cargas
 * (`.specs/frente6-publicar-repetir` §Salidas 1). Función pura: el llamador
 * trae las filas ya filtradas por empresa.
 *
 * Dos cargas comparten lugar cuando coinciden la dirección (sin distinguir
 * mayúsculas ni espacios de más) y la región. No hay tabla de lugares: salen
 * de lo publicado.
 */

export interface FilaCargaLugares {
  originAddressRaw: string;
  originRegionCode: string | null;
  originComunaCode: string | null;
  originLatitude: string | null;
  originLongitude: string | null;
  destinationAddressRaw: string;
  destinationRegionCode: string | null;
  destinationComunaCode: string | null;
  destinationLatitude: string | null;
  destinationLongitude: string | null;
  createdAt: Date;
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

export const TOPE_LUGARES_USADOS = 20;

interface Extremo {
  direccion: string;
  region: string | null;
  comuna: string | null;
  latitud: string | null;
  longitud: string | null;
}

interface Acumulado extends LugarUsado {
  ultimoMs: number;
}

function limpiar(direccion: string): string {
  return direccion.trim().replace(/\s+/g, ' ');
}

function punto(
  latitud: string | null,
  longitud: string | null,
): { latitude: number; longitude: number } | null {
  if (latitud === null || longitud === null) {
    return null;
  }
  const latitude = Number(latitud);
  const longitude = Number(longitud);
  return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
}

export function lugaresUsados(
  filas: readonly FilaCargaLugares[],
  tope: number = TOPE_LUGARES_USADOS,
): LugarUsado[] {
  // De la más reciente a la más antigua: el primer dato que aparece es el vigente.
  const ordenadas = [...filas].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const porClave = new Map<string, Acumulado>();

  function sumar(extremo: Extremo, tipo: 'retiros' | 'entregas', creada: Date) {
    const direccion = limpiar(extremo.direccion);
    if (direccion.length === 0 || !extremo.region) {
      return;
    }
    const clave = `${extremo.region}|${direccion.toLocaleLowerCase('es')}`;
    let lugar = porClave.get(clave);
    if (!lugar) {
      lugar = {
        address_raw: direccion,
        region_code: extremo.region,
        comuna_code: null,
        latitude: null,
        longitude: null,
        retiros: 0,
        entregas: 0,
        ultimo_uso: creada.toISOString(),
        ultimoMs: creada.getTime(),
      };
      porClave.set(clave, lugar);
    }
    lugar[tipo] += 1;
    if (lugar.comuna_code === null && extremo.comuna) {
      lugar.comuna_code = extremo.comuna;
    }
    if (lugar.latitude === null) {
      const p = punto(extremo.latitud, extremo.longitud);
      if (p) {
        lugar.latitude = p.latitude;
        lugar.longitude = p.longitude;
      }
    }
  }

  for (const fila of ordenadas) {
    sumar(
      {
        direccion: fila.originAddressRaw,
        region: fila.originRegionCode,
        comuna: fila.originComunaCode,
        latitud: fila.originLatitude,
        longitud: fila.originLongitude,
      },
      'retiros',
      fila.createdAt,
    );
    sumar(
      {
        direccion: fila.destinationAddressRaw,
        region: fila.destinationRegionCode,
        comuna: fila.destinationComunaCode,
        latitud: fila.destinationLatitude,
        longitud: fila.destinationLongitude,
      },
      'entregas',
      fila.createdAt,
    );
  }

  return [...porClave.values()]
    .sort((a, b) => b.retiros + b.entregas - (a.retiros + a.entregas) || b.ultimoMs - a.ultimoMs)
    .slice(0, Math.max(0, tope))
    .map(({ ultimoMs: _ultimoMs, ...lugar }) => lugar);
}
