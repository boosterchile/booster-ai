import {
  type AnalisisCombustible,
  CARGAS_PARA_CALIBRAR,
  type LecturaMovimiento,
  type MovimientoNivel,
  lecturaParaCliente,
} from '@booster-ai/shared-schemas';

/**
 * Lo que dice el informe de combustible del período de un camión
 * (`.specs/informe-combustible-descargable`, entrega 1), como textos ya
 * resueltos. Sale del análisis guardado: no lee telemetría. El PDF solo dibuja
 * este modelo, así que lo que se prueba aquí es lo que el cliente lee.
 *
 * Reglas: nunca «robo»; litros solo con contador del motor o con calibración
 * por cargas registradas; horas de Chile continental; el equipo del camión se
 * nombra solo en «Alcance».
 */

const ZONA = 'America/Santiago';
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** Bajo este nivel la lectura oscila y no se evalúa (`LOW_LEVEL_PCT` del método). */
const NIVEL_BAJO_PCT = 15;

export interface EntradaInformePeriodo {
  patente: string;
  empresa: string;
  analisis: AnalisisCombustible;
  emitidoEn: Date;
}

export type TipoResultado = 'sin_desviacion' | 'con_desviacion' | 'sin_combustible';

export interface CifraInforme {
  valor: string;
  unidad: string;
  detalle: string;
}

export interface FilaRespaldo {
  fecha: string;
  horas: string;
  lugar: string;
  lat: number;
  lng: number;
  nivel: string;
  puntos: string;
  lectura: string;
  tono: 'bien' | 'neutro' | 'alerta';
  porQue: string;
}

export interface GraficoNivel {
  desdeMs: number;
  hastaMs: number;
  /** Tramos continuos de la serie: `[instante, nivel]`. */
  tramos: [number, number][][];
  cargas: { tMs: number; pct: number }[];
  sinDato: { desdeMs: number; hastaMs: number; texto: string }[];
  marcasDia: { tMs: number; texto: string }[];
}

export interface ModeloInformePeriodo {
  titulo: string;
  encabezado: { rotulo: string; valor: string }[];
  resultado: { tipo: TipoResultado; titulo: string; texto: string; detalle: string[] };
  cifras: CifraInforme[];
  grafico: GraficoNivel | null;
  /** Nota bajo el gráfico, o en su lugar si el camión no envía el nivel. */
  notaGrafico: string;
  comoSeDecide: string[];
  balance: { concepto: string; valor: string }[];
  alcance: string[];
  respaldo: FilaRespaldo[];
  notaRespaldo: string;
  pie: string;
}

function partes(ms: number) {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const v = (tipo: string) => p.find((x) => x.type === tipo)?.value ?? '';
  return {
    anio: v('year'),
    mes: Number(v('month')),
    dia: Number(v('day')),
    hora: `${v('hour')}:${v('minute')}`,
  };
}

export function fechaCorta(ms: number): string {
  const p = partes(ms);
  return `${p.dia} ${MESES[p.mes - 1] ?? ''}`;
}

export function fechaLarga(ms: number): string {
  return `${fechaCorta(ms)} ${partes(ms).anio}`;
}

export function horaChile(ms: number): string {
  return partes(ms).hora;
}

/** Número con coma decimal y punto de miles, sin depender del ICU del entorno. */
export function numero(valor: number, decimales = 0): string {
  const fijo = Math.abs(valor).toFixed(decimales);
  const [entero = '0', fraccion] = fijo.split('.');
  const miles = entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const signo = valor < 0 && Number(fijo) !== 0 ? '−' : '';
  return `${signo}${miles}${fraccion ? `,${fraccion}` : ''}`;
}

function conSigno(valor: number, decimales = 0): string {
  const texto = numero(valor, decimales);
  return valor > 0 && Number(Math.abs(valor).toFixed(decimales)) !== 0 ? `+${texto}` : texto;
}

function plural(n: number, uno: string, varios: string): string {
  return n === 1 ? uno : varios;
}

const ms = (iso: string) => new Date(iso).getTime();

