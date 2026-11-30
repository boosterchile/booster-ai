/**
 * Precio que ve y acuerda el transportista (ADR-094 §1; frente 3 de
 * `.specs/comision-dentro-del-precio`).
 *
 * En una carga que congeló tasa al publicar (`viajes.comision_pct_aplicada`),
 * `viajes.precio_propuesto_clp` es el precio del viaje: lo que paga el
 * generador. El transportista recibe ese precio menos la comisión, y eso es
 * lo único que su oferta y su asignación llevan; nunca el precio del viaje.
 *
 * En una carga sin tasa congelada (publicada antes de la regla), el precio
 * publicado ya era el del transportista y pasa sin cambio.
 *
 * Función pura. El redondeo es el de `calcularLiquidacionV4`, para que la
 * oferta, la asignación y la liquidación den el mismo peso.
 */

import { calcularLiquidacionV4 } from '@booster-ai/pricing-engine';

export function precioOfertaTransportista(input: {
  /** `viajes.precio_propuesto_clp`. */
  precioPublicadoClp: number | null;
  /** `viajes.comision_pct_aplicada` (numeric → texto). Null = carga sin tasa congelada. */
  comisionPctAplicada: string | null | undefined;
}): number | null {
  const { precioPublicadoClp, comisionPctAplicada } = input;
  if (precioPublicadoClp == null) {
    return null;
  }
  if (comisionPctAplicada == null) {
    return precioPublicadoClp;
  }
  // Una tasa ilegible no se trata como 0: `calcularLiquidacionV4` lanza y la
  // oferta no se crea con un monto equivocado.
  return calcularLiquidacionV4({
    precioViajeClp: precioPublicadoClp,
    comisionPct: Number(comisionPctAplicada),
  }).precioTransportistaClp;
}
