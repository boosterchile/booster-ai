import type { Logger } from '@booster-ai/logger';
import { INVITADOS_POR_DEFECTO, plazoEleccion } from '@booster-ai/matching-algorithm';
import { and, asc, desc, eq, gte, isNotNull, lt, ne, sql } from 'drizzle-orm';
import { asignacionDelViaje } from '../db/asignacion-del-viaje.js';
import type { Db } from '../db/client.js';
import {
  type OfferRow,
  assignments,
  empresas,
  offers,
  tripEvents,
  trips,
  vehicles,
} from '../db/schema.js';
import type { InvitadoDirecta } from './asignacion-al-publicar.js';
import { empresasQueDesistieron } from './desistimiento-transportista.js';

/**
 * La forma «Directa» (ADR-095 §1 y decisión 5; decisión 6 de
 * `.specs/asignacion-el-generador-elige`, frente 5): el generador invita a un
 * transportista con el que ya tuvo un viaje entregado. La carga se le ofrece
 * solo a él. Si acepta, queda asignada, como en la automática. Si rechaza, si
 * no responde dentro del plazo o si ya no puede recibir cargas, la carga pasa
 * a la forma que el generador fijó al publicar y se oferta como cualquiera.
 */

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface TransportistaConocido {
  empresaId: string;
  nombre: string;
  viajesEntregados: number;
  ultimoEntregadoEn: Date | null;
}

/** Puede recibir cargas hoy: activa, transportista, con el servicio de ofertas y sin suspensión. */
function disponible(ahora: Date) {
  return and(
    eq(empresas.isTransportista, true),
    eq(empresas.status, 'activa'),
    eq(empresas.recibeOfertasCarga, true),
    sql`(${empresas.spotSuspendidaHasta} IS NULL OR ${empresas.spotSuspendidaHasta} <= ${ahora})`,
  );
}

/**
 * Transportistas con los que el generador ya tuvo un viaje entregado en
 * Booster y que hoy pueden recibir cargas: a ellos puede invitar. Los más
 * frecuentes primero.
 */
export async function transportistasConocidos(
  db: Db,
  opts: { generadorEmpresaId: string; ahora?: Date },
): Promise<TransportistaConocido[]> {
  const ahora = opts.ahora ?? new Date();
  const viajes = sql<number>`count(*)::int`;
  const ultimo = sql<Date | null>`max(${assignments.deliveredAt})`;
  const filas = await db
    .select({
      empresaId: assignments.empresaId,
      nombre: empresas.legalName,
      viajesEntregados: viajes,
      ultimoEntregadoEn: ultimo,
    })
    .from(assignments)
    .innerJoin(trips, asignacionDelViaje())
    .innerJoin(empresas, eq(empresas.id, assignments.empresaId))
    .where(
      and(
        eq(trips.generadorCargaEmpresaId, opts.generadorEmpresaId),
        eq(assignments.status, 'entregado'),
        // Un viaje propio no hace «conocido» al generador de sí mismo.
        ne(assignments.empresaId, opts.generadorEmpresaId),
        disponible(ahora),
      ),
    )
    .groupBy(assignments.empresaId, empresas.legalName)
    .orderBy(desc(viajes), asc(empresas.legalName))
    .limit(100);
  return filas.map((f) => ({
    ...f,
    // `max()` llega como texto por el driver cuando no pasa por una columna.
    ultimoEntregadoEn: f.ultimoEntregadoEn ? new Date(f.ultimoEntregadoEn) : null,
  }));
}

