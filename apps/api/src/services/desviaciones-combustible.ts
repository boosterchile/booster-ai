import {
  type DesviacionGuardada,
  type DesviacionListada,
  type MarcaDesviacion,
  type ResolucionDesviacion,
  type TipoMarcaDesviacion,
  VERSION_METODO_COMBUSTIBLE,
  datosDesviacionSchema,
  desviacionGuardadaSchema,
  estadoInformeDe,
  evidenciaDesviacionSchema,
  marcaDesviacionSchema,
} from '@booster-ai/shared-schemas';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { desviacionesCombustible, empresas, users, vehicles } from '../db/schema.js';
import type { DesviacionParaGuardar } from './analisis-combustible.js';

/**
 * Desviaciones de combustible guardadas (`.specs/informe-combustible-descargable`,
 * entrega 2, D3). El trabajo del análisis las escribe con su evidencia; el
 * informe de una desviación sale de acá y no vuelve a leer la telemetría.
 */

const t = desviacionesCombustible;

/** Una fila que el trabajo todavía puede refrescar: ni congelada ni resuelta por Booster. */
const abierta = sql`${t.congeladaEn} IS NULL AND ${t.resueltaEn} IS NULL`;

/**
 * Escribe las desviaciones de un camión. Una confirmada o sin confirmar se
 * crea la primera vez (única por vehículo e inicio) y se refresca mientras
 * siga abierta. Queda congelada cuando está confirmada con las 3 horas
 * posteriores ya en la serie: desde ahí su informe no cambia. Una que el
 * balance descartó no se crea: solo actualiza la fila abierta que ya existía.
 * Devuelve cuántas se crearon o refrescaron por inserción.
 */
export async function guardarDesviaciones(
  db: Pick<Db, 'insert' | 'update'>,
  fila: {
    vehiculoId: string;
    empresaId: string;
    desviaciones: readonly DesviacionParaGuardar[];
    ahora: Date;
  },
): Promise<number> {
  let escritas = 0;
  for (const d of fila.desviaciones) {
    const cambios = {
      fin: d.fin,
      estado: d.estado,
      datos: datosDesviacionSchema.parse(d.datos),
      evidencia: evidenciaDesviacionSchema.parse(d.evidencia),
      actualizadaEn: fila.ahora,
      congeladaEn: d.estado === 'confirmada' && d.evidenciaCompleta ? fila.ahora : null,
    };
    if (d.estado === 'descartada') {
      // rls-allowlist: trabajo programado de Booster; el vehículo viene de la flota activa.
      await db
        .update(t)
        .set(cambios)
        .where(and(eq(t.vehiculoId, fila.vehiculoId), eq(t.inicio, d.inicio), abierta));
      continue;
    }
    // rls-allowlist: trabajo programado de Booster; el vehículo viene de la flota activa.
    await db
      .insert(t)
      .values({
        vehiculoId: fila.vehiculoId,
        empresaId: fila.empresaId,
        inicio: d.inicio,
        creadaEn: fila.ahora,
        ...cambios,
      })
      .onConflictDoUpdate({ target: [t.vehiculoId, t.inicio], set: cambios, setWhere: abierta });
    escritas += 1;
  }
  return escritas;
}

const columnas = {
  id: t.id,
  vehiculoId: t.vehiculoId,
  inicio: t.inicio,
  fin: t.fin,
  estado: t.estado,
  datos: t.datos,
  evidencia: t.evidencia,
  resolucion: t.resolucion,
  causa: t.causa,
  resueltaEn: t.resueltaEn,
  resueltaPorNombre: users.fullName,
};

export interface FilaDesviacion {
  id: string;
  vehiculoId: string;
  inicio: Date;
  fin: Date;
  estado: string;
  datos: unknown;
  evidencia: unknown;
  resolucion: string | null;
  causa: string | null;
  resueltaEn: Date | null;
  resueltaPorNombre: string | null;
}