/** Los litros se muestran solo con contador del motor o con calibración por cargas. */
function muestraLitros(a: AnalisisCombustible): boolean {
  return a.calibracion.origen === 'camion' || a.calibracion.origen === 'cargas';
}

const ETIQUETA: Record<LecturaMovimiento, string> = {
  carga: 'Carga',
  sin_desviacion: 'Sin desviación',
  subida_nivel: 'Subida de nivel',
  no_se_evalua: 'No se evalúa',
  desviacion: 'Desviación',
};

function leerMovimiento(m: MovimientoNivel): Pick<FilaRespaldo, 'lectura' | 'tono' | 'porQue'> {
  const sube = numero(Math.abs(m.cambio_puntos));
  const neutro = (lectura: LecturaMovimiento, porQue: string) => ({
    lectura: ETIQUETA[lectura],
    tono: 'neutro' as const,
    porQue,
  });
  const bien = (lectura: LecturaMovimiento, porQue: string) => ({
    lectura: ETIQUETA[lectura],
    tono: 'bien' as const,
    porQue,
  });
  switch (m.motivo) {
    case 'carga':
      return bien('carga', 'Carga de combustible: el nivel sube y se mantiene.');
    case 'nivel_bajo':
      return neutro(
        'no_se_evalua',
        `Nivel bajo ${NIVEL_BAJO_PCT} %: en ese rango la lectura oscila.`,
      );
    case 'subida_sin_lectura_en_marcha':
      return neutro(
        'subida_nivel',
        `Sube ${sube} puntos detenido, sin lectura en marcha después. No cuenta como carga.`,
      );
    case 'subida_no_se_mantiene':
      return neutro(
        'subida_nivel',
        `Sube ${sube} puntos detenido; en marcha queda en ${numero(m.nivel_en_marcha_pct ?? m.nivel_fin_pct)} %. Variación de la lectura, no una carga.`,
      );
    case 'asentando':
      return neutro(
        'no_se_evalua',
        m.asentando_desde
          ? `La lectura todavía se asentaba tras la subida de las ${horaChile(ms(m.asentando_desde))}.`
          : 'La lectura todavía se asentaba tras una subida.',
      );
    case 'subida_menor':
      return bien('sin_desviacion', `El nivel subió ${sube} puntos: variación de la lectura.`);
    case 'se_recupera':
      return bien('sin_desviacion', 'El nivel se recupera al retomar la marcha.');
    case 'no_se_recupera':
      // D1: el cliente ve como desviación solo lo confirmado por el balance.
      if (m.estado_desviacion === 'confirmada') {
        return {
          lectura: ETIQUETA.desviacion,
          tono: 'alerta',
          porQue: 'Baja que no se recupera y que el consumo del motor no explica.',
        };
      }
      if (m.estado_desviacion === 'descartada') {
        return bien('sin_desviacion', 'El consumo del motor explica la baja.');
      }
      return neutro(
        'no_se_evalua',
        `Baja de ${sube} puntos que los datos del equipo no permiten confirmar ni descartar.`,
      );
  }
}

function grafico(a: AnalisisCombustible): GraficoNivel | null {
  const serie = a.serie_nivel;
  if (!serie.desde || serie.valores.every((v) => v == null)) {
    return null;
  }
  const paso = serie.paso_min * 60_000;
  const inicio = ms(serie.desde);
  const tramos: [number, number][][] = [];
  let actual: [number, number][] = [];
  let previo: number | null = null;
  serie.valores.forEach((v, i) => {
    if (v == null) {
      return;
    }
    const t = inicio + (i + 0.5) * paso;
    // Más de seis horas sin lectura corta la línea: no se dibuja lo que no se midió.
    if (previo != null && t - previo > 6 * 3_600_000 && actual.length > 0) {
      tramos.push(actual);
      actual = [];
    }
    actual.push([t, v]);
    previo = t;
  });
  if (actual.length > 0) {
    tramos.push(actual);
  }
  const desdeMs = ms(a.desde);
  const hastaMs = ms(a.hasta);
  const marcasDia: GraficoNivel['marcasDia'] = [];
  const dias = Math.max(1, Math.round((hastaMs - desdeMs) / 86_400_000));
  const cada = Math.max(1, Math.ceil(dias / 6));
  for (let d = 0; d <= dias; d += cada) {
    const t = desdeMs + d * 86_400_000;
    marcasDia.push({ tMs: t, texto: fechaCorta(t) });
  }
  return {
    desdeMs,
    hastaMs,
    tramos,
    cargas: a.movimientos
      .filter((m) => m.lectura === 'carga')
      .map((m) => ({ tMs: ms(m.hasta), pct: m.nivel_fin_pct })),
    sinDato: a.resumen.tramos_sin_dato.map((t) => ({
      desdeMs: ms(t.desde),
      hastaMs: ms(t.hasta),
      texto: `Sin lectura del nivel · ${numero(t.km)} km`,
    })),
    marcasDia,
  };
}

