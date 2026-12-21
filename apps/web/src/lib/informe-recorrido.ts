import { ApiError, api } from './api-client.js';
import { entregarAlNavegador } from './subir-documento.js';

/**
 * El informe de recorrido en PDF (`.specs/informe-recorrido-descargable`): el
 * tope del rango, sus frases y la descarga. Lo usan la pantalla «Recorrido» de
 * la empresa y el bloque «Recorrido» de la ficha de «Flota», en el panel.
 */

/**
 * Rango máximo del informe (D2). Espejo MANUAL de `MAX_DIAS_INFORME_RECORRIDO`
 * en apps/api/src/services/informe-recorrido-de-vehiculo.ts: 7 días, más la
 * hora del día en que Chile atrasa el reloj.
 */
export const MAX_DIAS_INFORME = 7;
export const MAX_RANGO_INFORME_MS = (MAX_DIAS_INFORME * 24 + 1) * 60 * 60 * 1000;
export const AVISO_RANGO_INFORME = `El informe cubre hasta ${MAX_DIAS_INFORME} días. Acorta el rango para descargarlo.`;
/** Para el personal de Booster cuyo rol no tiene el permiso (ADR-102). */
export const AVISO_SIN_PERMISO_INFORME = 'Tu rol no permite descargar el informe de recorrido.';

/**
 * `YYYY-MM-DDTHH:mm` en hora LOCAL del navegador, para los
 * `<input type="datetime-local">`. El operador (en Chile) ve/edita su hora
 * local; la conversión a UTC la hace `localInputToIso`.
 */
export function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Interpreta el valor del `datetime-local` (hora local del navegador → zona
 * del SO, DST incluido) y lo convierte a ISO UTC para la query. Devuelve `null`
 * si el valor es inválido (input vacío), para no romper el render.
 */
export function localInputToIso(local: string): string | null {
  const ms = new Date(local).getTime();
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** El día (`YYYY-MM-DD`) de un instante en hora de Chile, como lo nombra el api. */
export function diaEnChile(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date(iso));
}

/** Qué se puede hacer con el rango elegido: descargar, o por qué no. */
export function estadoDelRango(
  desdeIso: string | null,
  hastaIso: string | null,
): { descargable: boolean; muyAmplio: boolean } {
  if (desdeIso === null || hastaIso === null) {
    return { descargable: false, muyAmplio: false };
  }
  const duracionMs = new Date(hastaIso).getTime() - new Date(desdeIso).getTime();
  const muyAmplio = duracionMs > MAX_RANGO_INFORME_MS;
  return { descargable: duracionMs > 0 && !muyAmplio, muyAmplio };
}

/** Pide el PDF a `ruta` con el rango y lo entrega al navegador. */
export async function descargarInformeRecorrido(opts: {
  /** Ruta del api sin query: la de la empresa o la del panel. */
  ruta: string;
  patente: string;
  desdeIso: string;
  hastaIso: string;
}): Promise<void> {
  const pdf = await api.getBlob(
    `${opts.ruta}?desde=${encodeURIComponent(opts.desdeIso)}&hasta=${encodeURIComponent(opts.hastaIso)}`,
  );
  entregarAlNavegador(pdf, `informe-recorrido-${opts.patente}-${diaEnChile(opts.desdeIso)}.pdf`);
}

/** La frase para un error de la descarga. */
export function mensajeDeErrorInforme(error: unknown): string {
  if (error instanceof ApiError && error.code === 'rango_muy_amplio') {
    return AVISO_RANGO_INFORME;
  }
  if (error instanceof ApiError && error.code === 'permiso_requerido') {
    return AVISO_SIN_PERMISO_INFORME;
  }
  return 'No se pudo descargar el informe. Inténtalo de nuevo.';
}