/** Lo que se sabe de la empresa que el generador quiere invitar (criterio 8 de la spec). */
export async function invitadoDirecta(
  db: Db,
  opts: { generadorEmpresaId: string; transportistaEmpresaId: string; ahora?: Date },
): Promise<InvitadoDirecta> {
  const ahora = opts.ahora ?? new Date();
  if (opts.transportistaEmpresaId === opts.generadorEmpresaId) {
    return { conocido: false, disponible: false };
  }
  const [entregado] = await db
    .select({ id: assignments.id })
    .from(assignments)
    .innerJoin(trips, asignacionDelViaje())
    .where(
      and(
        eq(trips.generadorCargaEmpresaId, opts.generadorEmpresaId),
        eq(assignments.empresaId, opts.transportistaEmpresaId),
        eq(assignments.status, 'entregado'),
      ),
    )
    .limit(1);
  if (!entregado) {
    return { conocido: false, disponible: false };
  }
  // rls-allowlist: empresa transportista invitada, ya comprobada como conocida del generador.
  const [empresa] = await db
    .select({ id: empresas.id })
    .from(empresas)
    .where(and(eq(empresas.id, opts.transportistaEmpresaId), disponible(ahora)))
    .limit(1);
  return { conocido: true, disponible: Boolean(empresa) };
}

export type MotivoFormaSiguiente =
  | 'invitacion_vencida'
  | 'invitacion_rechazada'
  | 'invitado_no_disponible';

export interface FormaVigente {
  forma: string;
  invitadosMax: number | null;
  plazoHasta: Date | null;
}

/**
 * La carga deja de ser «Directa» y toma la forma que el generador fijó al
 * publicar. «Elijo yo» necesita tiempo para elegir: si ya no cabe, queda
 * automática. Quien llama tiene el viaje bloqueado y decide el estado.
 */
export async function pasarALaFormaSiguiente(
  tx: Tx,
  opts: {
    viaje: {
      id: string;
      formaSiNoAcepta: string | null;
      pickupWindowStart: Date | null;
      transportistaInvitadoEmpresaId: string | null;
    };
    ahora: Date;
    motivo: MotivoFormaSiguiente;
    /** Estado al que pasa el viaje. Sin valor, no se toca (el matching ya lo tiene tomado). */
    estado?: { desde: 'ofertas_enviadas'; hacia: 'esperando_match' };
  },
): Promise<FormaVigente | null> {
  const { viaje, ahora } = opts;
  let vigente: FormaVigente = { forma: 'automatica', invitadosMax: null, plazoHasta: null };
  if (viaje.formaSiNoAcepta === 'elijo_yo' && viaje.pickupWindowStart) {
    const plazo = plazoEleccion({ publicadaEn: ahora, inicioVentana: viaje.pickupWindowStart });
    if (plazo.ok) {
      vigente = { forma: 'elijo_yo', invitadosMax: INVITADOS_POR_DEFECTO, plazoHasta: plazo.hasta };
    }
  }
  // rls-allowlist: carga bloqueada por quien llama, scoped por su id.
  const cambiadas = await tx
    .update(trips)
    .set({
      formaAsignacion: vigente.forma as (typeof trips.$inferInsert)['formaAsignacion'],
      plazoEleccionHasta: vigente.plazoHasta,
      invitadosMax: vigente.invitadosMax,
      ...(opts.estado ? { status: opts.estado.hacia } : {}),
      updatedAt: ahora,
    })
    .where(
      and(
        eq(trips.id, viaje.id),
        eq(trips.formaAsignacion, 'directa'),
        ...(opts.estado ? [eq(trips.status, opts.estado.desde)] : []),
      ),
    )
    .returning({ id: trips.id });
  if (cambiadas.length === 0) {
    return null;
  }
  // rls-allowlist: invitación de la carga bloqueada por quien llama, scoped por viaje_id.
  await tx
    .update(offers)
    .set({ status: 'expirada', updatedAt: ahora })
    .where(and(eq(offers.tripId, viaje.id), eq(offers.status, 'pendiente')));
  await tx.insert(tripEvents).values({
    tripId: viaje.id,
    eventType: 'plazo_eleccion_vencido',
    source: 'sistema',
    payload: {
      forma: 'directa',
      motivo: opts.motivo,
      invitado_empresa_id: viaje.transportistaInvitadoEmpresaId,
      resultado: `pasa_a_${vigente.forma}`,
      ...(vigente.plazoHasta ? { plazo_nuevo: vigente.plazoHasta.toISOString() } : {}),
    },
  });
  return vigente;
}