/** Lee y valida una fila. Null si no valida o su evidencia es de otra versión. */
export function desviacionGuardadaDeFila(fila: FilaDesviacion): DesviacionGuardada | null {
  const leida = desviacionGuardadaSchema.safeParse({
    id: fila.id,
    vehiculo_id: fila.vehiculoId,
    desde: fila.inicio.toISOString(),
    hasta: fila.fin.toISOString(),
    estado: fila.estado,
    datos: fila.datos,
    evidencia: fila.evidencia,
    resolucion:
      fila.resolucion != null && fila.causa != null && fila.resueltaEn != null
        ? {
            tipo: fila.resolucion,
            causa: fila.causa,
            resuelta_en: fila.resueltaEn.toISOString(),
            resuelta_por: fila.resueltaPorNombre,
          }
        : null,
  });
  return leida.success ? leida.data : null;
}

/** Las desviaciones guardadas de un vehículo, de la más reciente a la más antigua. */
export async function listarDesviacionesDeVehiculo(
  db: Pick<Db, 'select'>,
  vehiculoId: string,
): Promise<DesviacionGuardada[]> {
  // rls-allowlist: la ruta ya tomó el vehículo de la empresa activa.
  const filas = await db
    .select(columnas)
    .from(t)
    .leftJoin(users, eq(users.id, t.resueltaPor))
    .where(eq(t.vehiculoId, vehiculoId))
    .orderBy(desc(t.inicio));
  const lista: DesviacionGuardada[] = [];
  for (const fila of filas) {
    const d = desviacionGuardadaDeFila(fila);
    if (d) {
      lista.push(d);
    }
  }
  return lista;
}

/** Una desviación guardada de ese vehículo. Null si no existe o no valida. */
export async function desviacionDeVehiculo(
  db: Pick<Db, 'select'>,
  vehiculoId: string,
  desviacionId: string,
): Promise<DesviacionGuardada | null> {
  // rls-allowlist: la ruta ya tomó el vehículo de la empresa activa.
  const [fila] = await db
    .select(columnas)
    .from(t)
    .leftJoin(users, eq(users.id, t.resueltaPor))
    .where(and(eq(t.id, desviacionId), eq(t.vehiculoId, vehiculoId)))
    .limit(1);
  return fila ? desviacionGuardadaDeFila(fila) : null;
}

/** La fila de una lista, como la ve quien puede verla. */
export function desviacionListadaDe(d: DesviacionGuardada): DesviacionListada {
  return {
    id: d.id,
    desde: d.desde,
    hasta: d.hasta,
    lat: d.datos.detalle.lat,
    lng: d.datos.detalle.lng,
    lugar: d.datos.lugar,
    baja_puntos: d.datos.detalle.baja_puntos,
    faltante_l: d.datos.detalle.faltante_l,
    tolerancia_l: d.datos.detalle.tolerancia_l,
    estado: estadoInformeDe({ estado: d.estado, resolucion: d.resolucion?.tipo ?? null }),
  };
}

/** Tope de la lista del panel: las más recientes. */
export const MAX_DESVIACIONES_PLATAFORMA = 500;

/** Todas las desviaciones guardadas, de la más reciente a la más antigua. Solo Booster. */
export async function listarDesviacionesPlataforma(
  db: Pick<Db, 'select'>,
): Promise<DesviacionGuardada[]> {
  // rls-allowlist: panel de plataforma (requirePlatformAdmin), cruza empresas a propósito.
  const filas = await db
    .select(columnas)
    .from(t)
    .leftJoin(users, eq(users.id, t.resueltaPor))
    .orderBy(desc(t.inicio))
    .limit(MAX_DESVIACIONES_PLATAFORMA);
  const lista: DesviacionGuardada[] = [];
  for (const fila of filas) {
    const d = desviacionGuardadaDeFila(fila);
    if (d) {
      lista.push(d);
    }
  }
  return lista;
}

export interface DesviacionConCamion {
  desviacion: DesviacionGuardada;
  patente: string;
  empresa: string;
}

