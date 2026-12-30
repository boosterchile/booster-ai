/**
 * Errores de red transitorios del navegador: `fetch` no alcanzó a obtener una
 * respuesta (sin señal, wifi que cae, pestaña que navega o se cierra con la
 * petición en curso). No traen status HTTP ni cuerpo: el API ni siquiera
 * contestó.
 *
 * Cada navegador lo dice distinto:
 *  - Chrome / Edge: `TypeError: Failed to fetch`
 *  - Safari / iOS: `TypeError: Load failed`
 *  - Firefox: `TypeError: NetworkError when attempting to fetch resource.`
 *  - petición cancelada: `AbortError` (DOMException o Error con ese nombre)
 *
 * Un `ApiError` (respuesta 4xx/5xx), un `CuerpoJsonInvalidoError` o un error
 * de validación de la respuesta NO son errores de red: el API contestó y eso
 * hay que verlo. Tampoco cualquier `TypeError`: solo los de estos mensajes.
 */

const MENSAJES_DE_RED: readonly RegExp[] = [
  /^Failed to fetch$/,
  /^Load failed$/,
  /^NetworkError\b/,
];

/** `DOMException` no siempre hereda de `Error` (jsdom, WebViews viejos). */
function esDomException(error: unknown): error is DOMException {
  return typeof DOMException !== 'undefined' && error instanceof DOMException;
}

export function esErrorDeRed(error: unknown): boolean {
  if (esDomException(error)) {
    return error.name === 'AbortError';
  }
  if (!(error instanceof Error)) {
    return false;
  }
  if (error.name === 'AbortError') {
    return true;
  }
  if (error.name !== 'TypeError') {
    return false;
  }
  const mensaje = error.message.trim();
  return MENSAJES_DE_RED.some((re) => re.test(mensaje));
}
