/**
 * Datos de transporte para la guía de despacho del generador
 * (`.specs/datos-guia-despacho`; Resolución Exenta SII N.º 144 de 2026).
 *
 * Función pura: arma lo que el generador copia en su guía o factura a partir
 * de la asignación. Lo que todavía no existe (conductor o camión sin asignar)
 * va `null`; nunca se inventa.
 */

import { comunaPorCodigo } from '@booster-ai/shared-schemas';

const ESTADOS_CON_DATOS = new Set(['asignado', 'en_proceso', 'entregado']);
const ZONA = 'America/Santiago';

export interface DatosGuiaDespacho {
  transportista: { rut: string; razon_social: string | null };
  /** Null mientras el transportista no asigne conductor. `rut` null si su cuenta aún no lo tiene. */
  conductor: { nombre: string | null; rut: string | null } | null;
  /** Null mientras no haya camión asignado. */
  patente: string | null;
  origen: { direccion: string; comuna: string | null };
  destino: { direccion: string; comuna: string | null };
  /** `YYYY-MM-DD` del inicio de la ventana de retiro, en hora de Chile. */
  fecha_salida: string | null;
}

export interface EntradaDatosGuia {
  tripStatus: string;
  transportistaRut: string | null;
  transportistaRazonSocial: string | null;
  conductorNombre: string | null;
  conductorRut: string | null;
  patente: string | null;
  origenDireccion: string;
  origenComunaCode: string | null;
  destinoDireccion: string;
  destinoComunaCode: string | null;
  retiroDesde: Date | null;
}

/** Un RUT provisorio (`pending-rut:…`) es un marcador interno, no una cédula. */
function rutReal(rut: string | null): string | null {
  return rut && !rut.startsWith('pending-rut:') ? rut : null;
}

function comuna(code: string | null): string | null {
  return code ? (comunaPorCodigo(code)?.name ?? null) : null;
}

function fechaEnChile(fecha: Date | null): string | null {
  if (!fecha || Number.isNaN(fecha.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(fecha);
}

export function armarDatosGuia(e: EntradaDatosGuia): DatosGuiaDespacho | null {
  if (!ESTADOS_CON_DATOS.has(e.tripStatus) || !e.transportistaRut) {
    return null;
  }
  const hayConductor = e.conductorNombre !== null || e.conductorRut !== null;
  return {
    transportista: { rut: e.transportistaRut, razon_social: e.transportistaRazonSocial },
    conductor: hayConductor ? { nombre: e.conductorNombre, rut: rutReal(e.conductorRut) } : null,
    patente: e.patente,
    origen: { direccion: e.origenDireccion, comuna: comuna(e.origenComunaCode) },
    destino: { direccion: e.destinoDireccion, comuna: comuna(e.destinoComunaCode) },
    fecha_salida: fechaEnChile(e.retiroDesde),
  };
}