/** Una desviación guardada con su camión y su empresa. Solo Booster. */
export async function desviacionPlataforma(
  db: Pick<Db, 'select'>,
  desviacionId: string,
): Promise<DesviacionConCamion | null> {
  // rls-allowlist: panel de plataforma (requirePlatformAdmin), cruza empresas a propósito.
  const [fila] = await db
    .select({ ...columnas, patente: vehicles.plate, empresa: empresas.legalName })
    .from(t)
    .innerJoin(vehicles, eq(vehicles.id, t.vehiculoId))
    .innerJoin(empresas, eq(empresas.id, t.empresaId))
    .leftJoin(users, eq(users.id, t.resueltaPor))
    .where(eq(t.id, desviacionId))
    .limit(1);
  if (!fila) {
    return null;
  }
  const desviacion = desviacionGuardadaDeFila(fila);
  return desviacion ? { desviacion, patente: fila.patente, empresa: fila.empresa } : null;
}

/**
 * Booster resuelve una desviación (D2): la conclusión, la causa, quién y
 * cuándo. Desde ahí el trabajo ya no la refresca. Resolver de nuevo corrige
 * la conclusión anterior. Null si la desviación no existe.
 */
export async function resolverDesviacion(
  db: Pick<Db, 'select' | 'update'>,
  entrada: {
    desviacionId: string;
    resolucion: ResolucionDesviacion;
    causa: string;
    usuarioId: string;
    ahora: Date;
  },
): Promise<DesviacionGuardada | null> {
  // rls-allowlist: panel de plataforma (requirePlatformAdmin), cruza empresas a propósito.
  const actualizadas = await db
    .update(t)
    .set({
      resolucion: entrada.resolucion,
      causa: entrada.causa,
      resueltaEn: entrada.ahora,
      resueltaPor: entrada.usuarioId,
      actualizadaEn: entrada.ahora,
    })
    .where(eq(t.id, entrada.desviacionId))
    .returning({ id: t.id });
  if (actualizadas.length === 0) {
    return null;
  }
  return (await desviacionPlataforma(db, entrada.desviacionId))?.desviacion ?? null;
}

/**
 * Cuánta serie antes de la detención necesita el método para decidir sobre
 * ella: el balance busca su referencia hasta 12 horas atrás. Con menos, que la
 * detención no salga en la corrida no dice nada.
 */
export const MARGEN_COBERTURA_MS = 12 * 3_600_000;

/** Una desviación que el trabajo todavía puede refrescar. */
export interface DesviacionAbierta {
  id: string;
  inicio: Date;
  fin: Date;
  estado: string;
  marca: MarcaDesviacion | null;
}

/** Lo que la serie de la corrida alcanza a ver del nivel del camión. */
export interface CoberturaCorrida {
  primerNivelMs: number | null;
  ultimoNivelMs: number | null;
  /** Si el camión manda nivel según la detección de la corrida. */
  tieneNivel: boolean;
}

export type MotivoOmitida = 'sin_nivel' | 'serie_no_cubre';

export interface MarcasDecididas {
  marcas: { id: string; marca: MarcaDesviacion }[];
  /** Ausentes que la guarda dejó sin tocar, con el motivo. */
  omitidas: { id: string; motivo: MotivoOmitida }[];
}

function motivoSinCobertura(d: DesviacionAbierta, c: CoberturaCorrida): MotivoOmitida | null {
  if (!c.tieneNivel || c.primerNivelMs == null || c.ultimoNivelMs == null) {
    return 'sin_nivel';
  }
  const cubre =
    c.primerNivelMs <= d.inicio.getTime() - MARGEN_COBERTURA_MS &&
    c.ultimoNivelMs >= d.fin.getTime();
  return cubre ? null : 'serie_no_cubre';
}

/**
 * Qué dejar dicho en cada desviación abierta que no vino en la corrida
 * (`.specs/desviaciones-fuera-del-metodo`). Pura.
 *
 * La que salió de la ventana queda cerrada por antigüedad. La que sigue
 * adentro queda retirada por el método, o marcada para Booster si estaba
 * confirmada; pero solo si la serie de la corrida efectivamente la cubre: sin
 * datos no se retira nada. Una fila ya marcada, o que el balance descartó, no
 * se toca.
 */
