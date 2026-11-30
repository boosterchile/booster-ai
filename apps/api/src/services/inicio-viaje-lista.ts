/**
 * Campos del listado de viajes para el Inicio del generador.
 * Una fila por viaje (la asignación es 1:1). El avance es un hito
 * operativo, no la posición GPS: el seguimiento vivo sigue en el detalle.
 */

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

/** 50 asignada, 75 en ruta, 100 entregada. null si todavía no hay match medible. */
export function avanceHito(status: string, assignmentStatus: string | null): number | null {
  if (status === 'entregado' || assignmentStatus === 'entregado') {
    return 100;
  }
  if (status === 'en_proceso' || assignmentStatus === 'recogido') {
    return 75;
  }
  if (status === 'asignado' || assignmentStatus === 'asignado') {
    return 50;
  }
  return null;
}

function numero(valor: unknown): number | null {
  if (typeof valor === 'number' && Number.isFinite(valor)) {
    return valor;
  }
  if (typeof valor === 'string' && valor.trim().length > 0) {
    const n = Number(valor);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Una fila por viaje. Si un join repite el id, se queda la primera. */
export function filasListaUnicas<T extends { id?: unknown }>(rows: readonly T[]): T[] {
  const vistos = new Set<string>();
  const unicos: T[] = [];
  for (const row of rows) {
    if (typeof row.id !== 'string' || row.id.length === 0) {
      unicos.push(row);
      continue;
    }
    if (vistos.has(row.id)) {
      continue;
    }
    vistos.add(row.id);
    unicos.push(row);
  }
  return unicos;
}

export function serializarFilaLista<T extends object>(
  row: T & {
    status?: unknown;
    assignment_status?: unknown;
    transportista_nombre?: unknown;
    ofertas_pendientes?: unknown;
  },
): T & {
  transportista_nombre: string | null;
  assignment_status: string | null;
  ofertas_pendientes: number | null;
  avance_pct: number | null;
} {
  const status = typeof row.status === 'string' ? row.status : '';
  const assignment =
    typeof row.assignment_status === 'string' && row.assignment_status !== 'cancelado'
      ? row.assignment_status
      : null;
  const nombre =
    assignment && typeof row.transportista_nombre === 'string' ? row.transportista_nombre : null;
  return {
    ...row,
    transportista_nombre: nombre,
    assignment_status: assignment,
    ofertas_pendientes: numero(row.ofertas_pendientes),
    avance_pct: avanceHito(status, assignment),
  };
}
