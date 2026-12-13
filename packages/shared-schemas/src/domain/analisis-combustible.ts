import { z } from 'zod';

/**
 * Análisis de combustible de un camión (`.specs/desviacion-combustible-confiable`,
 * entrega 3). Lo calcula un trabajo programado con `packages/fuel-deviation`
 * sobre 30 días y se guarda en `analisis_combustible.resultado` (migración
 * 0094). Booster Fleet muestra solo lo confirmado (D1); el panel de Booster ve
 * todo. Se valida al escribir y al leer.
 */

/** Sube cuando cambia el método: un análisis de otra versión se trata como ausente. */
export const VERSION_METODO_COMBUSTIBLE = 12;

/** Días de telemetría que mira el análisis. */
export const DIAS_ANALISIS_COMBUSTIBLE = 30;

/**
 * Horas de telemetría que el análisis lee antes de la ventana, solo como
 * contexto: dan las cargas y los niveles de referencia de las primeras
 * detenciones. Nada que empiece ahí se informa (`.specs/desviaciones-borde-ventana`).
 */
export const MARGEN_CONTEXTO_COMBUSTIBLE_HORAS = 24;

export const estadoDesviacionSchema = z.enum(['confirmada', 'sin_confirmar', 'descartada']);
export type EstadoDesviacion = z.infer<typeof estadoDesviacionSchema>;

export const motivoDesviacionSchema = z.enum([
  'faltan_litros',
  'balance_cuadra',
  'sin_contador_motor',
  'sin_calibracion',
  /** El balance dice que faltan litros, con unos litros por punto que nadie comprobó. */
  'calibracion_sin_comprobar',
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
  /**
   * Cuándo se leyó cada nivel del balance: la media hora con lecturas más
   * cercana a 2 horas o más de la detención. Null sin lectura de ese lado, y en
   * las desviaciones guardadas antes de la versión 8 del método.
   */
  nivel_antes_en: z.string().nullable().default(null),
  nivel_despues_en: z.string().nullable().default(null),
  motor_l: z.number().nullable(),
  faltante_l: z.number().nullable(),
  tolerancia_l: z.number().nullable(),
  estado: estadoDesviacionSchema,
  motivo: motivoDesviacionSchema,
});
export type DesviacionDetencion = z.infer<typeof desviacionDetencionSchema>;

/**
 * Lo que envía el equipo ahora (`.specs/combustible-claro`): contador del
 * motor (IO 83) y nivel en porcentaje (IO 89) en sus últimas lecturas en
 * movimiento, con los datos que justifican la detección.
 */
export const fuenteDetectadaSchema = z.enum(['contador_y_nivel', 'contador', 'nivel', 'ninguna']);
export type FuenteDetectada = z.infer<typeof fuenteDetectadaSchema>;

export const deteccionFuenteSchema = z.object({
  fuente: fuenteDetectadaSchema,
  /** Las lecturas que mira la detección: las últimas en movimiento. */
  lecturas_recientes: z.number().int().min(0),
  /** False si el camión no se movió en la ventana y se miraron sus últimas lecturas. */
  en_movimiento: z.boolean(),
  /**
   * Si en la ventana mandaba combustible y ya no: la última lectura de lo que
   * dejó de mandar. Null si todavía manda algo o si nunca mandó.
   */
  dejo_de_enviar_en: z.string().nullable(),
  contador: z.object({
    detectado: z.boolean(),
    /** Porcentaje de las lecturas recientes con el contador. */
    porcentaje_recientes: z.number().min(0).max(100),
    ultima_lectura_en: z.string().nullable(),
    avance_l: z.number().nullable(),
  }),
  nivel: z.object({
    detectado: z.boolean(),
    /** Porcentaje de las lecturas recientes con el nivel. */
    porcentaje_recientes: z.number().min(0).max(100),
    ultima_lectura_en: z.string().nullable(),
    valores_distintos: z.number().int().min(0),
  }),
});
export type DeteccionFuente = z.infer<typeof deteccionFuenteSchema>;

/**
 * Lo que el informe del período muestra además de las desviaciones
 * (`.specs/informe-combustible-descargable`, entrega 1). Lo calcula el mismo
 * trabajo, de la misma serie, y queda guardado: el informe no relee la
 * telemetría.
 */
export const lecturaMovimientoSchema = z.enum([
  'carga',
  'sin_desviacion',
  'subida_nivel',
  'no_se_evalua',
  'desviacion',
]);
export type LecturaMovimiento = z.infer<typeof lecturaMovimientoSchema>;

