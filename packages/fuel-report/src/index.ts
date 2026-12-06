/**
 * @booster-ai/fuel-report — los informes de combustible descargables
 * (`.specs/informe-combustible-descargable`). Puro: recibe el análisis
 * guardado y devuelve el PDF.
 */
import {
  type EntradaInformeDesviacion,
  modeloInformeDesviacion,
} from './modelo-informe-desviacion.js';
import { type EntradaInformePeriodo, modeloInformePeriodo } from './modelo-informe-periodo.js';
import { generarPdfInformeDesviacion } from './pdf-informe-desviacion.js';
import { generarPdfInformePeriodo } from './pdf-informe-periodo.js';

export * from './modelo-informe-desviacion.js';
export * from './modelo-informe-periodo.js';
export { generarPdfInformeDesviacion } from './pdf-informe-desviacion.js';
export { partirEnLineas } from './lienzo.js';
export { generarPdfInformePeriodo } from './pdf-informe-periodo.js';

/** El PDF del informe del período de un camión. */
export function informePeriodoPdf(entrada: EntradaInformePeriodo): Promise<Uint8Array> {
  return generarPdfInformePeriodo(modeloInformePeriodo(entrada), entrada.emitidoEn);
}

/** El PDF del informe de una desviación guardada. */
export function informeDesviacionPdf(entrada: EntradaInformeDesviacion): Promise<Uint8Array> {
  return generarPdfInformeDesviacion(modeloInformeDesviacion(entrada), entrada.emitidoEn);
}