export function marcasParaAusentes(opts: {
  abiertas: readonly DesviacionAbierta[];
  iniciosEnCorrida: readonly Date[];
  ventanaDesde: Date;
  cobertura: CoberturaCorrida;
  ahora: Date;
}): MarcasDecididas {
  const enCorrida = new Set(opts.iniciosEnCorrida.map((d) => d.getTime()));
  const resultado: MarcasDecididas = { marcas: [], omitidas: [] };
  const marca = (tipo: TipoMarcaDesviacion): MarcaDesviacion => ({
    tipo,
    en: opts.ahora.toISOString(),
    version_metodo: VERSION_METODO_COMBUSTIBLE,
  });
  for (const d of opts.abiertas) {
    if (d.marca || d.estado === 'descartada' || enCorrida.has(d.inicio.getTime())) {
      continue;
    }
    if (d.inicio.getTime() < opts.ventanaDesde.getTime()) {
      resultado.marcas.push({ id: d.id, marca: marca('cerrada_por_antiguedad') });
      continue;
    }
    const motivo = motivoSinCobertura(d, opts.cobertura);
    if (motivo) {
      resultado.omitidas.push({ id: d.id, motivo });
      continue;
    }
    resultado.marcas.push({
      id: d.id,
      marca: marca(d.estado === 'confirmada' ? 'confirmada_sin_deteccion' : 'retirada_por_metodo'),
    });
  }
  return resultado;
}

export interface ResultadoMarcas {
  marcas: Record<TipoMarcaDesviacion, number>;
  omitidas: MarcasDecididas['omitidas'];
}

export const sinMarcas = (): Record<TipoMarcaDesviacion, number> => ({
  retirada_por_metodo: 0,
  cerrada_por_antiguedad: 0,
  confirmada_sin_deteccion: 0,
});

const soloMarcaSchema = z.object({ marca: marcaDesviacionSchema.optional() });

/**
 * Marca las desviaciones abiertas del camión que no vinieron en la corrida.
 * La marca se agrega a los datos guardados sin tocar el resto, y solo en una
 * fila que sigue abierta: una congelada o resuelta entre la lectura y la
 * escritura queda como está.
 */
export async function marcarDesviacionesAusentes(
  db: Pick<Db, 'select' | 'update'>,
  entrada: {
    vehiculoId: string;
    iniciosEnCorrida: readonly Date[];
    ventanaDesde: Date;
    cobertura: CoberturaCorrida;
    ahora: Date;
  },
): Promise<ResultadoMarcas> {
  // rls-allowlist: trabajo programado de Booster; el vehículo viene de la flota activa.
  const filas = await db
    .select({ id: t.id, inicio: t.inicio, fin: t.fin, estado: t.estado, datos: t.datos })
    .from(t)
    .where(and(eq(t.vehiculoId, entrada.vehiculoId), abierta));
  const decididas = marcasParaAusentes({
    abiertas: filas.map((f) => {
      const leida = soloMarcaSchema.safeParse(f.datos);
      return {
        id: f.id,
        inicio: f.inicio,
        fin: f.fin,
        estado: f.estado,
        marca: leida.success ? (leida.data.marca ?? null) : null,
      };
    }),
    iniciosEnCorrida: entrada.iniciosEnCorrida,
    ventanaDesde: entrada.ventanaDesde,
    cobertura: entrada.cobertura,
    ahora: entrada.ahora,
  });
  const marcas = sinMarcas();
  for (const { id, marca } of decididas.marcas) {
    // rls-allowlist: trabajo programado de Booster; la fila es de un vehículo de la flota activa.
    const escritas = await db
      .update(t)
      .set({
        datos: sql`jsonb_set(${t.datos}, '{marca}', ${JSON.stringify(marca)}::jsonb, true)`,
        actualizadaEn: entrada.ahora,
      })
      .where(and(eq(t.id, id), abierta))
      .returning({ id: t.id });
    marcas[marca.tipo] += escritas.length;
  }
  return { marcas, omitidas: decididas.omitidas };
}
