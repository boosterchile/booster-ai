import {
  type PrecioDeOferta,
  maximoNetoTransportista,
  precioDeOfertaDeTransportista,
} from '@booster-ai/pricing-engine';

/**
 * El precio en la forma «Pido ofertas» (ADR-095 §3;
 * `.specs/asignacion-el-generador-elige`, frente 6). Funciones puras sobre los
 * campos de la carga.
 *
 * El transportista oferta lo que quiere recibir y es lo único que su oferta
 * guarda. El precio del viaje, que es lo que ve y paga el generador, sale de
 * esa oferta y de la tasa congelada en la carga al publicar.
 */

interface CargaQuePideOfertas {
  formaAsignacion: string;
  /** `viajes.comision_pct_aplicada` (numeric → texto). */
  comisionPctAplicada: string | null;
  /** Máximo del generador, precio del viaje. NULL = sin tope. */
  precioMaximoClp: number | null;
}

/** Una carga que pide ofertas sin tasa congelada no puede recibir precios. */
export class CargaSinTasaCongeladaError extends Error {
  constructor() {
    super('carga «Pido ofertas» sin tasa congelada');
    this.name = 'CargaSinTasaCongeladaError';
  }
}

function tasaDe(carga: CargaQuePideOfertas): number {
  if (carga.comisionPctAplicada == null) {
    throw new CargaSinTasaCongeladaError();
  }
  return Number(carga.comisionPctAplicada);
}

/**
 * Lo más que puede pedir el transportista, ya convertido a lo que recibe
 * (decisión 5). NULL si la carga no pide ofertas o el generador no puso tope.
 */
export function maximoARecibir(carga: CargaQuePideOfertas): number | null {
  if (carga.formaAsignacion !== 'pido_ofertas' || carga.precioMaximoClp === null) {
    return null;
  }
  return maximoNetoTransportista({
    precioMaximoClp: carga.precioMaximoClp,
    comisionPct: tasaDe(carga),
  });
}

/** Valida lo que pide el transportista contra la tasa y el tope de la carga. */
export function evaluarOfertaDePrecio(carga: CargaQuePideOfertas, netoClp: number): PrecioDeOferta {
  return precioDeOfertaDeTransportista({
    netoClp,
    comisionPct: tasaDe(carga),
    precioMaximoClp: carga.precioMaximoClp,
  });
}

/**
 * Precio del viaje de una postulación: lo que ve el generador y lo que queda
 * en la carga cuando la elige. NULL si la carga no pide ofertas (su precio ya
 * está publicado).
 *
 * @throws Error si la postulación no tiene un precio válido: una postulación
 *   de «Pido ofertas» sin precio es un estado que no debe existir.
 */
export function precioViajeDePostulacion(
  carga: CargaQuePideOfertas,
  netoOfertadoClp: number | null,
): number | null {
  if (carga.formaAsignacion !== 'pido_ofertas') {
    return null;
  }
  if (netoOfertadoClp === null) {
    throw new Error('postulación de «Pido ofertas» sin precio');
  }
  const precio = evaluarOfertaDePrecio(carga, netoOfertadoClp);
  if (!precio.ok) {
    throw new Error(`postulación de «Pido ofertas» con precio no válido (${precio.motivo})`);
  }
  return precio.precioViajeClp;
}
