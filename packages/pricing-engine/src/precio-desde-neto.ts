import { calcularLiquidacionV4 } from './liquidacion-v4.js';

/**
 * Precio del viaje a partir de lo que el transportista quiere recibir
 * (ADR-095 §3, forma «Pido ofertas»). El transportista oferta su neto `R`; el
 * generador ve el precio del viaje `P = redondear(R / (1 − tasa))`, y la
 * comisión de Booster es `P − R`. La regla de ADR-094 no cambia: la comisión
 * está dentro del precio que paga el generador.
 *
 * Función PURA. Con tasas de hasta 50 % la liquidación de `P`
 * (`calcularLiquidacionV4`) devuelve exactamente `R` al transportista:
 * comprobado sobre más de dos millones de combinaciones de tasa y neto. La
 * función lo vuelve a comprobar en cada llamada y lanza si no calza, para no
 * entregar nunca un precio que liquide otro monto.
 */

/** ADR-095 §3: sobre 50 % la fórmula deja de garantizar el neto ofertado. */
export const COMISION_MAXIMA_PCT_OFERTA = 50;

export interface PrecioDesdeNetoInput {
  /** Lo que el transportista quiere recibir, neto, en CLP enteros. */
  netoTransportistaClp: number;
  /** Tasa congelada en la carga al publicar (`comision_pct_aplicada`). */
  comisionPct: number;
}

export interface PrecioDesdeNetoOutput {
  /** Lo que ve el generador, neto de IVA. */
  precioViajeClp: number;
  comisionClp: number;
  netoTransportistaClp: number;
}

/**
 * @throws Error ante entradas inválidas: es un bug del caller, nunca un
 *   monto silencioso.
 */
export function precioViajeDesdeNeto(input: PrecioDesdeNetoInput): PrecioDesdeNetoOutput {
  const { netoTransportistaClp, comisionPct } = input;
  if (!Number.isInteger(netoTransportistaClp) || netoTransportistaClp <= 0) {
    throw new Error(
      `precioViajeDesdeNeto: netoTransportistaClp debe ser entero > 0 (recibido ${netoTransportistaClp})`,
    );
  }
  if (
    !Number.isFinite(comisionPct) ||
    comisionPct < 0 ||
    comisionPct > COMISION_MAXIMA_PCT_OFERTA
  ) {
    throw new Error(
      `precioViajeDesdeNeto: comisionPct fuera de rango [0,${COMISION_MAXIMA_PCT_OFERTA}] (recibido ${comisionPct})`,
    );
  }

  const precioViajeClp = Math.round(netoTransportistaClp / (1 - comisionPct / 100));
  const liquidacion = calcularLiquidacionV4({ precioViajeClp, comisionPct });
  if (liquidacion.precioTransportistaClp !== netoTransportistaClp) {
    throw new Error(
      `precioViajeDesdeNeto: el precio ${precioViajeClp} liquida ${liquidacion.precioTransportistaClp} y no los ${netoTransportistaClp} ofertados (tasa ${comisionPct})`,
    );
  }
  return {
    precioViajeClp,
    comisionClp: precioViajeClp - netoTransportistaClp,
    netoTransportistaClp,
  };
}
