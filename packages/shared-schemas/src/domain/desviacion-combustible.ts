import { z } from 'zod';
import {
  desviacionDetencionSchema,
  estadoDesviacionSchema,
  motivoDesviacionSchema,
} from './analisis-combustible.js';

/**
 * Desviaciones de combustible guardadas (`.specs/informe-combustible-descargable`,
 * entrega 2, D3). El trabajo del análisis guarda cada desviación la primera
 * vez que la encuentra, con la evidencia de su informe. La evidencia no se
 * recalcula: el informe de una desviación es el mismo cuando la telemetría ya
 * salió de la ventana de 30 días. Se valida al escribir y al leer.
 */

/** Sube cuando cambia la forma de la evidencia: una de otra versión no se lee. */
export const VERSION_EVIDENCIA_DESVIACION = 1;

/** Nivel cada 5 minutos: un día son 288 valores; una ventana más larga ensancha el paso. */
export const MAX_VALORES_NIVEL_DESVIACION = 600;
export const MAX_PUNTOS_RECORRIDO_DESVIACION = 300;

const resultadoSinDato = 'sin_dato';

export const comprobacionesDesviacionSchema = z.object({
  /** ¿El motor quemó lo que bajó el nivel? */
  consumo_motor: z.object({
    resultado: z.enum(['lo_explica', 'no_lo_explica', resultadoSinDato]),
    km: z.number().min(0),
    /** Litros del contador del motor en la detención. Null sin contador. */
    motor_l: z.number().nullable(),
    /** Puntos que debió bajar el nivel: del contador, o de los kilómetros. */
    baja_esperada_puntos: z.number().nullable(),
    baja_puntos: z.number(),
  }),
  carga_cercana: z.object({
    resultado: z.enum(['hay_carga', 'sin_cargas']),
    minutos_antes: z.number().int().nullable(),
    minutos_despues: z.number().int().nullable(),
  }),
  recuperacion: z.object({
    resultado: z.enum(['se_recupera', 'no_se_recupera', resultadoSinDato]),
    nivel_fin_pct: z.number(),
    nivel_en_marcha_pct: z.number().nullable(),
  }),
  contacto: z.object({
    resultado: z.enum(['cambia_al_dar_contacto', 'baja_con_contacto', resultadoSinDato]),
    baja_en_cortes_puntos: z.number().nullable(),
  }),
  balance: z.object({
    resultado: z.enum(['faltan_litros', 'cuadra', 'no_se_puede_calcular']),
    faltante_l: z.number().nullable(),
    tolerancia_l: z.number().nullable(),
    motivo: motivoDesviacionSchema,
  }),
});
export type ComprobacionesDesviacion = z.infer<typeof comprobacionesDesviacionSchema>;

