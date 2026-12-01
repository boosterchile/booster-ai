import type { Logger } from '@booster-ai/logger';
import {
  type ClasificacionDesistimiento,
  DIAS_VENTANA_DESISTIMIENTOS,
  type DesistimientoPrevio,
  type SuspensionPorHistorial,
  clasificarDesistimiento,
  plazoEleccion,
  suspensionPorHistorial,
} from '@booster-ai/matching-algorithm';
import {
  assertTransicion,
  esDesistiblePorTransportista,
  esEstadoViaje,
} from '@booster-ai/trip-state-machine';
import { type SQL, and, desc, eq, gte, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { asignacionDelViaje, asignacionVigente } from '../db/asignacion-del-viaje.js';
import type { Db } from '../db/client.js';
import {
  type CausaDesistimiento,
  assignments,
  desistimientosTransportista,
  empresas,
  posicionesMovilConductor,
  tripEvents,
  trips,
} from '../db/schema.js';
import { sincronizarRutaDeAsignacion } from './sincronizar-ruta-de-asignacion.js';
import { invalidarSolicitudPendiente } from './solicitud-cambio-carga.js';

/**
 * Desistimiento del transportista (ADR-095 §4;
 * `.specs/asignacion-el-generador-elige`, frente 4).
 *
 * Un transportista asignado desiste antes del retiro, o el generador declara
 * que no se presentó. En los dos casos la asignación queda cancelada y
 * sustituida, la carga vuelve a `esperando_match` con las mismas condiciones
 * y queda un registro en `desistimientos_transportista`. Quien llama corre el
 * matching después del commit.
 *
 * La suspensión de la empresa se calcula de nuevo con todo su historial cada
 * vez que este cambia (`suspensionPorHistorial`): no se acumula a mano.
 */

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const DIA_MS = 24 * 3_600_000;
/** Plazo para subir el respaldo de la causa (ADR-095 §4). */
export const HORAS_PARA_EVIDENCIA = 24;

/**
 * El desistimiento cuenta para la consecuencia: es tardío y no tiene una causa
 * acreditada ni pendiente de resolver (decisión 7 de la spec: mientras Booster
 * no resuelve, no cuenta).
 */
export const desistimientoCuenta: SQL = sql`(${desistimientosTransportista.tardio} AND (${desistimientosTransportista.resolucion} IS NULL OR ${desistimientosTransportista.resolucion} = 'rechazada'))`;

export interface DesistimientoRegistrado {
  id: string;
  asignacionId: string;
  tripId: string;
  trackingCode: string;
  /** Empresa transportista que desistió o no se presentó. */
  empresaId: string;
  generadorEmpresaId: string | null;
  tardio: boolean;
  motivoTardio: 'menos_de_2_horas' | 'camion_en_camino' | 'no_presentacion' | null;
  noPresentacion: boolean;
  causa: CausaDesistimiento | null;
  suspension: SuspensionPorHistorial;
}

export type DesistirResult =
  | { ok: true; desistimiento: DesistimientoRegistrado }
  | { ok: false; code: 'assignment_not_found' }
  | { ok: false; code: 'not_desistible'; estado: string };

export type NoPresentacionResult =
  | { ok: true; desistimiento: DesistimientoRegistrado }
  | { ok: false; code: 'trip_not_found' }
  | { ok: false; code: 'not_declarable'; motivo: 'estado' | 'ventana_abierta'; estado: string };

async function historialDeEmpresa(
  tx: Tx,
  empresaId: string,
  ahora: Date,
): Promise<DesistimientoPrevio[]> {
  // Una suspensión de 30 días puede venir de un desistimiento con 90 días de
  // historia detrás: se lee el doble de la ventana.
  const desde = new Date(ahora.getTime() - 2 * DIAS_VENTANA_DESISTIMIENTOS * DIA_MS);
  const filas = await tx
    .select({
      en: desistimientosTransportista.desistidoEn,
      tardio: desistimientosTransportista.tardio,
      noPresentacion: desistimientosTransportista.noPresentacion,
      resolucion: desistimientosTransportista.resolucion,
    })
    .from(desistimientosTransportista)
    .where(
      and(
        eq(desistimientosTransportista.empresaId, empresaId),
        gte(desistimientosTransportista.desistidoEn, desde),
      ),
    );
  return filas.map((f) => ({
    en: f.en,
    tardio: f.tardio,
    noPresentacion: f.noPresentacion,
    causaAcreditada: f.resolucion === 'pendiente' || f.resolucion === 'acreditada',
  }));
}

/** Deja en la empresa la suspensión que le corresponde por su historial. */
export async function recalcularSuspension(
  tx: Tx,
  empresaId: string,
  ahora: Date,
): Promise<SuspensionPorHistorial> {
  const suspension = suspensionPorHistorial(await historialDeEmpresa(tx, empresaId, ahora), ahora);
  await tx
    .update(empresas)
    .set({ spotSuspendidaHasta: suspension.hasta, updatedAt: ahora })
    .where(eq(empresas.id, empresaId));
  return suspension;
}

/**
 * Lo común a desistir y a la no presentación, dentro de la transacción y con
 * el viaje y la asignación ya bloqueados.
 */
async function sustituirAsignacion(
  tx: Tx,
  logger: Logger,
  opts: {
    viaje: {
      id: string;
      trackingCode: string;
      status: string;
      formaAsignacion: string;
      pickupWindowStart: Date | null;
      generadorEmpresaId: string | null;
    };
    asignacion: { id: string; empresaId: string };
    ahora: Date;
    /** Quién lo registra: el transportista que desiste o el generador que declara. */
    userId: string;
    clasificacion: ClasificacionDesistimiento | { tardio: true; motivo: 'no_presentacion' };
    noPresentacion: boolean;
    causa: CausaDesistimiento | null;
    causaDetalle: string | null;
  },
): Promise<DesistimientoRegistrado> {
  const { viaje, asignacion, ahora, userId, clasificacion, noPresentacion, causa } = opts;

  const [registro] = await tx
    .insert(desistimientosTransportista)
    .values({
      asignacionId: asignacion.id,
      tripId: viaje.id,
      empresaId: asignacion.empresaId,
      desistidoEn: ahora,
      desistidoPor: noPresentacion ? null : userId,
      tardio: clasificacion.tardio,
      noPresentacion,
      causa,
      causaDetalle: causa ? opts.causaDetalle : null,
      resolucion: causa ? 'pendiente' : null,
    })
    .returning({ id: desistimientosTransportista.id });
  if (!registro) {
    throw new Error('no se registró el desistimiento');
  }

  // rls-allowlist: asignación tomada por id con FOR UPDATE por quien llama, ya autorizado.
  const canceladas = await tx
    .update(assignments)
    .set({
      status: 'cancelado',
      cancelledByActor: 'transportista',
      cancellationReason: noPresentacion ? 'no_presentacion' : (causa ?? 'desistimiento'),
      cancelledAt: ahora,
      sustituidaEn: ahora,
      updatedAt: ahora,
    })
    .where(and(eq(assignments.id, asignacion.id), eq(assignments.status, 'asignado')))
    .returning({ id: assignments.id });
  if (canceladas.length === 0) {
    throw new Error(`la asignación ${asignacion.id} cambió de estado al desistir`);
  }
  // La ruta sigue a la asignación (ADR-088): queda cancelada.
  await sincronizarRutaDeAsignacion(tx, {
    asignacionId: asignacion.id,
    origen: 'transportista_desistio',
    userId,
    logger,
  });
  await invalidarSolicitudPendiente(tx, { tripId: viaje.id, userId, motivo: 'viaje_cancelado' });

  // La carga vuelve a buscar transportista con las mismas condiciones. Si su
  // forma tiene plazo para elegir, parte uno nuevo; si ya no cabe, se asigna
  // al primero que acepte.
  let forma = viaje.formaAsignacion;
  let plazoHasta: Date | null = null;
  if (forma !== 'automatica') {
    const plazo = viaje.pickupWindowStart
      ? plazoEleccion({ publicadaEn: ahora, inicioVentana: viaje.pickupWindowStart })
      : null;
    if (plazo?.ok) {
      plazoHasta = plazo.hasta;
    } else {
      forma = 'automatica';
    }
  }
  if (esEstadoViaje(viaje.status)) {
    assertTransicion(viaje.status, 'esperando_match');
  }
  // rls-allowlist: CAS de estado del viaje bloqueado por quien llama, scoped por su id.
  const reabierto = await tx
    .update(trips)
    .set({
      status: 'esperando_match',
      formaAsignacion: forma as (typeof trips.$inferInsert)['formaAsignacion'],
      plazoEleccionHasta: plazoHasta,
      // «Pido ofertas»: el precio era el de quien desistió; la carga vuelve a
      // pedir ofertas sin precio. Si quedó automática, conserva el precio que
      // el generador ya había aceptado.
      ...(forma === 'pido_ofertas' ? { proposedPriceClp: null } : {}),
      updatedAt: ahora,
    })
    .where(and(eq(trips.id, viaje.id), eq(trips.status, 'asignado')))
    .returning({ id: trips.id });
  if (reabierto.length === 0) {
    throw new Error(`el viaje ${viaje.id} cambió de estado al desistir`);
  }

  const suspension = await recalcularSuspension(tx, asignacion.empresaId, ahora);
  const motivoTardio = clasificacion.tardio ? clasificacion.motivo : null;

  await tx.insert(tripEvents).values({
    tripId: viaje.id,
    assignmentId: asignacion.id,
    eventType: noPresentacion ? 'no_presentacion_declarada' : 'transportista_desistio',
    source: 'web',
    recordedByUserId: userId,
    payload: {
      desistimiento_id: registro.id,
      empresa_id: asignacion.empresaId,
      tardio: clasificacion.tardio,
      ...(motivoTardio ? { motivo_tardio: motivoTardio } : {}),
      ...(causa ? { causa } : {}),
      forma_al_reabrir: forma,
      suspendida_hasta: suspension.hasta?.toISOString() ?? null,
    },
  });
  logger.info(
    {
      tripId: viaje.id,
      assignmentId: asignacion.id,
      tardio: clasificacion.tardio,
      noPresentacion,
      suspendida: suspension.hasta !== null,
    },
    noPresentacion ? 'no presentación declarada' : 'transportista desistió del viaje',
  );

  return {
    id: registro.id,
    asignacionId: asignacion.id,
    tripId: viaje.id,
    trackingCode: viaje.trackingCode,
    empresaId: asignacion.empresaId,
    generadorEmpresaId: viaje.generadorEmpresaId,
    tardio: clasificacion.tardio,
    motivoTardio,
    noPresentacion,
    causa,
    suspension,
  };
}

const COLUMNAS_VIAJE = {
  id: trips.id,
  trackingCode: trips.trackingCode,
  status: trips.status,
  formaAsignacion: trips.formaAsignacion,
  pickupWindowStart: trips.pickupWindowStart,
  pickupWindowEnd: trips.pickupWindowEnd,
  generadorEmpresaId: trips.generadorCargaEmpresaId,
} as const;

/** El transportista asignado desiste antes del retiro. */
export async function desistirDeViaje(
  deps: { db: Db; logger: Logger },
  opts: {
    assignmentId: string;
    /** Empresa transportista activa de quien desiste. */
    empresaId: string;
    userId: string;
    causa?: CausaDesistimiento | undefined;
    causaDetalle?: string | undefined;
    ahora?: Date;
  },
): Promise<DesistirResult> {
  const ahora = opts.ahora ?? new Date();
  return await deps.db.transaction(async (tx) => {
    const [previa] = await tx
      .select({ tripId: assignments.tripId })
      .from(assignments)
      .where(and(eq(assignments.id, opts.assignmentId), eq(assignments.empresaId, opts.empresaId)))
      .limit(1);
    if (!previa) {
      return { ok: false, code: 'assignment_not_found' } as const;
    }
    // El viaje primero y la asignación después: el mismo orden de bloqueo que
    // cancelar, aceptar y elegir.
    // rls-allowlist: viaje de la asignación ya validada contra la empresa transportista.
    const [viaje] = await tx
      .select(COLUMNAS_VIAJE)
      .from(trips)
      .where(eq(trips.id, previa.tripId))
      .for('update')
      .limit(1);
    const [asignacion] = await tx
      .select({ id: assignments.id, empresaId: assignments.empresaId, status: assignments.status })
      .from(assignments)
      .where(
        and(
          eq(assignments.id, opts.assignmentId),
          eq(assignments.empresaId, opts.empresaId),
          asignacionVigente,
        ),
      )
      .for('update')
      .limit(1);
    if (!viaje || !asignacion) {
      return { ok: false, code: 'assignment_not_found' } as const;
    }
    if (
      asignacion.status !== 'asignado' ||
      !esEstadoViaje(viaje.status) ||
      !esDesistiblePorTransportista(viaje.status)
    ) {
      return { ok: false, code: 'not_desistible', estado: viaje.status } as const;
    }

    // «El camión ya salió»: el conductor ya reportó posición para este viaje.
    const [posicion] = await tx
      .select({ id: posicionesMovilConductor.id })
      .from(posicionesMovilConductor)
      .where(eq(posicionesMovilConductor.assignmentId, asignacion.id))
      .limit(1);
    const clasificacion = clasificarDesistimiento({
      ahora,
      // Sin ventana no hay cómo medir las 2 horas: cuenta como a tiempo.
      inicioVentana: viaje.pickupWindowStart ?? new Date(ahora.getTime() + 365 * DIA_MS),
      camionSalio: Boolean(posicion),
    });

    const desistimiento = await sustituirAsignacion(tx, deps.logger, {
      viaje,
      asignacion,
      ahora,
      userId: opts.userId,
      clasificacion,
      noPresentacion: false,
      causa: opts.causa ?? null,
      causaDetalle: opts.causaDetalle?.trim() || null,
    });
    return { ok: true, desistimiento } as const;
  });
}

/**
 * El generador declara que el transportista no se presentó (decisión 8 de la
 * spec): solo cuando la ventana de retiro terminó y el viaje sigue asignado,
 * sin recogida. Cuenta como dos desistimientos tardíos.
 */
export async function declararNoPresentacion(
  deps: { db: Db; logger: Logger },
  opts: { tripId: string; generadorEmpresaId: string; userId: string; ahora?: Date },
): Promise<NoPresentacionResult> {
  const ahora = opts.ahora ?? new Date();
  return await deps.db.transaction(async (tx) => {
    const [viaje] = await tx
      .select(COLUMNAS_VIAJE)
      .from(trips)
      .where(
        and(eq(trips.id, opts.tripId), eq(trips.generadorCargaEmpresaId, opts.generadorEmpresaId)),
      )
      .for('update')
      .limit(1);
    if (!viaje) {
      return { ok: false, code: 'trip_not_found' } as const;
    }
    if (viaje.status !== 'asignado') {
      return { ok: false, code: 'not_declarable', motivo: 'estado', estado: viaje.status } as const;
    }
    if (!viaje.pickupWindowEnd || viaje.pickupWindowEnd.getTime() > ahora.getTime()) {
      return {
        ok: false,
        code: 'not_declarable',
        motivo: 'ventana_abierta',
        estado: viaje.status,
      } as const;
    }
    // rls-allowlist: asignación del viaje ya validado contra la empresa generadora.
    const [asignacion] = await tx
      .select({ id: assignments.id, empresaId: assignments.empresaId, status: assignments.status })
      .from(assignments)
      .where(asignacionDelViaje(viaje.id))
      .for('update')
      .limit(1);
    if (!asignacion || asignacion.status !== 'asignado') {
      return { ok: false, code: 'not_declarable', motivo: 'estado', estado: viaje.status } as const;
    }
    const desistimiento = await sustituirAsignacion(tx, deps.logger, {
      viaje,
      asignacion,
      ahora,
      userId: opts.userId,
      clasificacion: { tardio: true, motivo: 'no_presentacion' },
      noPresentacion: true,
      causa: null,
      causaDetalle: null,
    });
    return { ok: true, desistimiento } as const;
  });
}

export type RegistrarEvidenciaResult =
  | { ok: true }
  | { ok: false; code: 'desistimiento_not_found' | 'sin_causa' | 'fuera_de_plazo' | 'ya_resuelto' };

/** Comprueba que el desistimiento admite un respaldo, sin escribir. */
export async function puedeSubirEvidencia(
  db: Db,
  opts: { desistimientoId: string; empresaId: string; ahora?: Date },
): Promise<RegistrarEvidenciaResult> {
  const ahora = opts.ahora ?? new Date();
  const [d] = await db
    .select({
      causa: desistimientosTransportista.causa,
      resolucion: desistimientosTransportista.resolucion,
      desistidoEn: desistimientosTransportista.desistidoEn,
    })
    .from(desistimientosTransportista)
    .where(
      and(
        eq(desistimientosTransportista.id, opts.desistimientoId),
        eq(desistimientosTransportista.empresaId, opts.empresaId),
      ),
    )
    .limit(1);
  if (!d) {
    return { ok: false, code: 'desistimiento_not_found' };
  }
  if (!d.causa) {
    return { ok: false, code: 'sin_causa' };
  }
  if (d.resolucion !== 'pendiente') {
    return { ok: false, code: 'ya_resuelto' };
  }
  if (ahora.getTime() - d.desistidoEn.getTime() > HORAS_PARA_EVIDENCIA * 3_600_000) {
    return { ok: false, code: 'fuera_de_plazo' };
  }
  return { ok: true };
}

/** Guarda la ubicación del respaldo ya subido. */
export async function registrarEvidencia(
  db: Db,
  opts: { desistimientoId: string; empresaId: string; ruta: string; ahora?: Date },
): Promise<RegistrarEvidenciaResult> {
  const ahora = opts.ahora ?? new Date();
  const permitido = await puedeSubirEvidencia(db, opts);
  if (!permitido.ok) {
    return permitido;
  }
  await db
    .update(desistimientosTransportista)
    .set({ evidenciaRuta: opts.ruta, evidenciaSubidaEn: ahora })
    .where(
      and(
        eq(desistimientosTransportista.id, opts.desistimientoId),
        eq(desistimientosTransportista.empresaId, opts.empresaId),
        eq(desistimientosTransportista.resolucion, 'pendiente'),
      ),
    );
  return { ok: true };
}

export type ResolverResult =
  | {
      ok: true;
      empresaId: string;
      tripId: string;
      resolucion: 'acreditada' | 'rechazada';
      suspension: SuspensionPorHistorial;
    }
  | { ok: false; code: 'desistimiento_not_found' | 'no_resoluble' };

/**
 * El personal de Booster acredita o rechaza la causa declarada, o revierte una
 * no presentación (queda acreditada: deja de contar). La suspensión de la
 * empresa se calcula de nuevo.
 */
export async function resolverDesistimiento(
  deps: { db: Db; logger: Logger },
  opts: {
    desistimientoId: string;
    adminUserId: string;
    resolucion: 'acreditada' | 'rechazada';
    ahora?: Date;
  },
): Promise<ResolverResult> {
  const ahora = opts.ahora ?? new Date();
  return await deps.db.transaction(async (tx) => {
    // rls-allowlist: panel de plataforma, desistimiento por id tras requirePlatformAdmin.
    const [d] = await tx
      .select({
        id: desistimientosTransportista.id,
        empresaId: desistimientosTransportista.empresaId,
        tripId: desistimientosTransportista.tripId,
        asignacionId: desistimientosTransportista.asignacionId,
        resolucion: desistimientosTransportista.resolucion,
        noPresentacion: desistimientosTransportista.noPresentacion,
      })
      .from(desistimientosTransportista)
      .where(eq(desistimientosTransportista.id, opts.desistimientoId))
      .for('update')
      .limit(1);
    if (!d) {
      return { ok: false, code: 'desistimiento_not_found' } as const;
    }
    const causaPendiente = d.resolucion === 'pendiente';
    const noPresentacionReversible =
      d.noPresentacion && d.resolucion === null && opts.resolucion === 'acreditada';
    if (!causaPendiente && !noPresentacionReversible) {
      return { ok: false, code: 'no_resoluble' } as const;
    }
    // rls-allowlist: panel de plataforma, mismo desistimiento bloqueado arriba.
    await tx
      .update(desistimientosTransportista)
      .set({ resolucion: opts.resolucion, resueltoPor: opts.adminUserId, resueltoEn: ahora })
      .where(eq(desistimientosTransportista.id, d.id));
    const suspension = await recalcularSuspension(tx, d.empresaId, ahora);
    await tx.insert(tripEvents).values({
      tripId: d.tripId,
      assignmentId: d.asignacionId,
      eventType: 'desistimiento_resuelto',
      source: 'web',
      recordedByUserId: opts.adminUserId,
      payload: {
        desistimiento_id: d.id,
        resolucion: opts.resolucion,
        no_presentacion_revertida: noPresentacionReversible,
        suspendida_hasta: suspension.hasta?.toISOString() ?? null,
      },
    });
    deps.logger.info(
      { desistimientoId: d.id, resolucion: opts.resolucion, empresaId: d.empresaId },
      'desistimiento resuelto por Booster',
    );
    return {
      ok: true,
      empresaId: d.empresaId,
      tripId: d.tripId,
      resolucion: opts.resolucion,
      suspension,
    } as const;
  });
}

export interface DesistimientoListado {
  id: string;
  tripId: string;
  trackingCode: string;
  origen: string;
  destino: string;
  empresaId: string;
  empresaNombre: string;
  desistidoEn: Date;
  tardio: boolean;
  noPresentacion: boolean;
  causa: CausaDesistimiento | null;
  causaDetalle: string | null;
  tieneEvidencia: boolean;
  resolucion: 'pendiente' | 'acreditada' | 'rechazada' | null;
  resueltoEn: Date | null;
}

const COLUMNAS_LISTADO = {
  id: desistimientosTransportista.id,
  tripId: desistimientosTransportista.tripId,
  trackingCode: trips.trackingCode,
  origen: trips.originAddressRaw,
  destino: trips.destinationAddressRaw,
  empresaId: desistimientosTransportista.empresaId,
  empresaNombre: empresas.legalName,
  desistidoEn: desistimientosTransportista.desistidoEn,
  tardio: desistimientosTransportista.tardio,
  noPresentacion: desistimientosTransportista.noPresentacion,
  causa: desistimientosTransportista.causa,
  causaDetalle: desistimientosTransportista.causaDetalle,
  tieneEvidencia: sql<boolean>`${desistimientosTransportista.evidenciaRuta} IS NOT NULL`,
  resolucion: desistimientosTransportista.resolucion,
  resueltoEn: desistimientosTransportista.resueltoEn,
} as const;

/** Los desistimientos de una empresa transportista en los últimos 90 días. */
export async function listarDesistimientosDeEmpresa(
  db: Db,
  opts: { empresaId: string; ahora?: Date },
): Promise<{ desistimientos: DesistimientoListado[]; suspension: SuspensionPorHistorial }> {
  const ahora = opts.ahora ?? new Date();
  const desde = new Date(ahora.getTime() - DIAS_VENTANA_DESISTIMIENTOS * DIA_MS);
  const filas = await db
    .select(COLUMNAS_LISTADO)
    .from(desistimientosTransportista)
    .innerJoin(trips, eq(trips.id, desistimientosTransportista.tripId))
    .innerJoin(empresas, eq(empresas.id, desistimientosTransportista.empresaId))
    .where(
      and(
        eq(desistimientosTransportista.empresaId, opts.empresaId),
        gte(desistimientosTransportista.desistidoEn, desde),
      ),
    )
    .orderBy(desc(desistimientosTransportista.desistidoEn))
    .limit(50);
  const suspension = await db.transaction(async (tx) =>
    suspensionPorHistorial(await historialDeEmpresa(tx, opts.empresaId, ahora), ahora),
  );
  return { desistimientos: filas, suspension };
}

/**
 * Panel de plataforma: lo que espera una decisión de Booster (causas
 * pendientes), los tardíos y no presentaciones de los últimos 90 días, y las
 * empresas con una suspensión vigente.
 */
export async function listarDesistimientosPlataforma(
  db: Db,
  opts: { ahora?: Date } = {},
): Promise<{
  desistimientos: DesistimientoListado[];
  suspensiones: Array<{ empresaId: string; empresaNombre: string; hasta: Date }>;
}> {
  const ahora = opts.ahora ?? new Date();
  const desde = new Date(ahora.getTime() - DIAS_VENTANA_DESISTIMIENTOS * DIA_MS);
  // rls-allowlist: panel de plataforma cross-empresa, tras requirePlatformAdmin.
  const filas = await db
    .select(COLUMNAS_LISTADO)
    .from(desistimientosTransportista)
    .innerJoin(trips, eq(trips.id, desistimientosTransportista.tripId))
    .innerJoin(empresas, eq(empresas.id, desistimientosTransportista.empresaId))
    .where(
      and(
        gte(desistimientosTransportista.desistidoEn, desde),
        or(
          eq(desistimientosTransportista.tardio, true),
          isNotNull(desistimientosTransportista.causa),
        ),
      ),
    )
    .orderBy(desc(desistimientosTransportista.desistidoEn))
    .limit(200);
  const suspendidas = await db
    .select({
      empresaId: empresas.id,
      empresaNombre: empresas.legalName,
      hasta: empresas.spotSuspendidaHasta,
    })
    .from(empresas)
    .where(sql`${empresas.spotSuspendidaHasta} > ${ahora}`)
    .orderBy(desc(empresas.spotSuspendidaHasta));
  return {
    desistimientos: filas,
    suspensiones: suspendidas.flatMap((s) =>
      s.hasta ? [{ empresaId: s.empresaId, empresaNombre: s.empresaNombre, hasta: s.hasta }] : [],
    ),
  };
}

/** Ubicación del respaldo de un desistimiento, para el panel de plataforma. */
export async function evidenciaDeDesistimiento(db: Db, id: string): Promise<string | null> {
  // rls-allowlist: panel de plataforma, desistimiento por id tras requirePlatformAdmin.
  const [d] = await db
    .select({ ruta: desistimientosTransportista.evidenciaRuta })
    .from(desistimientosTransportista)
    .where(eq(desistimientosTransportista.id, id))
    .limit(1);
  return d?.ruta ?? null;
}

/** La empresa está suspendida ahora por desistimientos tardíos. */
export async function empresaSuspendida(
  db: Tx | Db,
  empresaId: string,
  ahora: Date = new Date(),
): Promise<boolean> {
  const [e] = await db
    .select({ hasta: empresas.spotSuspendidaHasta })
    .from(empresas)
    .where(eq(empresas.id, empresaId))
    .limit(1);
  return Boolean(e?.hasta && e.hasta.getTime() > ahora.getTime());
}

/**
 * Subconsulta para `notExists`: la empresa desistió de la carga de la fila
 * (`viajes.id`). Para listados de cargas abiertas.
 */
export function desistioDeLaCarga(empresaId: string): SQL {
  return sql`(select 1 from ${desistimientosTransportista} where ${desistimientosTransportista.tripId} = ${trips.id} and ${desistimientosTransportista.empresaId} = ${empresaId})`;
}

/** Empresas que desistieron de este viaje: el matching no las vuelve a invitar. */
export async function empresasQueDesistieron(tx: Tx | Db, tripId: string): Promise<string[]> {
  // rls-allowlist: matching core, desistimientos del viaje ya bloqueado por quien llama.
  const filas = await tx
    .select({ empresaId: desistimientosTransportista.empresaId })
    .from(desistimientosTransportista)
    .where(eq(desistimientosTransportista.tripId, tripId));
  return [...new Set(filas.map((f) => f.empresaId))];
}

/** Puntos de desistimiento tardío de cada empresa en los últimos 90 días. */
export async function puntosDeDesistimiento(
  tx: Tx | Db,
  empresaIds: readonly string[],
  ahora: Date,
): Promise<Map<string, number>> {
  const puntos = new Map<string, number>();
  if (empresaIds.length === 0) {
    return puntos;
  }
  // rls-allowlist: matching core cross-empresa, solo cuenta desistimientos de las candidatas.
  const filas = await tx
    .select({
      empresaId: desistimientosTransportista.empresaId,
      puntos: sql<number>`sum(CASE WHEN ${desistimientosTransportista.noPresentacion} THEN 2 ELSE 1 END)::int`,
    })
    .from(desistimientosTransportista)
    .where(
      and(
        inArray(desistimientosTransportista.empresaId, [...empresaIds]),
        gte(
          desistimientosTransportista.desistidoEn,
          new Date(ahora.getTime() - DIAS_VENTANA_DESISTIMIENTOS * DIA_MS),
        ),
        desistimientoCuenta,
      ),
    )
    .groupBy(desistimientosTransportista.empresaId);
  for (const f of filas) {
    puntos.set(f.empresaId, f.puntos);
  }
  return puntos;
}
