/**
 * Reglas puras de la foto de entrega (`.specs/foto-entrega/` §2).
 */

/** Tamaño máximo de la foto: una foto de teléfono comprimida cabe holgada. */
export const MAX_FOTO_ENTREGA_BYTES = 8 * 1024 * 1024;

/** Tras confirmar la entrega, cuánto tiempo más se acepta la foto. */
export const VENTANA_FOTO_TRAS_ENTREGA_MS = 30 * 60_000;

/**
 * ¿Se puede subir la foto ahora? Con el viaje abierto (`asignado` o
 * `recogido`) siempre; entregado, solo dentro de la ventana; cancelado, nunca.
 */
export function ventanaFotoEntregaAbierta(
  estadoAsignacion: string,
  entregadoEn: Date | null,
  ahora: Date,
): boolean {
  if (estadoAsignacion === 'asignado' || estadoAsignacion === 'recogido') {
    return true;
  }
  if (estadoAsignacion === 'entregado' && entregadoEn) {
    return ahora.getTime() - entregadoEn.getTime() <= VENTANA_FOTO_TRAS_ENTREGA_MS;
  }
  return false;
}