export const evidenciaDesviacionSchema = z.object({
  version: z.literal(VERSION_EVIDENCIA_DESVIACION),
  /** El recorrido y la cronología van de 3 horas antes a 3 horas después. */
  ventana_desde: z.string(),
  ventana_hasta: z.string(),
  /** Kilómetros entre el inicio y el fin de la desviación. */
  km: z.number().min(0),
  nivel: z.object({
    desde: z.string(),
    paso_min: z.number().int().min(1),
    valores: z.array(z.number().min(0).max(100).nullable()).max(MAX_VALORES_NIVEL_DESVIACION),
  }),
  recorrido: z
    .array(z.object({ t: z.string(), lat: z.number(), lng: z.number() }))
    .max(MAX_PUNTOS_RECORRIDO_DESVIACION),
  detenciones: z.array(
    z.object({
      numero: z.number().int().min(1),
      desde: z.string(),
      hasta: z.string(),
      lat: z.number(),
      lng: z.number(),
      nivel_inicio_pct: z.number(),
      nivel_fin_pct: z.number(),
      tipo: z.enum(['carga', 'normal']),
      es_desviacion: z.boolean(),
      /** El nombre del lugar en el informe del período, si esa detención estaba en él. */
      lugar: z.string().nullable(),
    }),
  ),
  cronologia: z.array(
    z.object({
      tipo: z.enum(['marcha', 'detencion']),
      desde: z.string(),
      hasta: z.string(),
      km: z.number().min(0),
      nivel_inicio_pct: z.number().nullable(),
      nivel_fin_pct: z.number().nullable(),
      motor_l: z.number().nullable(),
      /** En una detención: su número en `detenciones`. */
      detencion: z.number().int().min(1).nullable(),
    }),
  ),
  /** Si el equipo manda la llave de contacto. */
  tiene_contacto: z.boolean(),
  cortes_contacto: z.array(
    z.object({
      apagado_en: z.string(),
      /** Null si el contacto seguía cortado al terminar la detención. */
      encendido_en: z.string().nullable(),
      nivel_antes_pct: z.number().nullable(),
      nivel_despues_pct: z.number().nullable(),
    }),
  ),
  cargas_cercanas: z.array(
    z.object({
      en: z.string(),
      origen: z.enum(['detectada', 'registrada']),
      litros: z.number().nullable(),
      subida_puntos: z.number().nullable(),
    }),
  ),
  comprobaciones: comprobacionesDesviacionSchema,
});
export type EvidenciaDesviacion = z.infer<typeof evidenciaDesviacionSchema>;

/**
 * Lo que el trabajo deja dicho en una desviación abierta que no vino en la
 * corrida (`.specs/desviaciones-fuera-del-metodo`):
 * - `retirada_por_metodo`: sigue en la ventana y el método ya no la da como
 *   candidata. Deja de contar como pendiente.
 * - `cerrada_por_antiguedad`: salió de la ventana; su estado y su evidencia
 *   son definitivos y sigue pendiente hasta que Booster la resuelva.
 * - `confirmada_sin_deteccion`: una confirmada, todavía sin congelar, que el
 *   método dejó de detectar. No se retira sola: el cliente ya la vio.
 */
export const tipoMarcaDesviacionSchema = z.enum([
  'retirada_por_metodo',
  'cerrada_por_antiguedad',
  'confirmada_sin_deteccion',
]);
export type TipoMarcaDesviacion = z.infer<typeof tipoMarcaDesviacionSchema>;

export const marcaDesviacionSchema = z.object({
  tipo: tipoMarcaDesviacionSchema,
  /** Cuándo la marcó el trabajo. */
  en: z.string(),
  /** La versión del método de la corrida que la marcó. */
  version_metodo: z.number().int().min(1),
});
export type MarcaDesviacion = z.infer<typeof marcaDesviacionSchema>;

/** Lo que se sabía del camión cuando se guardó la desviación. */
export const datosDesviacionSchema = z.object({
  detalle: desviacionDetencionSchema,
  /** El nombre del lugar en el informe del período. */
  lugar: z.string().nullable(),
  /** Puntos de baja, sin recuperación, desde los que una detención es candidata. */
  umbral_puntos: z.number(),
  tiene_contador_motor: z.boolean(),
  origen_calibracion: z.enum(['camion', 'cargas', 'declarada', 'ninguna']),
  /** Cuándo se calculó el análisis del que sale. */
  analisis_calculado_en: z.string(),
  /** Ausente mientras el trabajo la sigue encontrando: refrescarla la quita. */
  marca: marcaDesviacionSchema.optional(),
});
export type DatosDesviacion = z.infer<typeof datosDesviacionSchema>;

/** La conclusión que escribe Booster al resolver (D2). */
export const resolucionDesviacionSchema = z.enum(['confirmada', 'explicada']);
export type ResolucionDesviacion = z.infer<typeof resolucionDesviacionSchema>;

/** El estado como lo dice el informe. */
export const estadoInformeDesviacionSchema = z.enum(['confirmada', 'por_analizar', 'explicada']);
export type EstadoInformeDesviacion = z.infer<typeof estadoInformeDesviacionSchema>;