/**
 * Dentro del matching de una carga «Directa»: crea la invitación al
 * transportista elegido, o dice que la carga pasó a la forma siguiente porque
 * el invitado ya no puede recibirla (suspendido, dado de baja o desistió de
 * esta misma carga).
 */
export async function invitarDirecta(
  tx: Tx,
  opts: {
    viaje: {
      id: string;
      cargoWeightKg: number | null;
      plazoEleccionHasta: Date | null;
      formaSiNoAcepta: string | null;
      pickupWindowStart: Date | null;
      transportistaInvitadoEmpresaId: string | null;
    };
    precioOfertaClp: number;
    ahora: Date;
  },
): Promise<
  { tipo: 'invitado'; oferta: OfferRow } | { tipo: 'forma_siguiente'; vigente: FormaVigente }
> {
  const { viaje, ahora } = opts;
  const invitadoId = viaje.transportistaInvitadoEmpresaId;
  const vigente =
    viaje.plazoEleccionHasta !== null && viaje.plazoEleccionHasta.getTime() > ahora.getTime();
  let puede = false;
  if (invitadoId && vigente) {
    // rls-allowlist: matching core, empresa invitada por el generador de la carga bloqueada.
    const [empresa] = await tx
      .select({ id: empresas.id })
      .from(empresas)
      .where(and(eq(empresas.id, invitadoId), disponible(ahora)))
      .limit(1);
    puede = Boolean(empresa) && !(await empresasQueDesistieron(tx, viaje.id)).includes(invitadoId);
  }
  if (!invitadoId || !puede) {
    const siguiente = await pasarALaFormaSiguiente(tx, {
      viaje,
      ahora,
      motivo: vigente ? 'invitado_no_disponible' : 'invitacion_vencida',
    });
    return {
      tipo: 'forma_siguiente',
      vigente: siguiente ?? { forma: 'automatica', invitadosMax: null, plazoHasta: null },
    };
  }
  // El camión más ajustado que sirve, si lo hay: el transportista lo confirma al despachar.
  // rls-allowlist: matching core, vehículos de la empresa invitada.
  const [camion] = await tx
    .select({ id: vehicles.id })
    .from(vehicles)
    .where(
      and(
        eq(vehicles.empresaId, invitadoId),
        eq(vehicles.vehicleStatus, 'activo'),
        gte(vehicles.capacityKg, viaje.cargoWeightKg ?? 0),
      ),
    )
    .orderBy(vehicles.capacityKg, vehicles.id)
    .limit(1);
  const [oferta] = await tx
    .insert(offers)
    .values({
      tripId: viaje.id,
      empresaId: invitadoId,
      suggestedVehicleId: camion?.id ?? null,
      // Invitado por el generador: no compite en un orden.
      score: 1000,
      status: 'pendiente',
      proposedPriceClp: opts.precioOfertaClp,
      expiresAt: viaje.plazoEleccionHasta ?? ahora,
    })
    .returning();
  if (!oferta) {
    throw new Error('no se creó la invitación directa');
  }
  return { tipo: 'invitado', oferta };
}

const TOPE_POR_CORRIDA = 200;

/**
 * Cierra las invitaciones directas que nadie respondió a tiempo: la carga pasa
 * a la forma siguiente y vuelve a `esperando_match`. Quien llama corre el
 * matching de las reabiertas. Idempotente.
 */
