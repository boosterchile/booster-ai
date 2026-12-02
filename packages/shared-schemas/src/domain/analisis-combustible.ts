import { z } from 'zod';

/**
 * Análisis de combustible de un camión (`.specs/desviacion-combustible-confiable`,
 * entrega 3). Lo calcula un trabajo programado con `packages/fuel-deviation`
 * sobre 30 días y se guarda en `analisis_combustible.resultado` (migración
 * 0094). Booster Fleet muestra solo lo confirmado (D1); el panel de Booster ve
 * todo. Se valida al escribir y al leer.
 */

/** Sube cuando cambia el método: un análisis de otra versión se trata como ausente. */
export const VERSION_METODO_COMBUSTIBLE = 5;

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
