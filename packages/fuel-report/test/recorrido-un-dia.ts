import { readFileSync } from 'node:fs';
import type { PuntoRecorrido } from '../src/tramos-recorrido.js';

/**
 * Un día real de un camión: 2026-09-09, hora de Chile. Sin patente ni empresa,
 * y con la longitud corrida 2 grados al este: las distancias entre puntos no
 * cambian y los lugares no son los reales. Cada fila es
 * `[epoch ms, latitud, longitud, km/h]`.
 */
export function recorridoUnDia(): PuntoRecorrido[] {
  const filas = JSON.parse(
    readFileSync(new URL('./recorrido-un-dia.json', import.meta.url), 'utf8'),
  ) as [number, number, number, number][];
  return filas.map(([tMs, lat, lng, speedKmh]) => ({ tMs, lat, lng, speedKmh }));
}

/** El día del fixture, de medianoche a medianoche en Chile (UTC−3 ese día). */
export const DIA_DESDE = new Date('2026-09-09T03:00:00.000Z');
export const DIA_HASTA = new Date('2026-09-10T03:00:00.000Z');
