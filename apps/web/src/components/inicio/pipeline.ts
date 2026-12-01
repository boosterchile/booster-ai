export type PipelineGenerador = 'buscando' | 'asignada' | 'en_camino' | 'entregada' | 'fuera';

// `esperando_eleccion` (ADR-095): hay postulantes pero todavía ningún transportista.
const BUSCANDO = new Set([
  'esperando_match',
  'emparejando',
  'ofertas_enviadas',
  'esperando_eleccion',
]);

export function pipelineDe(status: string): PipelineGenerador {
  if (BUSCANDO.has(status)) {
    return 'buscando';
  }
  if (status === 'asignado') {
    return 'asignada';
  }
  if (status === 'en_proceso') {
    return 'en_camino';
  }
  if (status === 'entregado') {
    return 'entregada';
  }
  return 'fuera';
}
