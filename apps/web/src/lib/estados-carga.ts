/**
 * Estados de una carga y de una oferta como los entrega el API, con el texto
 * y el color de cada uno. Espejo de `ESTADOS_VIAJE`
 * (`packages/trip-state-machine`) y del enum `estado_oferta` del esquema: la
 * prueba `estados-carga.test.ts` falla si un estado nuevo queda sin texto.
 */
export const ESTADOS_CARGA = [
  'borrador',
  'esperando_match',
  'emparejando',
  'ofertas_enviadas',
  'esperando_eleccion',
  'asignado',
  'en_proceso',
  'entregado',
  'cancelado',
  'expirado',
] as const;

export type TripStatus = (typeof ESTADOS_CARGA)[number];

export const STATUS_LABELS: Record<TripStatus, string> = {
  borrador: 'Borrador',
  esperando_match: 'Buscando transportista',
  emparejando: 'Emparejando',
  ofertas_enviadas: 'Ofertas enviadas',
  // ADR-095: hay postulantes y falta que el generador elija.
  esperando_eleccion: 'Esperando tu elección',
  asignado: 'Asignado',
  en_proceso: 'En proceso',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
  expirado: 'Sin match',
};

export const STATUS_COLORS: Record<TripStatus, string> = {
  borrador: 'bg-neutral-100 text-neutral-600',
  esperando_match: 'bg-amber-50 text-amber-700',
  emparejando: 'bg-amber-50 text-amber-700',
  ofertas_enviadas: 'bg-primary-50 text-primary-700',
  esperando_eleccion: 'bg-amber-50 text-amber-700',
  asignado: 'bg-primary-50 text-primary-700',
  en_proceso: 'bg-primary-50 text-primary-700',
  entregado: 'bg-success-50 text-success-700',
  cancelado: 'bg-neutral-100 text-neutral-600',
  expirado: 'bg-neutral-100 text-neutral-600',
};

/** Cargas vivas: van arriba en «Mis cargas»; el resto es historial. */
export const ESTADOS_CARGA_ACTIVOS: ReadonlySet<TripStatus> = new Set([
  'borrador',
  'esperando_match',
  'emparejando',
  'ofertas_enviadas',
  'esperando_eleccion',
  'asignado',
  'en_proceso',
]);

/** Espejo del enum `estado_oferta`. */
export const ESTADOS_OFERTA = [
  'pendiente',
  'aceptada',
  'rechazada',
  'expirada',
  'reemplazada',
  'postulada',
  'elegida',
  'retirada',
] as const;

export type OfferStatus = (typeof ESTADOS_OFERTA)[number];
