import {
  type FormaAsignacion,
  INVITADOS_POR_DEFECTO,
  formaPorDefecto,
  formasDisponibles,
  modalidadPorPlazo,
  plazoEleccion,
  plazoInvitacionDirecta,
} from '@booster-ai/matching-algorithm';
import type { AsignacionInput } from '@booster-ai/shared-schemas';

/**
 * Qué forma de asignar queda guardada en una carga al publicarla (ADR-095 §1;
 * `.specs/asignacion-el-generador-elige`, frente 3). Función pura.
 *
 * Sin pedido, o con `automatica`, la carga queda como siempre. Las demás
 * formas exigen que el PO las haya encendido (`ASIGNACION_FORMAS_ACTIVAS`).
 * «Pido ofertas» exige además los precios nuevos (`PRICING_V3_ACTIVATED`):
 * sin tasa congelada en la carga no se puede pasar de lo que pide el
 * transportista a lo que paga el generador.
 */

/** Las formas que enciende el PO, en el orden en que se ofrecen. */
const FORMAS_QUE_SE_ENCIENDEN: readonly FormaAsignacion[] = ['elijo_yo', 'pido_ofertas', 'directa'];

/** Una forma encendida que hoy se puede usar. */
function formaUsable(
  forma: FormaAsignacion,
  input: { formasActivas: readonly string[]; preciosNuevosActivos?: boolean | undefined },
): boolean {
  return (
    input.formasActivas.includes(forma) &&
    (forma !== 'pido_ofertas' || input.preciosNuevosActivos === true)
  );
}

/** Formas a las que puede pasar una carga «Directa» si el invitado no acepta. */
export type FormaSiguiente = 'automatica' | 'elijo_yo';

/**
 * Lo que quien llama sabe del transportista invitado: si el generador ya tuvo
 * un viaje entregado con él (criterio 8) y si hoy puede recibir cargas (activo,
 * con el servicio de ofertas y sin suspensión).
 */
export interface InvitadoDirecta {
  conocido: boolean;
  disponible: boolean;
}

export interface AsignacionGuardada {
  formaAsignacion: FormaAsignacion;
  plazoEleccionHasta: Date | null;
  /** NULL = todos los que cumplen (o no aplica, en la automática). */
  invitadosMax: number | null;
  /** Solo en «Directa»: a quién se invita. */
  transportistaInvitadoEmpresaId?: string;
  /** Solo en «Directa»: a qué forma pasa la carga si el invitado no acepta. */
  formaSiNoAcepta?: FormaSiguiente;
  /** Solo en «Pido ofertas»: precio del viaje máximo. NULL = sin tope. */
  precioMaximoClp?: number | null;
}

export type ResultadoAsignacionAlPublicar =
  | { ok: true; valores: AsignacionGuardada }
  | {
      ok: false;
      code:
        | 'forma_no_activa'
        | 'precios_nuevos_no_activos'
        | 'sin_tiempo_para_elegir'
        | 'plazo_invalido'
        | 'falta_transportista_invitado'
        | 'transportista_no_conocido'
        | 'transportista_no_disponible'
        | 'forma_siguiente_no_disponible';
    };

/**
 * Formas a las que puede pasar una carga «Directa»: siempre la automática, y
 * «Elijo yo» si está encendida y queda tiempo para elegir. Por defecto, la que
 * corresponde al tipo de carga (decisión 6 de la spec).
 */
export function formasSiguientes(input: {
  publicadaEn: Date;
  inicioVentana: Date;
  formasActivas: readonly string[];
}): { formas: FormaSiguiente[]; por_defecto: FormaSiguiente } {
  const momentos = { publicadaEn: input.publicadaEn, inicioVentana: input.inicioVentana };
  const conElijoYo =
    input.formasActivas.includes('elijo_yo') && formasDisponibles(momentos).includes('elijo_yo');
  const formas: FormaSiguiente[] = conElijoYo ? ['automatica', 'elijo_yo'] : ['automatica'];
  const sugerida = formaPorDefecto(modalidadPorPlazo(momentos));
  return { formas, por_defecto: sugerida === 'elijo_yo' && conElijoYo ? 'elijo_yo' : 'automatica' };
}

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
  /** Solo para «Directa»: lo que se sabe del invitado. Ausente = no es conocido. */
  invitado?: InvitadoDirecta | undefined;
  /** `PRICING_V3_ACTIVATED`: sin él no hay «Pido ofertas». */
  preciosNuevosActivos?: boolean | undefined;
}): ResultadoAsignacionAlPublicar {
  const { pedido, publicadaEn, inicioVentana, formasActivas } = input;
  if (!pedido || pedido.forma === 'automatica') {
    return { ok: true, valores: AUTOMATICA };
  }
  if (!formasActivas.includes(pedido.forma)) {
    return { ok: false, code: 'forma_no_activa' };
  }
  if (!formaUsable(pedido.forma, input)) {
    return { ok: false, code: 'precios_nuevos_no_activos' };
  }
  const momentos = { publicadaEn, inicioVentana };
  if (pedido.forma === 'directa') {
    if (!pedido.transportista_empresa_id) {
      return { ok: false, code: 'falta_transportista_invitado' };
    }
    if (!input.invitado?.conocido) {
      return { ok: false, code: 'transportista_no_conocido' };
    }
    if (!input.invitado.disponible) {
      return { ok: false, code: 'transportista_no_disponible' };
    }
    const siguientes = formasSiguientes({ ...momentos, formasActivas });
    const siguiente = pedido.si_no_acepta ?? siguientes.por_defecto;
    if (!siguientes.formas.includes(siguiente)) {
      return { ok: false, code: 'forma_siguiente_no_disponible' };
    }
    const invitacion = plazoInvitacionDirecta({
      ...momentos,
      ...(pedido.plazo_minutos !== undefined ? { minutos: pedido.plazo_minutos } : {}),
    });
    if (!invitacion.ok) {
      return { ok: false, code: invitacion.motivo };
    }
    return {
      ok: true,
      valores: {
        formaAsignacion: 'directa',
        plazoEleccionHasta: invitacion.hasta,
        invitadosMax: null,
        transportistaInvitadoEmpresaId: pedido.transportista_empresa_id,
        formaSiNoAcepta: siguiente,
      },
    };
  }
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
      ...(pedido.forma === 'pido_ofertas'
        ? { precioMaximoClp: pedido.precio_maximo_clp ?? null }
        : {}),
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
  /** A qué forma puede pasar una carga «Directa» si el invitado no acepta. */
  si_no_acepta: { formas: FormaSiguiente[]; por_defecto: FormaSiguiente };
}

/** Lo que la pantalla de publicar ofrece en «Cómo se asigna». */
export function formasParaPublicar(input: {
  ahora: Date;
  inicioVentana: Date;
  formasActivas: readonly string[];
  /** `PRICING_V3_ACTIVATED`: sin él no se ofrece «Pido ofertas». */
  preciosNuevosActivos?: boolean | undefined;
}): FormasParaPublicar {
  const momentos = { publicadaEn: input.ahora, inicioVentana: input.inicioVentana };
  const modalidad = modalidadPorPlazo(momentos);
  const porTiempo = formasDisponibles(momentos);
  const formas: FormaAsignacion[] = [
    'automatica',
    ...FORMAS_QUE_SE_ENCIENDEN.filter((f) => formaUsable(f, input) && porTiempo.includes(f)),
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
    si_no_acepta: formasSiguientes({ ...momentos, formasActivas: input.formasActivas }),
  };
}
