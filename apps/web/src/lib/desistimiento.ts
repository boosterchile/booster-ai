/**
 * Textos y reglas de pantalla del desistimiento (ADR-095 §4;
 * `.specs/asignacion-el-generador-elige`, frente 4). La regla que decide es la
 * del api (`packages/matching-algorithm`): acá solo se anticipa al usuario lo
 * que va a pasar.
 */

export const CAUSAS_DESISTIMIENTO = [
  'averia_o_accidente_vehiculo',
  'orden_de_autoridad',
  'corte_de_ruta',
  'enfermedad_o_accidente_conductor',
] as const;
export type CausaDesistimiento = (typeof CAUSAS_DESISTIMIENTO)[number];

export const TEXTO_CAUSA: Record<CausaDesistimiento, string> = {
  averia_o_accidente_vehiculo: 'Avería o accidente del vehículo',
  orden_de_autoridad: 'Orden de autoridad',
  corte_de_ruta: 'Corte de ruta',
  enfermedad_o_accidente_conductor: 'Enfermedad o accidente del conductor',
};

export function textoCausa(causa: string | null): string | null {
  return causa && causa in TEXTO_CAUSA ? TEXTO_CAUSA[causa as CausaDesistimiento] : causa;
}

const DOS_HORAS_MS = 2 * 3_600_000;

/** Desistir ahora sería tardío por la hora: faltan menos de 2 horas para el retiro. */
export function seriaTardio(inicioVentanaIso: string | null | undefined, ahora: Date): boolean {
  if (!inicioVentanaIso) {
    return false;
  }
  const inicio = new Date(inicioVentanaIso).getTime();
  return Number.isFinite(inicio) && inicio - ahora.getTime() < DOS_HORAS_MS;
}

const FECHA = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function fechaLarga(iso: string | null | undefined): string | null {
  if (!iso) {
    return null;
  }
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : FECHA.format(d);
}

export interface SuspensionDto {
  hasta: string | null;
  en_revision: boolean;
  puntos: number;
}

/** Lo que el desistimiento recién registrado significa para la empresa. */
export function consecuenciaEnPalabras(opts: {
  tardio: boolean;
  cuenta: boolean;
  suspension: SuspensionDto;
}): string {
  if (!opts.tardio) {
    return 'Desististe a tiempo: no tiene consecuencia para tu empresa.';
  }
  if (!opts.cuenta) {
    return 'Es un desistimiento tardío con causa declarada: no cuenta mientras Booster revisa tu respaldo. Súbelo dentro de 24 horas.';
  }
  const hasta = fechaLarga(opts.suspension.hasta);
  if (hasta) {
    return opts.suspension.en_revision
      ? `Es tu tercer desistimiento tardío en 90 días: tu empresa no recibe cargas de Booster Spot hasta el ${hasta} y Booster va a revisar la cuenta.`
      : `Es tu segundo desistimiento tardío en 90 días: tu empresa no recibe cargas de Booster Spot hasta el ${hasta}.`;
  }
  return 'Es un desistimiento tardío: queda como aviso. Con el segundo en 90 días tu empresa deja de recibir cargas de Booster Spot por 7 días.';
}

export interface DesistimientoDto {
  id: string;
  tracking_code: string;
  origen: string;
  destino: string;
  desistido_en: string;
  tardio: boolean;
  no_presentacion: boolean;
  causa: string | null;
  tiene_respaldo: boolean;
  resolucion: 'pendiente' | 'acreditada' | 'rechazada' | null;
}

/** El estado de un desistimiento, en una frase. */
export function estadoEnPalabras(d: DesistimientoDto): string {
  if (d.no_presentacion) {
    return d.resolucion === 'acreditada'
      ? 'El generador declaró que no te presentaste. Booster lo revirtió: no cuenta.'
      : 'El generador declaró que no te presentaste. Cuenta como dos desistimientos tardíos.';
  }
  if (!d.tardio) {
    return 'Desististe a tiempo. No cuenta.';
  }
  if (d.resolucion === 'pendiente') {
    return d.tiene_respaldo
      ? 'Tardío, con causa declarada y respaldo subido. Booster lo está revisando; mientras tanto no cuenta.'
      : 'Tardío, con causa declarada. Falta subir el respaldo; mientras Booster no resuelva, no cuenta.';
  }
  if (d.resolucion === 'acreditada') {
    return 'Tardío, con causa acreditada por Booster. No cuenta.';
  }
  if (d.resolucion === 'rechazada') {
    return 'Tardío. Booster no acreditó la causa: cuenta.';
  }
  return 'Tardío, sin causa declarada: cuenta.';
}
