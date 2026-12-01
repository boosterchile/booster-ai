import {
  type FormaAsignacion,
  INVITADOS_POR_DEFECTO,
  formaPorDefecto,
  formasDisponibles,
  modalidadPorPlazo,
  plazoEleccion,
} from '@booster-ai/matching-algorithm';
import type { AsignacionInput } from '@booster-ai/shared-schemas';

/**
 * Qué forma de asignar queda guardada en una carga al publicarla (ADR-095 §1;
 * `.specs/asignacion-el-generador-elige`, frente 3). Función pura.
 *
 * Sin pedido, o con `automatica`, la carga queda como siempre. Las demás
 * formas exigen que el PO las haya encendido (`ASIGNACION_FORMAS_ACTIVAS`) y
 * que su flujo exista: hoy solo «Elijo yo».
 */

/** Formas cuyo flujo ya está construido, además de la automática. */
export const FORMAS_CONSTRUIDAS: readonly FormaAsignacion[] = ['elijo_yo'];

export interface AsignacionGuardada {
  formaAsignacion: FormaAsignacion;
  plazoEleccionHasta: Date | null;
  /** NULL = todos los que cumplen (o no aplica, en la automática). */
  invitadosMax: number | null;
}

export type ResultadoAsignacionAlPublicar =
  | { ok: true; valores: AsignacionGuardada }
  | {
      ok: false;
      code: 'forma_no_activa' | 'forma_no_disponible' | 'sin_tiempo_para_elegir' | 'plazo_invalido';
    };

const AUTOMATICA: AsignacionGuardada = {
  formaAsignacion: 'automatica',
  plazoEleccionHasta: null,
  invitadosMax: null,
};

export function resolverAsignacionAlPublicar(input: {
  pedido: AsignacionInput | undefined;
  publicadaEn: Date;
  inicioVentana: Date;
  formasActivas: readonly string[];
}): ResultadoAsignacionAlPublicar {
  const { pedido, publicadaEn, inicioVentana, formasActivas } = input;
  if (!pedido || pedido.forma === 'automatica') {
    return { ok: true, valores: AUTOMATICA };
  }
  if (!formasActivas.includes(pedido.forma)) {
    return { ok: false, code: 'forma_no_activa' };
  }
  if (!FORMAS_CONSTRUIDAS.includes(pedido.forma)) {
    return { ok: false, code: 'forma_no_disponible' };
  }
  const momentos = { publicadaEn, inicioVentana };
  if (!formasDisponibles(momentos).includes(pedido.forma)) {
    return { ok: false, code: 'sin_tiempo_para_elegir' };
  }
  const plazo = plazoEleccion({
    ...momentos,
    ...(pedido.plazo_minutos !== undefined ? { minutos: pedido.plazo_minutos } : {}),
  });
  if (!plazo.ok) {
    return { ok: false, code: plazo.motivo };
  }
  return {
    ok: true,
    valores: {
      formaAsignacion: pedido.forma,
      plazoEleccionHasta: plazo.hasta,
      invitadosMax:
        pedido.invitados === 'todos' ? null : (pedido.invitados ?? INVITADOS_POR_DEFECTO),
    },
  };
}

export interface FormasParaPublicar {
  /** `inmediata` o `programada`, por el umbral de 24 horas. */
  modalidad: 'inmediata' | 'programada';
  /** Formas que el generador puede elegir para esta carga. */
  formas: FormaAsignacion[];
  /** La que se propone marcada. */
  por_defecto: FormaAsignacion;
  /** Plazo para elegir que se propone, en minutos. NULL si no queda tiempo. */
  plazo_por_defecto_minutos: number | null;
  invitados_por_defecto: number;
}

/** Lo que la pantalla de publicar ofrece en «Cómo se asigna». */
export function formasParaPublicar(input: {
  ahora: Date;
  inicioVentana: Date;
  formasActivas: readonly string[];
}): FormasParaPublicar {
  const momentos = { publicadaEn: input.ahora, inicioVentana: input.inicioVentana };
  const modalidad = modalidadPorPlazo(momentos);
  const porTiempo = formasDisponibles(momentos);
  const formas: FormaAsignacion[] = [
    'automatica',
    ...FORMAS_CONSTRUIDAS.filter((f) => input.formasActivas.includes(f) && porTiempo.includes(f)),
  ];
  const sugerida = formaPorDefecto(modalidad);
  const plazo = plazoEleccion(momentos);
  return {
    modalidad,
    formas,
    por_defecto: formas.includes(sugerida) ? sugerida : 'automatica',
    plazo_por_defecto_minutos: plazo.ok
      ? Math.round((plazo.hasta.getTime() - input.ahora.getTime()) / 60_000)
      : null,
    invitados_por_defecto: INVITADOS_POR_DEFECTO,
  };
}
