import { z } from 'zod';

/**
 * Análisis de combustible de un camión (`.specs/desviacion-combustible-confiable`,
 * entrega 3). Lo calcula un trabajo programado con `packages/fuel-deviation`
 * sobre 30 días y se guarda en `analisis_combustible.resultado` (migración
 * 0094). Booster Fleet muestra solo lo confirmado (D1); el panel de Booster ve
 * todo. Se valida al escribir y al leer.
 */

/** Sube cuando cambia el método: un análisis de otra versión se trata como ausente. */
export const VERSION_METODO_COMBUSTIBLE = 3;

/** Días de telemetría que mira el análisis. */
export const DIAS_ANALISIS_COMBUSTIBLE = 30;

export const estadoDesviacionSchema = z.enum(['confirmada', 'sin_confirmar', 'descartada']);
export type EstadoDesviacion = z.infer<typeof estadoDesviacionSchema>;

export const motivoDesviacionSchema = z.enum([
  'faltan_litros',
  'balance_cuadra',
  'sin_contador_motor',
  'sin_calibracion',
  'sin_datos',
  'carga_cercana',
]);
export type MotivoDesviacion = z.infer<typeof motivoDesviacionSchema>;

export const desviacionDetencionSchema = z.object({
  desde: z.string(),
  hasta: z.string(),
  lat: z.number(),
  lng: z.number(),
  baja_puntos: z.number(),
  nivel_antes_pct: z.number().nullable(),
  nivel_despues_pct: z.number().nullable(),
  motor_l: z.number().nullable(),
  faltante_l: z.number().nullable(),
  tolerancia_l: z.number().nullable(),
  estado: estadoDesviacionSchema,
  motivo: motivoDesviacionSchema,
});
export type DesviacionDetencion = z.infer<typeof desviacionDetencionSchema>;

/**
 * Lo que envía el equipo en la ventana del análisis
 * (`.specs/fuente-combustible-por-datos`): contador del motor (IO 83) y nivel
 * en porcentaje (IO 89), con los datos que justifican la detección.
 */
export const fuenteDetectadaSchema = z.enum(['contador_y_nivel', 'contador', 'nivel', 'ninguna']);
export type FuenteDetectada = z.infer<typeof fuenteDetectadaSchema>;

export const deteccionFuenteSchema = z.object({
  fuente: fuenteDetectadaSchema,
  puntos: z.number().int().min(0),
  contador: z.object({
    detectado: z.boolean(),
    porcentaje_puntos: z.number().min(0).max(100),
    ultima_lectura_en: z.string().nullable(),
    avance_l: z.number().nullable(),
  }),
  nivel: z.object({
    detectado: z.boolean(),
    porcentaje_puntos: z.number().min(0).max(100),
    ultima_lectura_en: z.string().nullable(),
    valores_distintos: z.number().int().min(0),
  }),
});
export type DeteccionFuente = z.infer<typeof deteccionFuenteSchema>;

export const analisisCombustibleSchema = z.object({
  version_metodo: z.number().int(),
  calculado_en: z.string(),
  desde: z.string(),
  hasta: z.string(),
  puntos: z.number().int().min(0),
  /** La fuente CAN del camión cuando se calculó (`83`, `89`, `84` o `sin_sensor`). */
  fuente_combustible_can: z.string(),
  fuente_detectada: deteccionFuenteSchema,
  calibracion: z.object({
    litros_por_punto: z.number().nullable(),
    /** `camion`: ciclos del contador del motor. `cargas`: cargas registradas contra la subida del nivel. */
    origen: z.enum(['camion', 'cargas', 'declarada', 'ninguna']),
    /** Ciclos del contador (`camion`) o cargas registradas usadas (`cargas`). */
    ciclos: z.number().int().min(0),
    capacidad_implicita_l: z.number().nullable(),
    capacidad_declarada_l: z.number().nullable(),
    revisar_capacidad: z.boolean(),
    ruido_puntos: z.number(),
    sigma_puntos: z.number(),
  }),
  tiene_contador_motor: z.boolean(),
  desviaciones: z.array(desviacionDetencionSchema),
  balance_detenciones: z.object({
    detenciones: z.number().int().min(0),
    neto_puntos: z.number(),
    neto_l: z.number().nullable(),
    piso_l: z.number().nullable(),
    supera: z.boolean(),
    estado: estadoDesviacionSchema,
  }),
  /** Cargas registradas contra el motor en el mes en curso. Null sin contador o sin cargas. */
  balance_mes: z
    .object({
      desde: z.string(),
      hasta: z.string(),
      cargado_l: z.number(),
      motor_l: z.number(),
      cambio_estanque_l: z.number(),
      faltante_l: z.number(),
      tolerancia_l: z.number(),
      supera: z.boolean(),
    })
    .nullable(),
  /**
   * Consumo según el sensor de nivel: bajadas sostenidas del nivel en marcha
   * (plan 3c). `litros` y `km` son de esas bajadas; las horas después de cada
   * carga no cuentan. `motor_l` son los litros del contador en los mismos
   * tramos, si el camión lo tiene. Null sin litros por punto o sin bajadas.
   */
  consumo_nivel: z
    .object({
      tramos: z.number().int().min(1),
      cargas: z.number().int().min(0),
      km: z.number(),
      litros: z.number(),
      litros_por_100_km: z.number().nullable(),
      motor_l: z.number().nullable(),
    })
    .nullable(),
  cargas: z.array(
    z.object({
      carga_id: z.string(),
      cargada_en: z.string(),
      litros: z.number(),
      calza: z.boolean(),
      entregado_l: z.number().nullable(),
      incompleta: z.boolean(),
    }),
  ),
});
export type AnalisisCombustible = z.infer<typeof analisisCombustibleSchema>;

/** Una fila de `GET /admin/plataforma/combustible`. */
export const analisisCombustiblePlataformaSchema = z.object({
  vehiculo_id: z.string(),
  patente: z.string(),
  empresa: z.object({ id: z.string(), nombre: z.string() }),
  fuente_combustible_can: z.string(),
  analisis: analisisCombustibleSchema.nullable(),
});
export const listaAnalisisCombustiblePlataformaSchema = z.object({
  vehiculos: z.array(analisisCombustiblePlataformaSchema),
});
