import {
  type DesviacionGuardada,
  type EstadoInformeDesviacion,
  estadoInformeDe,
} from '@booster-ai/shared-schemas';
import { fechaLarga, horaChile, numero } from './modelo-informe-periodo.js';

/**
 * Lo que dice el informe de una desviación de combustible
 * (`.specs/informe-combustible-descargable`, entrega 2), como textos ya
 * resueltos. Sale de la desviación guardada con su evidencia: no lee el
 * análisis ni la telemetría, así que es el mismo cuando la desviación ya salió
 * de la ventana de 30 días. El PDF solo dibuja este modelo.
 *
 * Reglas: nunca «robo»; siempre con fecha, hora y lugar; los litros son los
 * del contador del motor, los del balance o los de una carga registrada; las
 * horas son de Chile continental. El informe no concluye una causa: dice qué
 * descartan los datos y qué no.
 */

export interface EntradaInformeDesviacion {
  patente: string;
  empresa: string;
  desviacion: DesviacionGuardada;
  emitidoEn: Date;
}

export type Tono = 'bien' | 'neutro' | 'alerta';

export interface GraficoDia {
  desdeMs: number;
  hastaMs: number;
  /** Tramos continuos del nivel: `[instante, nivel]`. */
  tramos: [number, number][][];
  detenciones: { desdeMs: number; hastaMs: number; esDesviacion: boolean }[];
  cargas: { tMs: number; pct: number }[];
  marcasHora: { tMs: number; texto: string }[];
}

export interface Croquis {
  /** El recorrido en kilómetros desde la esquina suroeste: `[este, norte]`. */
  recorrido: [number, number][];
  detenciones: { numero: number; x: number; y: number; esDesviacion: boolean }[];
  anchoKm: number;
  altoKm: number;
}

export interface FilaCronologia {
  horas: string;
  que: string;
  nivel: string;
  registro: string;
  esDesviacion: boolean;
}

export interface FilaComprobacion {
  nombre: string;
  resultado: string;
  dato: string;
  tono: Tono;
}

export interface ModeloInformeDesviacion {
  titulo: string;
  encabezado: { rotulo: string; valor: string }[];
  /** El lugar de la desviación: su nombre, si lo tiene, y sus coordenadas. */
  lugar: string;
  lat: number;
  lng: number;
  estado: { tipo: EstadoInformeDesviacion; titulo: string; texto: string };
  grafico: GraficoDia | null;
  notaGrafico: string;
  croquis: Croquis | null;
  notaCroquis: string;
  detenciones: { numero: number; texto: string; lat: number; lng: number; esDesviacion: boolean }[];
  cronologia: FilaCronologia[];
  comprobaciones: FilaComprobacion[];
  /** La conclusión que escribió Booster al resolver (D2). Null si no la resolvió. */
  conclusion: { resultado: string; causa: string; firma: string } | null;
  nota: string;
  estados: { nombre: string; significado: string }[];
  pie: string;
}

const ms = (iso: string) => new Date(iso).getTime();
const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const KM_POR_GRADO = 111.32;

const TITULO_ESTADO: Record<EstadoInformeDesviacion, string> = {
  confirmada: 'Confirmada',
  por_analizar: 'Por analizar',
  explicada: 'Explicada',
};

const TITULO_RETIRADA = 'Retirada por el método';

function plural(n: number, uno: string, varios: string): string {
  return n === 1 ? uno : varios;
}

/** «30 minutos», «4 h» o «4 h 40 min»: en horas desde las dos horas. */
function lapso(minutos: number): string {
  if (minutos < 120) {
    return `${numero(minutos)} ${plural(minutos, 'minuto', 'minutos')}`;
  }
  const resto = minutos % 60;
  return `${Math.floor(minutos / 60)} h${resto > 0 ? ` ${resto} min` : ''}`;
}

function entero(valor: number): string {
  return numero(valor, Number.isInteger(valor) ? 0 : 1);
}

function pct(valor: number | null): string {
  return valor == null ? 'sin lectura' : `${entero(valor)} %`;
}