export const motivoMovimientoSchema = z.enum([
  'carga',
  'nivel_bajo',
  'subida_sin_lectura_en_marcha',
  'subida_no_se_mantiene',
  'asentando',
  'subida_menor',
  'se_recupera',
  'no_se_recupera',
]);
export type MotivoMovimiento = z.infer<typeof motivoMovimientoSchema>;

/** Una detención en que el nivel cambió el umbral o más, con cómo se lee. */
export const movimientoNivelSchema = z.object({
  desde: z.string(),
  hasta: z.string(),
  lat: z.number(),
  lng: z.number(),
  nivel_inicio_pct: z.number(),
  nivel_fin_pct: z.number(),
  /** Positivo si el nivel subió. */
  cambio_puntos: z.number(),
  /** Nivel al retomar la marcha (10 a 30 minutos después). */
  nivel_en_marcha_pct: z.number().nullable(),
  lectura: lecturaMovimientoSchema,
  motivo: motivoMovimientoSchema,
  /** Con `asentando`: cuándo empezó la subida de la que el nivel se asentaba. */
  asentando_desde: z.string().nullable(),
  /** Con `desviacion`: lo que dice el balance. El cliente ve solo `confirmada` (D1). */
  estado_desviacion: estadoDesviacionSchema.nullable(),
  /** Índice en `lugares`. */
  lugar: z.number().int().min(0),
});
export type MovimientoNivel = z.infer<typeof movimientoNivelSchema>;

export const lugarCombustibleSchema = z.object({
  lat: z.number(),
  lng: z.number(),
  tipo: z.enum(['base', 'carga', 'sucursal', 'otro']),
  nombre: z.string(),
  movimientos: z.number().int().min(0),
});
export type LugarCombustible = z.infer<typeof lugarCombustibleSchema>;

export const resumenPeriodoSchema = z.object({
  km: z.number().min(0),
  dias_con_reporte: z.number().int().min(0),
  dias_con_lectura: z.number().int().min(0),
  detenciones_detectadas: z.number().int().min(0),
  detenciones_evaluadas: z.number().int().min(0),
  /** Una baja de estos puntos o más, sin recuperación, es candidata. */
  umbral_puntos: z.number(),
  /** Puntos que bajó el nivel en sus bajadas sostenidas en marcha, y los km de esas bajadas. */
  baja_nivel_puntos: z.number().min(0),
  baja_nivel_km: z.number().min(0),
  /** Tramos con reporte del equipo y sin lectura del nivel. */
  tramos_sin_dato: z.array(z.object({ desde: z.string(), hasta: z.string(), km: z.number() })),
});
export type ResumenPeriodo = z.infer<typeof resumenPeriodoSchema>;

/** Mediana del nivel por ventana: 30 días a 30 minutos son 1.440 valores. */
export const MAX_VALORES_SERIE_NIVEL = 1_500;

export const serieNivelSchema = z.object({
  /** Inicio de la primera ventana. Null si el camión no manda el nivel. */
  desde: z.string().nullable(),
  paso_min: z.number().int().min(1),
  valores: z.array(z.number().min(0).max(100).nullable()).max(MAX_VALORES_SERIE_NIVEL),
});
export type SerieNivel = z.infer<typeof serieNivelSchema>;