export function modeloInformePeriodo(entrada: EntradaInformePeriodo): ModeloInformePeriodo {
  const a = entrada.analisis;
  const r = a.resumen;
  const litros = muestraLitros(a);
  const lpp = a.calibracion.litros_por_punto;
  const lectura = lecturaParaCliente({
    fuente_detectada: a.fuente_detectada,
    origen: a.calibracion.origen,
  });
  const umbral = numero(r.umbral_puntos, Number.isInteger(r.umbral_puntos) ? 0 : 1);
  const nombreLugar = (m: { lugar: number }) => a.lugares[m.lugar]?.nombre ?? 'Lugar sin nombre';

  // --- Resultado (D1: solo lo confirmado) ---
  const confirmadas = a.desviaciones.filter((d) => d.estado === 'confirmada');
  const acumulada = a.balance_detenciones.supera && a.balance_detenciones.estado === 'confirmada';
  const delMes = a.balance_mes?.supera ?? false;
  const cuantas = confirmadas.length + (acumulada ? 1 : 0) + (delMes ? 1 : 0);
  let resultado: ModeloInformePeriodo['resultado'];
  if (lectura === 'sin_combustible') {
    resultado = {
      tipo: 'sin_combustible',
      titulo: 'El equipo no envía combustible: no se pudo revisar',
      texto:
        'En el período el equipo del camión no envió el nivel del estanque ni el consumo del motor. Sin esos datos no hay nada que revisar.',
      detalle: [],
    };
  } else if (cuantas > 0) {
    const detalle = confirmadas.map((d) => {
      const lugar = a.movimientos.find((m) => m.desde === d.desde);
      const donde = lugar
        ? `${nombreLugar(lugar)} (${d.lat.toFixed(5)}, ${d.lng.toFixed(5)})`
        : `${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}`;
      const cuanto =
        litros && d.faltante_l != null
          ? `${numero(d.faltante_l)} L${d.tolerancia_l != null ? ` ± ${numero(d.tolerancia_l)}` : ''}`
          : `${numero(d.baja_puntos)} puntos de nivel`;
      return `${fechaLarga(ms(d.desde))}, ${horaChile(ms(d.desde))} a ${horaChile(ms(d.hasta))}, en ${donde}: ${cuanto}.`;
    });
    if (acumulada) {
      const b = a.balance_detenciones;
      detalle.push(
        `Suma de bajas pequeñas en ${numero(b.detenciones)} detenciones del período: ${
          litros && b.neto_l != null
            ? `${numero(b.neto_l)} L`
            : `${numero(b.neto_puntos, 1)} puntos de nivel`
        }, sin un lugar ni una hora únicos.`,
      );
    }
    if (delMes && a.balance_mes) {
      const bm = a.balance_mes;
      detalle.push(
        `Balance del ${fechaCorta(ms(bm.desde))} al ${fechaCorta(ms(bm.hasta))}: faltan ${numero(bm.faltante_l)} L ± ${numero(bm.tolerancia_l)} entre lo cargado y lo que consumió el motor.`,
      );
    }
    resultado = {
      tipo: 'con_desviacion',
      titulo: `${cuantas} ${plural(cuantas, 'desviación', 'desviaciones')} de combustible por analizar`,
      texto:
        'El balance de combustible no cuadra en lo que sigue. El informe dice cuándo y dónde; la causa hay que analizarla.',
      detalle,
    };
  } else {
    resultado = {
      tipo: 'sin_desviacion',
      titulo: 'Sin desviación de combustible en el período',
      texto:
        r.detenciones_evaluadas > 0
          ? `Se revisaron ${numero(r.detenciones_evaluadas)} detenciones con lectura confiable del nivel. En ninguna el nivel bajó ${umbral} puntos o más sin recuperarse, y la suma de las variaciones pequeñas no supera lo que la lectura varía sola.`
          : 'El balance entre lo cargado y lo que consumió el motor cuadra en el período.',
      detalle: [],
    };
  }

  // --- Cifras ---
  let consumo: CifraInforme;
  if (litros && a.consumo_nivel?.litros_por_100_km != null) {
    consumo = {
      valor: numero(a.consumo_nivel.litros_por_100_km, 1),
      unidad: 'L/100 km',
      detalle: `consumo en ${numero(a.consumo_nivel.km)} km de marcha. Un consumo alto puede venir de la vía o de la carga.`,
    };
  } else if (r.baja_nivel_km > 0) {
    consumo = {
      valor: numero((100 * r.baja_nivel_puntos) / r.baja_nivel_km, 1),
      unidad: 'puntos/100 km',
      detalle: `baja del nivel: ${numero(r.baja_nivel_puntos)} puntos en ${numero(r.baja_nivel_km)} km de marcha. Un consumo alto puede venir de la vía o de la carga.`,
    };
  } else {
    consumo = { valor: '—', unidad: '', detalle: 'consumo: sin tramos de marcha con lectura' };
  }
  const cifras: CifraInforme[] = [
    { valor: numero(r.km), unidad: 'km', detalle: 'recorridos en el período, según la posición' },
    {
      valor: numero(r.dias_con_lectura),
      unidad: `de ${numero(r.dias_con_reporte)} días`,
      detalle: 'con lectura del nivel, sobre los días en que el camión reportó',
    },
    {
      valor: numero(r.detenciones_evaluadas),
      unidad: `de ${numero(r.detenciones_detectadas)}`,
      detalle: `detenciones evaluadas; el resto son cargas, nivel bajo ${NIVEL_BAJO_PCT} % o lectura asentándose`,
    },
    consumo,
  ];

  // --- Gráfico ---
  const g = grafico(a);
  const notaGrafico = g
    ? `Nivel en porcentaje, mediana de cada media hora.${g.cargas.length > 0 ? ' Los círculos marcan las cargas.' : ''}${g.sinDato.length > 0 ? ' La zona sombreada es un tramo que el camión recorrió sin lectura del nivel.' : ''}`
    : lectura === 'sin_combustible'
      ? ''
      : 'Este camión no envía el nivel del estanque: el informe muestra el balance entre las cargas registradas y el consumo del motor.';

  // --- Balance ---
  const b = a.balance_detenciones;
  const pisoPuntos =
    b.piso_l != null && lpp
      ? b.piso_l / lpp
      : 3 * a.calibracion.sigma_puntos * Math.sqrt(b.detenciones);
  const balance: ModeloInformePeriodo['balance'] = [];
  if (r.detenciones_detectadas > 0) {
    balance.push(
      {
        concepto: `Bajas de ${umbral} puntos o más sin recuperación`,
        valor: numero(a.movimientos.filter((m) => m.motivo === 'no_se_recupera').length),
      },
      {
        concepto: `Suma de variaciones del nivel en ${numero(b.detenciones)} detenciones`,
        valor:
          litros && b.neto_l != null
            ? `${conSigno(-b.neto_l)} L`
            : `${conSigno(-b.neto_puntos, 1)} puntos`,
      },
      {
        concepto: 'Baja acumulada desde la que se informa una pérdida',
        valor:
          litros && b.piso_l != null ? `${numero(b.piso_l)} L` : `${numero(pisoPuntos, 1)} puntos`,
      },
    );
  }
  if (a.balance_mes) {
    const bm = a.balance_mes;
    balance.push(
      { concepto: 'Cargas registradas en el mes', valor: `${numero(bm.cargado_l)} L` },
      { concepto: 'Consumo del motor en el mes', valor: `${numero(bm.motor_l)} L` },
      { concepto: 'Cambio en el estanque', valor: `${conSigno(bm.cambio_estanque_l)} L` },
      {
        concepto: 'Diferencia entre lo cargado y lo consumido',
        valor: `${numero(bm.faltante_l)} L ± ${numero(bm.tolerancia_l)}`,
      },
    );
  }

  // --- Alcance ---
  const alcance: string[] = [];
  if (lectura === 'contador') {
    alcance.push(
      'El equipo del camión envía el consumo del motor: una baja se confirma o se descarta comparándola con los litros que el motor quemó.',
    );
  } else if (lectura === 'nivel_calibrado') {
    alcance.push(
      'El equipo del camión envía el nivel del estanque y no el consumo del motor. Los litros salen de las cargas registradas.',
    );
  } else if (lectura === 'nivel_sin_calibrar') {
    const faltan = Math.max(0, CARGAS_PARA_CALIBRAR - a.cargas.length);
    alcance.push(
      'El equipo del camión envía el nivel del estanque y no el consumo del motor: una baja se puede ver, pero no confirmar por sí sola.',
      faltan > 0
        ? `Este informe no trae cifras en litros. ${plural(faltan, 'Falta', 'Faltan')} ${numero(faltan)} ${plural(faltan, 'carga registrada', 'cargas registradas')} para pasar el nivel a litros.`
        : 'Este informe no trae cifras en litros: las cargas registradas todavía no calzan con las subidas del nivel.',
    );
  } else {
    alcance.push('El equipo del camión no envió datos de combustible en el período.');
  }
  if (g) {
    alcance.push(
      `Con el nivel bajo ${NIVEL_BAJO_PCT} % la lectura oscila y no se evalúa.`,
      'Después de una carga la lectura tarda en asentarse: hasta 4 horas tras una carga parcial y 90 minutos tras llenar el estanque. En ese lapso no se evalúa.',
    );
    if (a.tiene_contador_motor) {
      alcance.push(
        'Una subida del nivel de menos de 15 puntos en una detención cuenta como carga solo si una hora después sigue ahí.',
      );
    }
  }
  alcance.push('Las horas son de Chile continental.');

  // --- Respaldo ---
  const respaldo: FilaRespaldo[] = a.movimientos.map((m) => ({
    fecha: fechaCorta(ms(m.desde)),
    horas: `${horaChile(ms(m.desde))}–${horaChile(ms(m.hasta))}`,
    lugar: nombreLugar(m),
    lat: m.lat,
    lng: m.lng,
    nivel: `${numero(m.nivel_inicio_pct)} → ${numero(m.nivel_fin_pct)} %`,
    puntos: conSigno(m.cambio_puntos),
    ...leerMovimiento(m),
  }));

  return {
    titulo: 'Informe de combustible del período',
    encabezado: [
      { rotulo: 'Camión', valor: entrada.patente },
      { rotulo: 'Empresa', valor: entrada.empresa },
      { rotulo: 'Período', valor: `${fechaCorta(ms(a.desde))} – ${fechaLarga(ms(a.hasta))}` },
      {
        rotulo: 'Emitido',
        valor: `${fechaLarga(entrada.emitidoEn.getTime())}, ${horaChile(entrada.emitidoEn.getTime())}`,
      },
    ],
    resultado,
    cifras,
    grafico: g,
    notaGrafico,
    comoSeDecide: g
      ? [
          'Detenciones. Se compara el nivel al detenerse y al partir, en el mismo lugar.',
          `Candidatas. Una baja de ${umbral} puntos o más que el nivel no recupera en los 90 minutos siguientes queda como candidata, con fecha, hora y lugar.`,
          'Balance del período. Las bajas pequeñas se suman; si el total supera lo que la lectura varía sola, también se informa.',
        ]
      : [],
    balance,
    alcance,
    respaldo,
    notaRespaldo:
      respaldo.length > 0
        ? `Detenciones en que el nivel cambió ${umbral} puntos o más. «Base habitual» es donde el camión más pernocta; los demás lugares se nombran por repetición.`
        : '',
    pie: `${entrada.patente} · Informe de combustible del período · Booster Fleet`,
  };
}