/**
 * El estado del informe: manda la resolución de Booster. Sin ella, lo que
 * dice el balance: faltan litros («Confirmada»), no se pudo calcular («Por
 * analizar») o cuadra («Explicada»: el balance la explica).
 */
export function estadoInformeDe(d: {
  estado: z.infer<typeof estadoDesviacionSchema>;
  resolucion: ResolucionDesviacion | null;
}): EstadoInformeDesviacion {
  if (d.resolucion) {
    return d.resolucion;
  }
  switch (d.estado) {
    case 'confirmada':
      return 'confirmada';
    case 'descartada':
      return 'explicada';
    case 'sin_confirmar':
      return 'por_analizar';
  }
}

/**
 * D1: el cliente ve las confirmadas y las que Booster resolvió. Una «por
 * analizar», o una que el balance descartó, la ve solo Booster.
 */
export function desviacionVisibleParaCliente(d: {
  estado: z.infer<typeof estadoDesviacionSchema>;
  resolucion: ResolucionDesviacion | null;
}): boolean {
  return d.resolucion != null || d.estado === 'confirmada';
}

/** Una desviación guardada, como la lee el informe. */
export const desviacionGuardadaSchema = z.object({
  id: z.string(),
  vehiculo_id: z.string(),
  desde: z.string(),
  hasta: z.string(),
  estado: estadoDesviacionSchema,
  datos: datosDesviacionSchema,
  evidencia: evidenciaDesviacionSchema,
  resolucion: z
    .object({
      tipo: resolucionDesviacionSchema,
      causa: z.string(),
      resuelta_en: z.string(),
      resuelta_por: z.string().nullable(),
    })
    .nullable(),
});
export type DesviacionGuardada = z.infer<typeof desviacionGuardadaSchema>;

/** Una fila de `GET /vehiculos/:id/desviaciones`. */
export const desviacionListadaSchema = z.object({
  id: z.string(),
  desde: z.string(),
  hasta: z.string(),
  lat: z.number(),
  lng: z.number(),
  lugar: z.string().nullable(),
  baja_puntos: z.number(),
  faltante_l: z.number().nullable(),
  tolerancia_l: z.number().nullable(),
  estado: estadoInformeDesviacionSchema,
});
export type DesviacionListada = z.infer<typeof desviacionListadaSchema>;

export const listaDesviacionesVehiculoSchema = z.object({
  desviaciones: z.array(desviacionListadaSchema),
});
export type ListaDesviacionesVehiculo = z.infer<typeof listaDesviacionesVehiculoSchema>;

/** Largo de la causa que escribe Booster al resolver. */
export const CAUSA_DESVIACION_MIN = 10;
export const CAUSA_DESVIACION_MAX = 1000;

/** `POST /admin/plataforma/combustible/desviaciones/:desviacionId/resolucion`. */
export const resolverDesviacionBodySchema = z.object({
  resolucion: resolucionDesviacionSchema,
  causa: z.string().trim().min(CAUSA_DESVIACION_MIN).max(CAUSA_DESVIACION_MAX),
});
export type ResolverDesviacionBody = z.infer<typeof resolverDesviacionBodySchema>;

/** Una desviación guardada como la ve Booster: todas, con su resolución. */
export const desviacionPlataformaSchema = desviacionListadaSchema.extend({
  vehiculo_id: z.string(),
  resolucion: desviacionGuardadaSchema.shape.resolucion,
  /** Lo que el trabajo dejó dicho al dejar de encontrarla. Null si sigue vigente. */
  marca: marcaDesviacionSchema.nullable().default(null),
});
export type DesviacionPlataforma = z.infer<typeof desviacionPlataformaSchema>;

/** `GET /admin/plataforma/combustible/desviaciones`. */
export const listaDesviacionesPlataformaSchema = z.object({
  desviaciones: z.array(desviacionPlataformaSchema),
});
