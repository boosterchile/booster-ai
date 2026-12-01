import { calcularLiquidacionV4 } from './liquidacion-v4.js';
import { precioViajeDesdeNeto } from './precio-desde-neto.js';

/**
 * Oferta de precio de un transportista en la forma «Pido ofertas»
 * (ADR-095 §3; `.specs/asignacion-el-generador-elige`, frente 6).
 *
 * El transportista oferta lo que quiere recibir (`R`); el generador ve el
 * precio del viaje (`P`, `precioViajeDesdeNeto`). El generador puede fijar un
 * máximo, que es precio del viaje; el transportista lo ve convertido a lo que
 * recibiría (decisión 5 de la spec) y su oferta no lo puede superar.
 *
 * Funciones PURAS.
 */

export type PrecioDeOferta =
  | { ok: true; precioViajeClp: number; comisionClp: number; netoClp: number }
  | { ok: false; motivo: 'neto_invalido' }
  | { ok: false; motivo: 'sobre_el_maximo'; maximoNetoClp: number };

/**
 * Lo más que puede pedir el transportista: lo que recibiría si el viaje se
 * cerrara en el máximo del generador. NULL si el generador no fijó máximo.
 */
export function maximoNetoTransportista(input: {
  precioMaximoClp: number | null;
  comisionPct: number;
}): number | null {
  if (input.precioMaximoClp === null) {
    return null;
  }
  return calcularLiquidacionV4({
    precioViajeClp: input.precioMaximoClp,
    comisionPct: input.comisionPct,
  }).precioTransportistaClp;
}

/**
 * Precio del viaje de una oferta, o por qué no vale.
 *
 * Con máximo, la oferta vale mientras no supere el tope que ve el
 * transportista. Si por el redondeo su precio queda un peso sobre el máximo,
 * el precio del viaje es el máximo, que liquida exactamente lo ofertado.
 *
 * @throws Error si la tasa está fuera de rango: es un error de quien llama.
 */
export function precioDeOfertaDeTransportista(input: {
  netoClp: number;
  comisionPct: number;
  precioMaximoClp: number | null;
}): PrecioDeOferta {
  const { netoClp, comisionPct, precioMaximoClp } = input;
  if (!Number.isInteger(netoClp) || netoClp <= 0) {
    return { ok: false, motivo: 'neto_invalido' };
  }
  const maximoNetoClp = maximoNetoTransportista({ precioMaximoClp, comisionPct });
  if (maximoNetoClp !== null && netoClp > maximoNetoClp) {
    return { ok: false, motivo: 'sobre_el_maximo', maximoNetoClp };
  }
  const precio = precioViajeDesdeNeto({ netoTransportistaClp: netoClp, comisionPct });
  if (precioMaximoClp !== null && precio.precioViajeClp > precioMaximoClp) {
    // Solo puede pasar con el tope exacto: el máximo liquida ese mismo neto.
    return {
      ok: true,
      precioViajeClp: precioMaximoClp,
      comisionClp: precioMaximoClp - netoClp,
      netoClp,
    };
  }
  return {
    ok: true,
    precioViajeClp: precio.precioViajeClp,
    comisionClp: precio.comisionClp,
    netoClp,
  };
}
