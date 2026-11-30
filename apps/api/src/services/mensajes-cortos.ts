/**
 * Mensajes cortos hacia quien conduce (`.specs/mensajes-cortos-conductor`).
 *
 * El catálogo y los esquemas viven en `@booster-ai/shared-schemas`; aquí están
 * las reglas de envío (viaje abierto, límite) y la lectura y escritura de
 * `mensajes_cortos_viaje`. Las rutas resuelven quién manda (generador con
 * sesión, o quien recibe con el token público) antes de llamar.
 */

import {
  type CodigoMensajeCorto,
  type MensajeCorto,
  type RemitenteMensajeCorto,
  codigoMensajeCortoSchema,
  remitenteMensajeCortoSchema,
  textoMensajeCorto,
} from '@booster-ai/shared-schemas';
import { and, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { assignments, mensajesCortosViaje } from '../db/schema.js';

/** Mensajes que un remitente puede mandar por viaje en una hora. */
export const MAX_MENSAJES_POR_HORA = 6;
/** El mismo mensaje no se repite antes de este tiempo. */
export const REPETICION_MIN_MS = 10 * 60_000;
const UNA_HORA_MS = 60 * 60_000;
const MAX_LISTADOS = 20;

export interface MensajeReciente {
  codigo: string;
  hora: string | null;
  creadoEn: Date;
}

export type VeredictoEnvio = 'ok' | 'viaje_cerrado' | 'limite_mensajes';

/** Regla pura del envío. `recientes` son los del mismo remitente y viaje. */
export function puedeEnviarMensajeCorto(input: {
  estadoAsignacion: string;
  recientes: readonly MensajeReciente[];
  nuevo: { codigo: string; hora: string | null };
  ahora: Date;
}): VeredictoEnvio {
  const { estadoAsignacion, recientes, nuevo, ahora } = input;
  if (estadoAsignacion !== 'asignado' && estadoAsignacion !== 'recogido') {
    return 'viaje_cerrado';
  }
  const edad = (m: MensajeReciente) => ahora.getTime() - m.creadoEn.getTime();
  const enLaHora = recientes.filter((m) => edad(m) < UNA_HORA_MS);
  if (enLaHora.length >= MAX_MENSAJES_POR_HORA) {
    return 'limite_mensajes';
  }
  const repetido = enLaHora.some(
    (m) => m.codigo === nuevo.codigo && m.hora === nuevo.hora && edad(m) < REPETICION_MIN_MS,
  );
  return repetido ? 'limite_mensajes' : 'ok';
}

export type ResultadoEnvio =
  | { ok: true; id: string; creadoEn: Date }
  | { ok: false; code: 'assignment_not_found' | 'viaje_cerrado' | 'limite_mensajes' };

export async function enviarMensajeCorto(opts: {
  db: Db;
  assignmentId: string;
  remitente: RemitenteMensajeCorto;
  codigo: CodigoMensajeCorto;
  hora: string | null;
  /** Usuario que lo manda. Null para quien recibe: no tiene cuenta. */
  userId: string | null;
  ahora?: Date;
}): Promise<ResultadoEnvio> {
  const { db, assignmentId, remitente, codigo, hora, userId } = opts;
  const ahora = opts.ahora ?? new Date();

  // rls-allowlist: quien llama ya validó el acceso (generador dueño de la carga o token público del viaje).
  const [asignacion] = await db
    .select({ status: assignments.status })
    .from(assignments)
    .where(eq(assignments.id, assignmentId))
    .limit(1);
  if (!asignacion) {
    return { ok: false, code: 'assignment_not_found' };
  }

  // rls-allowlist: mensajes del viaje ya autorizado arriba; la tabla no tiene empresa propia.
  const recientes = await db
    .select({
      codigo: mensajesCortosViaje.codigo,
      hora: mensajesCortosViaje.hora,
      creadoEn: mensajesCortosViaje.creadoEn,
    })
    .from(mensajesCortosViaje)
    .where(
      and(
        eq(mensajesCortosViaje.asignacionId, assignmentId),
        eq(mensajesCortosViaje.remitente, remitente),
        gte(mensajesCortosViaje.creadoEn, new Date(ahora.getTime() - UNA_HORA_MS)),
      ),
    )
    .orderBy(desc(mensajesCortosViaje.creadoEn))
    .limit(MAX_MENSAJES_POR_HORA + 1);

  const veredicto = puedeEnviarMensajeCorto({
    estadoAsignacion: asignacion.status,
    recientes,
    nuevo: { codigo, hora },
    ahora,
  });
  if (veredicto !== 'ok') {
    return { ok: false, code: veredicto };
  }

  const [fila] = await db
    .insert(mensajesCortosViaje)
    .values({ asignacionId: assignmentId, remitente, codigo, hora, enviadoPor: userId })
    .returning({ id: mensajesCortosViaje.id, creadoEn: mensajesCortosViaje.creadoEn });
  if (!fila) {
    throw new Error('mensajes_cortos_viaje: el INSERT no devolvió la fila');
  }
  return { ok: true, id: fila.id, creadoEn: fila.creadoEn };
}

/** Los últimos mensajes del viaje, del más nuevo al más viejo, con su texto. */
export async function listarMensajesCortos(opts: {
  db: Db;
  assignmentId: string;
}): Promise<MensajeCorto[]> {
  // rls-allowlist: quien llama ya validó que es el conductor asignado o gestor de la transportista.
  const filas = await opts.db
    .select({
      id: mensajesCortosViaje.id,
      remitente: mensajesCortosViaje.remitente,
      codigo: mensajesCortosViaje.codigo,
      hora: mensajesCortosViaje.hora,
      creadoEn: mensajesCortosViaje.creadoEn,
      leidoEn: mensajesCortosViaje.leidoEn,
    })
    .from(mensajesCortosViaje)
    .where(eq(mensajesCortosViaje.asignacionId, opts.assignmentId))
    .orderBy(desc(mensajesCortosViaje.creadoEn))
    .limit(MAX_LISTADOS);

  const mensajes: MensajeCorto[] = [];
  for (const fila of filas) {
    // Un código que ya no está en el catálogo (catálogo recortado) no se lee:
    // no hay texto que decir. Se omite en vez de inventar uno.
    const codigo = codigoMensajeCortoSchema.safeParse(fila.codigo);
    const remitente = remitenteMensajeCortoSchema.safeParse(fila.remitente);
    if (!codigo.success || !remitente.success) {
      continue;
    }
    mensajes.push({
      id: fila.id,
      remitente: remitente.data,
      codigo: codigo.data,
      hora: fila.hora,
      texto: textoMensajeCorto(codigo.data, remitente.data, fila.hora),
      creado_en: fila.creadoEn.toISOString(),
      leido_en: fila.leidoEn ? fila.leidoEn.toISOString() : null,
    });
  }
  return mensajes;
}

/** Marca como leídos los mensajes de ESTE viaje que todavía no lo estaban. */
export async function marcarMensajesLeidos(opts: {
  db: Db;
  assignmentId: string;
  ids: readonly string[];
  ahora?: Date;
}): Promise<void> {
  // rls-allowlist: quien llama ya validó que es el conductor asignado; el WHERE ata los ids a su viaje.
  await opts.db
    .update(mensajesCortosViaje)
    .set({ leidoEn: opts.ahora ?? new Date() })
    .where(
      and(
        eq(mensajesCortosViaje.asignacionId, opts.assignmentId),
        inArray(mensajesCortosViaje.id, [...opts.ids]),
        isNull(mensajesCortosViaje.leidoEn),
      ),
    );
}