export const analisisCombustibleSchema = z.object({
  version_metodo: z.number().int(),
  calculado_en: z.string(),
  desde: z.string(),
  hasta: z.string(),
  puntos: z.number().int().min(0),
  /** La fuente CAN del camión cuando se calculó (`83`, `89`, `84` o `sin_sensor`). */
  fuente_combustible_can: z.string(),
  fuente_detectada: deteccionFuenteSchema,
  /** La última lectura del nivel (IO 89) de la ventana. Null si el camión no lo manda. */
  nivel_actual: z
    .object({
      pct: z.number().min(0).max(100),
      leido_en: z.string(),
    })
    .nullable(),
  calibracion: z.object({
    litros_por_punto: z.number().nullable(),
    /** `camion`: ciclos del contador del motor. `cargas`: cargas registradas contra la subida del nivel. */
    origen: z.enum(['camion', 'cargas', 'declarada', 'ninguna']),
    /** Ciclos del contador (`camion`) o cargas registradas usadas (`cargas`). */
    ciclos: z.number().int().min(0),
    capacidad_implicita_l: z.number().nullable(),
    capacidad_declarada_l: z.number().nullable(),
    revisar_capacidad: z.boolean(),
    /** Lo que dan los tramos de marcha de la ventana. Null con poca marcha o sin contador. */
    litros_por_punto_marcha: z.number().nullable(),
    /**
     * El balance confirma solo con la calibración comprobada: medida en el
     * camión sin contradecir la capacidad declarada, o declarada y respaldada
     * por los tramos de marcha (`.specs/metodo-combustible-cobertura`, Mejora 0).
     */
    comprobada: z.boolean(),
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
  resumen: resumenPeriodoSchema,
  movimientos: z.array(movimientoNivelSchema),
  serie_nivel: serieNivelSchema,
  lugares: z.array(lugarCombustibleSchema),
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

/**
 * Cargas registradas que el método necesita para calibrar los litros por
 * punto de un camión sin contador (`LOADS_MIN` de `packages/fuel-deviation`).
 */
export const CARGAS_PARA_CALIBRAR = 3;

/** La fuente con la que los trayectos leen el combustible, desde la detección. */
export type FuenteProvisionada = '83' | '89' | 'sin_sensor';

/**
 * Entrega 2 de `.specs/fuente-combustible-por-datos`: los trayectos leen el
 * contador si el equipo lo manda, si no el nivel, y sin combustible detectado
 * (o sin análisis) no inventan litros.
 */
export function fuenteProvisionadaDe(d: DeteccionFuente | null): FuenteProvisionada {
  if (!d) {
    return 'sin_sensor';
  }
  if (d.contador.detectado) {
    return '83';
  }
  if (d.nivel.detectado) {
    return '89';
  }
  return 'sin_sensor';
}

/**
 * Qué combustible ve el cliente de un camión (D1). Con contador, los litros
 * del contador. Solo con nivel, los litros recién cuando los litros por punto
 * salen de las cargas registradas; antes, el nivel en porcentaje.
 */
export type LecturaCliente =
  | 'contador'
  | 'nivel_calibrado'
  | 'nivel_sin_calibrar'
  | 'sin_combustible';

export const lecturaClienteSchema = z.enum([
  'contador',
  'nivel_calibrado',
  'nivel_sin_calibrar',
  'sin_combustible',
]);

/**
 * El estado de combustible de un camión, con el mismo texto en todas las
 * pantallas (`.specs/combustible-claro`). Nunca nombra sensores, IO ni la marca
 * del equipo.
 */
export const TEXTO_LECTURA_COMBUSTIBLE: Record<LecturaCliente, string> = {
  contador: 'Mide el consumo del motor',
  nivel_calibrado: 'Mide el nivel del estanque',
  nivel_sin_calibrar: 'Mide el nivel del estanque',
  sin_combustible: 'El equipo no envía combustible',
};

/** Sin análisis guardado todavía (un camión recién asociado, o antes de la primera corrida). */
export const TEXTO_COMBUSTIBLE_SIN_DATOS = 'Todavía sin datos del equipo';

/** Lo único que se le pide al cliente de un camión que mide el nivel sin cargas suficientes. */
export const TEXTO_REGISTRAR_CARGAS = `Registra ${CARGAS_PARA_CALIBRAR} cargas para ver los litros`;

/**
 * La capacidad con la que los trayectos pasan el nivel en % a litros
 * (`.specs/combustible-claro`, entrega 3): la que implica la calibración por
 * cargas registradas o por el contador del motor. Nunca la declarada: sin
 * calibración no hay litros del nivel (D1 de `fuente-combustible-por-datos`).
 */
export function capacidadParaLitrosDe(
  analisis: Pick<AnalisisCombustible, 'calibracion'> | null,
): number | null {
  if (!analisis) {
    return null;
  }
  const { origen, capacidad_implicita_l: capacidad } = analisis.calibracion;
  if (origen !== 'cargas' && origen !== 'camion') {
    return null;
  }
  return capacidad != null && capacidad > 0 ? capacidad : null;
}

/** El estado de combustible de un vehículo, como lo entrega `GET /vehiculos/:id`. */
export const combustibleVehiculoSchema = z.object({
  lectura: lecturaClienteSchema,
  /** Cargas registradas en la ventana del análisis. */
  cargas_registradas: z.number().int().min(0),
  cargas_necesarias: z.number().int().min(1),
  /** Cuándo se pidió que configuren el equipo, si la solicitud sigue abierta. */
  pedido_en: z.string().nullable(),
});
export type CombustibleVehiculo = z.infer<typeof combustibleVehiculoSchema>;

export function lecturaParaCliente(a: {
  fuente_detectada: DeteccionFuente;
  origen: AnalisisCombustible['calibracion']['origen'];
}): LecturaCliente {
  switch (a.fuente_detectada.fuente) {
    case 'contador_y_nivel':
    case 'contador':
      return 'contador';
    case 'nivel':
      return a.origen === 'cargas' ? 'nivel_calibrado' : 'nivel_sin_calibrar';
    case 'ninguna':
      return 'sin_combustible';
  }
}
