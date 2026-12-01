import type { Context } from 'hono';
import { PrecioDeOfertaError } from '../services/offer-actions.js';
import { CargaSinTasaCongeladaError, maximoARecibir } from '../services/precio-postulacion.js';

/**
 * «Pido ofertas» (ADR-095 §3) en las rutas del transportista: la respuesta a
 * un precio que no sirve para postular y el tope que él ve.
 */

/** 422 con el motivo si `err` es un precio no válido; si no, `null`. */
export function respuestaPorPrecio(c: Context, err: unknown): Response | null {
  if (err instanceof PrecioDeOfertaError) {
    return c.json(
      {
        error: err.code,
        code: err.code,
        // El tope ya convertido a lo que recibe el transportista.
        ...(err.maximoNetoClp !== null ? { maximo_a_recibir_clp: err.maximoNetoClp } : {}),
      },
      422,
    );
  }
  if (err instanceof CargaSinTasaCongeladaError) {
    return c.json({ error: 'trip_not_acceptable', code: 'trip_not_acceptable' }, 409);
  }
  return null;
}

/**
 * Lo más que puede pedir el transportista en una carga «Pido ofertas», ya
 * convertido a lo que recibe (decisión 5 de la spec). NULL si la carga no pide
 * ofertas, no tiene tope o no congeló tasa (esa no acepta postulaciones).
 */
export function topeParaElTransportista(carga: {
  formaAsignacion: string;
  comisionPctAplicada: string | null | undefined;
  precioMaximoClp: number | null;
}): number | null {
  const tasa = carga.comisionPctAplicada;
  return tasa == null ? null : maximoARecibir({ ...carga, comisionPctAplicada: tasa });
}