export async function cerrarInvitacionesDirectas(opts: {
  db: Db;
  logger: Logger;
  ahora?: Date;
  tope?: number;
}): Promise<{ reabiertas: string[] }> {
  const ahora = opts.ahora ?? new Date();
  // rls-allowlist: trabajo de plataforma cross-empresa, cargas «Directa» con la invitación vencida.
  const candidatas = await opts.db
    .select({ id: trips.id })
    .from(trips)
    .where(
      and(
        eq(trips.formaAsignacion, 'directa'),
        eq(trips.status, 'ofertas_enviadas'),
        isNotNull(trips.plazoEleccionHasta),
        lt(trips.plazoEleccionHasta, ahora),
      ),
    )
    .orderBy(asc(trips.plazoEleccionHasta), asc(trips.id))
    .limit(opts.tope ?? TOPE_POR_CORRIDA);
  const reabiertas: string[] = [];
  for (const { id } of candidatas) {
    const reabierta = await opts.db.transaction(async (tx) => {
      // rls-allowlist: relectura con bloqueo de la carga candidata, scoped por su id.
      const [viaje] = await tx.select().from(trips).where(eq(trips.id, id)).for('update').limit(1);
      if (
        !viaje ||
        viaje.formaAsignacion !== 'directa' ||
        viaje.status !== 'ofertas_enviadas' ||
        !viaje.plazoEleccionHasta ||
        viaje.plazoEleccionHasta.getTime() >= ahora.getTime()
      ) {
        return false;
      }
      const vigente = await pasarALaFormaSiguiente(tx, {
        viaje,
        ahora,
        motivo: 'invitacion_vencida',
        estado: { desde: 'ofertas_enviadas', hacia: 'esperando_match' },
      });
      return vigente !== null;
    });
    if (reabierta) {
      reabiertas.push(id);
    }
  }
  if (reabiertas.length > 0) {
    opts.logger.info({ reabiertas: reabiertas.length }, 'invitaciones directas vencidas');
  }
  return { reabiertas };
}

/**
 * El invitado rechazó la invitación: la carga no espera al plazo, pasa de
 * inmediato a la forma siguiente. Devuelve true si la carga quedó en
 * `esperando_match` y hay que correr el matching.
 */
export async function alRechazarInvitacion(
  deps: { db: Db; logger: Logger },
  opts: { tripId: string; empresaId: string; ahora?: Date },
): Promise<boolean> {
  const ahora = opts.ahora ?? new Date();
  return await deps.db.transaction(async (tx) => {
    // rls-allowlist: carga de la oferta que la empresa invitada acaba de rechazar.
    const [viaje] = await tx
      .select()
      .from(trips)
      .where(eq(trips.id, opts.tripId))
      .for('update')
      .limit(1);
    if (
      !viaje ||
      viaje.formaAsignacion !== 'directa' ||
      viaje.status !== 'ofertas_enviadas' ||
      viaje.transportistaInvitadoEmpresaId !== opts.empresaId
    ) {
      return false;
    }
    const vigente = await pasarALaFormaSiguiente(tx, {
      viaje,
      ahora,
      motivo: 'invitacion_rechazada',
      estado: { desde: 'ofertas_enviadas', hacia: 'esperando_match' },
    });
    if (vigente) {
      deps.logger.info({ tripId: opts.tripId }, 'invitación directa rechazada: pasa a otra forma');
    }
    return vigente !== null;
  });
}

/**
 * El invitado de una carga que fue «Directa», si rechazó la invitación: el
 * matching de la forma siguiente no le vuelve a ofrecer la carga que acaba de
 * rechazar. Null si la carga nunca tuvo invitado o si no la rechazó.
 */
export async function invitadoQueRechazo(
  tx: Tx,
  viaje: { id: string; transportistaInvitadoEmpresaId: string | null },
): Promise<string | null> {
  if (!viaje.transportistaInvitadoEmpresaId) {
    return null;
  }
  // rls-allowlist: matching core, ofertas de la carga bloqueada por quien llama.
  const [rechazada] = await tx
    .select({ id: offers.id })
    .from(offers)
    .where(
      and(
        eq(offers.tripId, viaje.id),
        eq(offers.empresaId, viaje.transportistaInvitadoEmpresaId),
        eq(offers.status, 'rechazada'),
      ),
    )
    .limit(1);
  return rechazada ? viaje.transportistaInvitadoEmpresaId : null;
}

/** Subconsulta: la carga de la fila es «Directa». Para dejarla fuera de las cargas abiertas. */
export const cargaNoEsDirecta = sql`${trips.formaAsignacion} <> 'directa'`;