function coordenadas(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

function litrosConMargen(litros: number, margen: number | null): string {
  return `${numero(litros, 1)} L${margen != null ? ` ± ${numero(margen, 1)}` : ''}`;
}

function cuando(desdeMs: number, hastaMs: number): string {
  const dia = fechaLarga(desdeMs);
  const diaFin = fechaLarga(hastaMs);
  return dia === diaFin
    ? `${dia}, ${horaChile(desdeMs)} a ${horaChile(hastaMs)}`
    : `${dia} ${horaChile(desdeMs)} a ${diaFin} ${horaChile(hastaMs)}`;
}

function textoEstado(d: DesviacionGuardada, tipo: EstadoInformeDesviacion): string {
  const detalle = d.datos.detalle;
  const baja = `El nivel bajó ${entero(detalle.baja_puntos)} puntos en la detención y no se recuperó al retomar la marcha.`;
  if (d.resolucion) {
    return tipo === 'confirmada'
      ? `${baja} Booster la revisó y la confirmó.`
      : `${baja} Booster la revisó y encontró la causa.`;
  }
  if (tipo === 'confirmada') {
    return detalle.faltante_l != null
      ? `El balance del combustible dice que faltan ${litrosConMargen(detalle.faltante_l, detalle.tolerancia_l)}: el estanque bajó más de lo que quemó el motor en esas horas.`
      : `${baja} El balance del combustible dice que el estanque bajó más de lo que quemó el motor.`;
  }
  if (tipo === 'explicada') {
    return `${baja} El balance del combustible cuadra: el motor quemó lo que bajó el estanque en esas horas.`;
  }
  switch (detalle.motivo) {
    case 'sin_calibracion':
      return `${baja} Todavía no se sabe cuántos litros vale un punto de nivel de este camión, así que los datos no permiten confirmarla ni descartarla.`;
    case 'calibracion_sin_comprobar':
      return `${baja} Los litros que vale un punto de nivel de este camión no están comprobados, así que los datos no permiten confirmarla ni descartarla.`;
    case 'sin_datos':
      return `${baja} Faltan lecturas antes o después de la detención para calcular el balance, así que los datos no permiten confirmarla ni descartarla.`;
    case 'carga_cercana':
      return `${baja} Hay una carga cerca y el balance del combustible no se puede cuadrar, así que los datos no permiten confirmarla ni descartarla.`;
    default:
      return `${baja} El camión no envía el consumo del motor, así que los datos no permiten confirmarla ni descartarla.`;
  }
}

function graficoDe(d: DesviacionGuardada): GraficoDia | null {
  const nivel = d.evidencia.nivel;
  if (nivel.valores.every((v) => v == null)) {
    return null;
  }
  const paso = nivel.paso_min * MINUTO;
  const desdeMs = ms(nivel.desde);
  const hastaMs = desdeMs + nivel.valores.length * paso;
  const tramos: [number, number][][] = [];
  let actual: [number, number][] = [];
  nivel.valores.forEach((v, i) => {
    if (v == null) {
      if (actual.length > 0) {
        tramos.push(actual);
        actual = [];
      }
      return;
    }
    actual.push([desdeMs + i * paso + paso / 2, v]);
  });
  if (actual.length > 0) {
    tramos.push(actual);
  }
  const horas = (hastaMs - desdeMs) / HORA;
  const cada = horas <= 26 ? 3 : horas <= 50 ? 6 : 12;
  const marcasHora: GraficoDia['marcasHora'] = [];
  // Las marcas van en horas en punto de Chile: se busca la primera y se avanza.
  for (let t = Math.ceil(desdeMs / HORA) * HORA; t <= hastaMs; t += HORA) {
    const hora = horaChile(t);
    if (hora.endsWith(':00') && Number(hora.slice(0, 2)) % cada === 0) {
      marcasHora.push({ tMs: t, texto: hora });
    }
  }
  const valorEn = (t: number): number | null => {
    const i = Math.floor((t - desdeMs) / paso);
    for (let k = 0; k < 6; k++) {
      const v = nivel.valores[i + k] ?? nivel.valores[i - k];
      if (v != null) {
        return v;
      }
    }
    return null;
  };
  const cargas: GraficoDia['cargas'] = [];
  for (const carga of d.evidencia.cargas_cercanas) {
    const t = ms(carga.en);
    const v = t >= desdeMs && t <= hastaMs ? valorEn(t) : null;
    if (v != null) {
      cargas.push({ tMs: t, pct: v });
    }
  }
  return {
    desdeMs,
    hastaMs,
    tramos,
    detenciones: d.evidencia.detenciones
      .filter((x) => ms(x.hasta) >= desdeMs && ms(x.desde) <= hastaMs)
      .map((x) => ({ desdeMs: ms(x.desde), hastaMs: ms(x.hasta), esDesviacion: x.es_desviacion })),
    cargas,
    marcasHora,
  };
}

function croquisDe(d: DesviacionGuardada): Croquis | null {
  const puntos = d.evidencia.recorrido;
  if (puntos.length < 2) {
    return null;
  }
  const todos = [...puntos, ...d.evidencia.detenciones];
  const latMin = Math.min(...todos.map((p) => p.lat));
  const latMax = Math.max(...todos.map((p) => p.lat));
  const lngMin = Math.min(...todos.map((p) => p.lng));
  const lngMax = Math.max(...todos.map((p) => p.lng));
  const kmPorGradoLng = KM_POR_GRADO * Math.cos((((latMin + latMax) / 2) * Math.PI) / 180);
  const x = (lng: number) => (lng - lngMin) * kmPorGradoLng;
  const y = (lat: number) => (lat - latMin) * KM_POR_GRADO;
  return {
    recorrido: puntos.map((p) => [x(p.lng), y(p.lat)]),
    detenciones: d.evidencia.detenciones.map((s) => ({
      numero: s.numero,
      x: x(s.lng),
      y: y(s.lat),
      esDesviacion: s.es_desviacion,
    })),
    anchoKm: x(lngMax),
    altoKm: y(latMax),
  };
}

function cronologiaDe(d: DesviacionGuardada): FilaCronologia[] {
  const e = d.evidencia;
  return e.cronologia.map((t) => {
    const desdeMs = ms(t.desde);
    const hastaMs = ms(t.hasta);
    const horas = `${horaChile(desdeMs)}–${horaChile(hastaMs)}`;
    const nivel =
      t.nivel_inicio_pct != null && t.nivel_fin_pct != null
        ? `${entero(t.nivel_inicio_pct)} % → ${entero(t.nivel_fin_pct)} %`
        : 'Sin lectura';
    if (t.tipo === 'marcha') {
      return {
        horas,
        que: 'En marcha',
        nivel,
        registro: `Recorre ${numero(t.km, 1)} km.${
          t.motor_l != null ? ` El motor quema ${numero(t.motor_l, 1)} L.` : ''
        }`,
        esDesviacion: false,
      };
    }
    const detencion = e.detenciones.find((x) => x.numero === t.detencion);
    const minutos = Math.round((hastaMs - desdeMs) / MINUTO);
    const frases = [`Detenido ${numero(minutos)} min.`];
    if (detencion?.tipo === 'carga') {
      frases.push('Carga de combustible.');
    }
    if (t.motor_l != null && t.motor_l > 0) {
      frases.push(`El motor quema ${numero(t.motor_l, 1)} L detenido.`);
    }
    if (detencion?.es_desviacion) {
      frases.push(`El nivel baja ${entero(d.datos.detalle.baja_puntos)} puntos.`);
      for (const corte of e.cortes_contacto) {
        const hasta = corte.encendido_en
          ? `a ${horaChile(ms(corte.encendido_en))}`
          : 'hasta el fin de la detención';
        const niveles =
          corte.nivel_antes_pct != null && corte.nivel_despues_pct != null
            ? `: el nivel pasa de ${pct(corte.nivel_antes_pct)} a ${pct(corte.nivel_despues_pct)}`
            : '';
        frases.push(`Contacto cortado de ${horaChile(ms(corte.apagado_en))} ${hasta}${niveles}.`);
      }
    }
    return {
      horas,
      que: `Detención ${t.detencion ?? ''}${detencion?.lugar ? ` · ${detencion.lugar}` : ''}`.trim(),
      nivel,
      registro: frases.join(' '),
      esDesviacion: detencion?.es_desviacion ?? false,
    };
  });
}

function comprobacionesDe(d: DesviacionGuardada): FilaComprobacion[] {
  const e = d.evidencia;
  const c = e.comprobaciones;
  const filas: FilaComprobacion[] = [];

  // 1. Consumo del motor
  const motor = c.consumo_motor;
  const explica =
    motor.baja_esperada_puntos != null
      ? `Eso explica una baja de ${entero(motor.baja_esperada_puntos)} ${plural(motor.baja_esperada_puntos, 'punto', 'puntos')}; el nivel bajó ${entero(motor.baja_puntos)}.`
      : '';
  let datoMotor: string;
  if (motor.resultado === 'sin_dato') {
    datoMotor =
      'El camión no envía el consumo del motor y el período no tiene un consumo con qué comparar.';
  } else if (motor.motor_l != null) {
    datoMotor = `En la detención el motor quemó ${numero(motor.motor_l, 1)} L y el camión recorrió ${numero(motor.km, 1)} km. ${explica}`;
  } else {
    datoMotor = `En la detención el camión recorrió ${numero(motor.km, 1)} km. Con el consumo del camión en el período, ${explica.charAt(0).toLowerCase()}${explica.slice(1)}`;
  }
  filas.push({
    nombre: 'Consumo del motor',
    resultado:
      motor.resultado === 'lo_explica'
        ? 'Lo explica'
        : motor.resultado === 'no_lo_explica'
          ? 'No lo explica'
          : 'Sin dato',
    dato: datoMotor,
    tono:
      motor.resultado === 'lo_explica'
        ? 'bien'
        : motor.resultado === 'no_lo_explica'
          ? 'alerta'
          : 'neutro',
  });

  // 2. Carga cercana
  const carga = c.carga_cercana;
  if (carga.resultado === 'hay_carga') {
    const detalle = e.cargas_cercanas.map((x) =>
      x.origen === 'registrada'
        ? `Carga registrada${x.litros != null ? ` de ${numero(x.litros)} L` : ''} a las ${horaChile(ms(x.en))}.`
        : `Subida del nivel${x.subida_puntos != null ? ` de ${entero(x.subida_puntos)} puntos` : ''} a las ${horaChile(ms(x.en))}.`,
    );
    filas.push({
      nombre: 'Carga cercana',
      resultado:
        carga.minutos_antes != null && carga.minutos_despues != null
          ? `Hay una carga ${lapso(carga.minutos_antes)} antes y otra ${lapso(carga.minutos_despues)} después`
          : carga.minutos_antes != null
            ? `Hay una carga ${lapso(carga.minutos_antes)} antes`
            : `Hay una carga ${lapso(carga.minutos_despues ?? 0)} después`,
      // Una candidata empieza con la lectura ya asentada: lo que la carga
      // impide es comparar el nivel de antes con el de después.
      dato: [
        ...detalle,
        'Con una carga en ese lapso no hay un nivel sin carga a cada lado de la detención, y el balance no se puede cuadrar.',
      ].join(' '),
      tono: 'neutro',
    });
  } else {
    filas.push({
      nombre: 'Carga cercana',
      resultado: 'Sin cargas cerca',
      dato: 'No hay cargas detectadas ni registradas en el lapso que mira el balance: hasta 6,5 horas antes y 2,5 horas después de la detención.',
      tono: 'alerta',
    });
  }

  // 3. Recuperación
  const rec = c.recuperacion;
  filas.push({
    nombre: 'Recuperación',
    resultado:
      rec.resultado === 'se_recupera'
        ? 'Se recupera'
        : rec.resultado === 'no_se_recupera'
          ? 'No se recupera'
          : 'Sin dato',
    dato:
      rec.nivel_en_marcha_pct != null
        ? `Al partir el nivel era ${pct(rec.nivel_fin_pct)}; entre 10 y 30 minutos después, en marcha, ${pct(rec.nivel_en_marcha_pct)}.`
        : 'No hay lectura del nivel en marcha después de la detención.',
    tono:
      rec.resultado === 'se_recupera'
        ? 'bien'
        : rec.resultado === 'no_se_recupera'
          ? 'alerta'
          : 'neutro',
  });

  // 4. Contacto
  const contacto = c.contacto;
  const cortes = e.cortes_contacto.length;
  let datoContacto: string;
  if (contacto.resultado === 'sin_dato') {
    datoContacto = 'El camión no envía la llave de contacto.';
  } else if (cortes === 0) {
    datoContacto = 'Sin cortes de contacto en la detención: el nivel bajó con el contacto puesto.';
  } else {
    const baja =
      contacto.baja_en_cortes_puntos != null
        ? `entre antes y después el nivel baja ${entero(contacto.baja_en_cortes_puntos)} ${plural(contacto.baja_en_cortes_puntos, 'punto', 'puntos')}`
        : 'no hay lectura del nivel a cada lado';
    datoContacto = `${numero(cortes)} ${plural(cortes, 'corte', 'cortes')} de contacto en la detención: ${baja}.`;
  }
  filas.push({
    nombre: 'Contacto',
    resultado:
      contacto.resultado === 'cambia_al_dar_contacto'
        ? 'El nivel cambia al dar contacto'
        : contacto.resultado === 'baja_con_contacto'
          ? 'El nivel baja con el contacto puesto'
          : 'Sin dato',
    dato: datoContacto,
    tono: 'neutro',
  });

  // 5. Balance
  const balance = c.balance;
  const detalle = d.datos.detalle;
  // La hora de cada referencia; con la fecha si no es el día de la detención.
  const leido = (iso: string | null): string => {
    if (iso == null) {
      return '';
    }
    const t = ms(iso);
    return fechaLarga(t) === fechaLarga(ms(detalle.desde))
      ? ` (${horaChile(t)})`
      : ` (${fechaLarga(t)}, ${horaChile(t)})`;
  };
  const ventana =
    detalle.nivel_antes_pct != null && detalle.nivel_despues_pct != null && detalle.motor_l != null
      ? `Nivel asentado antes de la detención${leido(detalle.nivel_antes_en)}: ${pct(detalle.nivel_antes_pct)}. Después${leido(detalle.nivel_despues_en)}: ${pct(detalle.nivel_despues_pct)}. Entre las dos lecturas el motor quemó ${numero(detalle.motor_l, 1)} L.`
      : 'El balance compara el nivel asentado antes y después de la detención con los litros que quemó el motor.';
  if (balance.resultado === 'faltan_litros' && balance.faltante_l != null) {
    filas.push({
      nombre: 'Balance',
      resultado: `Faltan ${litrosConMargen(balance.faltante_l, balance.tolerancia_l)}`,
      dato: ventana,
      tono: 'alerta',
    });
  } else if (balance.resultado === 'cuadra') {
    filas.push({
      nombre: 'Balance',
      resultado: 'Cuadra',
      dato: `${ventana} No faltan litros.`,
      tono: 'bien',
    });
  } else {
    let resultado = 'No se puede calcular: falta el contador o la calibración';
    let dato =
      'El balance necesita los litros que quemó el motor y cuántos litros vale un punto de nivel.';
    if (balance.motivo === 'sin_datos') {
      resultado = 'No se puede calcular: faltan lecturas antes o después de la detención';
      dato =
        'El balance busca el nivel asentado a 2 horas o más de la detención, hasta 6 horas antes y 6 horas después.';
    } else if (balance.motivo === 'calibracion_sin_comprobar') {
      resultado = 'No se puede confirmar: la calibración del camión no está comprobada';
      dato = `${ventana} Los litros que vale un punto de nivel no están comprobados: no coinciden con lo que el camión gasta en marcha o con la capacidad declarada del estanque.`;
    } else if (balance.motivo === 'carga_cercana') {
      resultado = 'No se puede calcular: hay una carga en esas horas';
      dato = 'Con una carga dentro de la ventana del balance, el nivel no se puede comparar.';
    }
    filas.push({ nombre: 'Balance', resultado, dato, tono: 'neutro' });
  }
  return filas;
}

export function modeloInformeDesviacion(
  entrada: EntradaInformeDesviacion,
): ModeloInformeDesviacion {
  const d = entrada.desviacion;
  const detalle = d.datos.detalle;
  const desdeMs = ms(d.desde);
  const hastaMs = ms(d.hasta);
  const tipo = estadoInformeDe({ estado: d.estado, resolucion: d.resolucion?.tipo ?? null });
  // `.specs/desviaciones-fuera-del-metodo`: el método la retiró y nadie la ha
  // resuelto. Con la resolución de Booster manda su conclusión.
  const retirada =
    d.resolucion == null && d.datos.marca?.tipo === 'retirada_por_metodo' ? d.datos.marca : null;
  const propia = d.evidencia.detenciones.find((x) => x.es_desviacion);
  const grafico = graficoDe(d);
  const croquis = croquisDe(d);

  return {
    titulo: 'Informe de desviación de combustible',
    encabezado: [
      { rotulo: 'Camión', valor: entrada.patente },
      { rotulo: 'Empresa', valor: entrada.empresa },
      { rotulo: 'Cuándo', valor: cuando(desdeMs, hastaMs) },
      {
        rotulo: 'Variación',
        valor: `${numero(-detalle.baja_puntos, Number.isInteger(detalle.baja_puntos) ? 0 : 1)} puntos${
          propia ? ` (${pct(propia.nivel_inicio_pct)} a ${pct(propia.nivel_fin_pct)})` : ''
        }`,
      },
      { rotulo: 'Distancia en ese lapso', valor: `${numero(d.evidencia.km, 1)} km` },
      { rotulo: 'Emitido', valor: fechaLarga(entrada.emitidoEn.getTime()) },
    ],
    lugar: `${d.datos.lugar ? `${d.datos.lugar} · ` : ''}${coordenadas(detalle.lat, detalle.lng)}`,
    lat: detalle.lat,
    lng: detalle.lng,
    estado: retirada
      ? {
          tipo,
          titulo: TITULO_RETIRADA,
          texto: `El nivel bajó ${entero(detalle.baja_puntos)} puntos en la detención y quedó guardada como candidata. El método vigente (versión ${retirada.version_metodo}) dejó de considerarla candidata el ${fechaLarga(ms(retirada.en))}. La evidencia de este informe es la de la última corrida que la detectó.`,
        }
      : { tipo, titulo: TITULO_ESTADO[tipo], texto: textoEstado(d, tipo) },
    grafico,
    notaGrafico: grafico
      ? `Nivel del estanque cada ${numero(d.evidencia.nivel.paso_min)} minutos. Las franjas son detenciones; la de color es la de la desviación.${
          grafico.cargas.length > 0 ? ' El círculo marca la carga más cercana.' : ''
        } Horas de Chile continental.`
      : 'Ese día no hay lecturas del nivel del estanque para dibujar. Horas de Chile continental.',
    croquis,
    notaCroquis: croquis
      ? 'Croquis a escala del recorrido entre 3 horas antes y 3 horas después. Cada número es una detención; el de color es la de la desviación.'
      : 'No hay posiciones del camión entre 3 horas antes y 3 horas después para dibujar el recorrido.',
    detenciones: d.evidencia.detenciones.map((s) => ({
      numero: s.numero,
      texto: [
        `${horaChile(ms(s.desde))} a ${horaChile(ms(s.hasta))}`,
        s.lugar ?? (s.tipo === 'carga' ? 'Carga de combustible' : 'Detención'),
        ...(s.es_desviacion ? ['la de la desviación'] : []),
      ].join(' · '),
      lat: s.lat,
      lng: s.lng,
      esDesviacion: s.es_desviacion,
    })),
    cronologia: cronologiaDe(d),
    comprobaciones: comprobacionesDe(d),
    conclusion: d.resolucion
      ? {
          resultado: TITULO_ESTADO[d.resolucion.tipo],
          causa: d.resolucion.causa,
          firma: `Resuelta por ${
            d.resolucion.resuelta_por ? `${d.resolucion.resuelta_por}, de Booster,` : 'Booster'
          } el ${fechaLarga(ms(d.resolucion.resuelta_en))}.`,
        }
      : null,
    nota: d.resolucion
      ? 'Las comprobaciones son lo que dicen los datos por sí solos. La causa la escribió Booster al revisar la desviación. Un consumo alto también puede venir de la vía.'
      : 'Este informe no concluye una causa: dice qué descartan los datos y qué no. Un consumo alto también puede venir de la vía. Revisa la desviación con el conductor antes de sacar conclusiones.',
    estados: [
      {
        nombre: 'Confirmada',
        significado:
          'El balance dice que el estanque bajó más de lo que quemó el motor, o Booster la confirmó al revisarla.',
      },
      {
        nombre: 'Por analizar',
        significado: 'Los datos del camión no permiten confirmarla ni descartarla.',
      },
      {
        nombre: 'Explicada',
        significado: 'El balance del combustible cuadra, o Booster encontró la causa al revisarla.',
      },
      ...(retirada
        ? [
            {
              nombre: TITULO_RETIRADA,
              significado:
                'Fue candidata y el método vigente ya no la considera. No cuenta como pendiente.',
            },
          ]
        : []),
    ],
    pie: `${entrada.patente} · Informe de desviación de combustible · Booster Fleet`,
  };
}
