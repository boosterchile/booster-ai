/**
 * @booster-ai/fuel-report — los informes de combustible descargables
 * (`.specs/informe-combustible-descargable`). Puro: recibe el análisis
 * guardado y devuelve el PDF.
 */
import { type EntradaInformePeriodo, modeloInformePeriodo } from './modelo-informe-periodo.js';
import { generarPdfInformePeriodo } from './pdf-informe-periodo.js';

export * from './modelo-informe-periodo.js';
export { partirEnLineas } from './lienzo.js';
export { generarPdfInformePeriodo } from './pdf-informe-periodo.js';

/** El PDF del informe del período de un camión. */
export function informePeriodoPdf(entrada: EntradaInformePeriodo): Promise<Uint8Array> {
  return generarPdfInformePeriodo(modeloInformePeriodo(entrada), entrada.emitidoEn);
}
