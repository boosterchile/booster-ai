/**
 * @booster-ai/fuel-report — los informes descargables de un camión: los de
 * combustible (`.specs/informe-combustible-descargable`) y el de recorrido
 * (`.specs/informe-recorrido-descargable`). Puro: recibe los datos y devuelve
 * el PDF.
 */
import {
  type EntradaInformeDesviacion,
  modeloInformeDesviacion,
} from './modelo-informe-desviacion.js';
import { type EntradaInformePeriodo, modeloInformePeriodo } from './modelo-informe-periodo.js';
import {
  type EntradaInformeRecorrido,
  modeloInformeRecorrido,
} from './modelo-informe-recorrido.js';
import { generarPdfInformeDesviacion } from './pdf-informe-desviacion.js';
import { generarPdfInformePeriodo } from './pdf-informe-periodo.js';
import { generarPdfInformeRecorrido } from './pdf-informe-recorrido.js';

export * from './modelo-informe-desviacion.js';
export * from './modelo-informe-periodo.js';
export * from './modelo-informe-recorrido.js';
export * from './tramos-recorrido.js';
export { generarPdfInformeRecorrido } from './pdf-informe-recorrido.js';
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

/** El PDF del informe de recorrido de un camión en un rango de fechas. */
export function informeRecorridoPdf(entrada: EntradaInformeRecorrido): Promise<Uint8Array> {
  return generarPdfInformeRecorrido(modeloInformeRecorrido(entrada), entrada.emitidoEn);
}
