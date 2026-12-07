import { readFileSync } from 'node:fs';
import { type AnalisisCombustible, analisisCombustibleSchema } from '@booster-ai/shared-schemas';
import { describe, expect, it } from 'vitest';
import {
  type EntradaInformePeriodo,
  fechaCorta,
  horaChile,
  informePeriodoPdf,
  modeloInformePeriodo,
  numero,
  partirEnLineas,
} from '../src/index.js';
import { enlaces, textoPorPagina } from './texto-pdf.js';

/** El análisis de un mes real de un camión que solo envía el nivel, anonimizado. */
const SOLO_NIVEL: AnalisisCombustible = analisisCombustibleSchema.parse(
  JSON.parse(readFileSync(new URL('./analisis-solo-nivel.json', import.meta.url), 'utf8')),
);

const EMITIDO = new Date('2026-12-03T12:10:00Z');

function entrada(analisis: AnalisisCombustible): EntradaInformePeriodo {
  return { patente: 'ABCD12', empresa: 'Transportes Ejemplo SpA', analisis, emitidoEn: EMITIDO };
}

/** Un camión con contador del motor y una baja confirmada de 60 L. */
function conDesviacion(): AnalisisCombustible {
  const desde = '2026-11-20T15:00:00.000Z';
  const hasta = '2026-11-20T15:40:00.000Z';
  return {
    ...SOLO_NIVEL,
    fuente_detectada: {
      ...SOLO_NIVEL.fuente_detectada,
      fuente: 'contador_y_nivel',
      contador: {
        detectado: true,
        porcentaje_recientes: 100,
        ultima_lectura_en: '2026-12-01T19:05:00.000Z',
        avance_l: 1500,
      },
    },
    tiene_contador_motor: true,
    calibracion: {
      ...SOLO_NIVEL.calibracion,
      origen: 'camion',
      litros_por_punto: 5.6,
      ciclos: 4,
      capacidad_implicita_l: 560,
    },
    consumo_nivel: {
      tramos: 4,
      cargas: 4,
      km: 2540.5,
      litros: 1047.2,
      litros_por_100_km: 41.2,
      motor_l: 1040,
    },
    desviaciones: [
      {
        desde,
        hasta,
        lat: 30.25,
        lng: -33.6,
        baja_puntos: 11,
        nivel_antes_pct: 62,
        nivel_despues_pct: 44,
        nivel_antes_en: null,
        nivel_despues_en: null,
        motor_l: 42,
        faltante_l: 58.8,
        tolerancia_l: 11.2,
        estado: 'confirmada',
        motivo: 'faltan_litros',
      },
    ],
    balance_detenciones: {
      detenciones: 40,
      neto_puntos: 3.5,
      neto_l: 19.6,
      piso_l: 120,
      supera: false,
      estado: 'descartada',
    },
    movimientos: [
      ...SOLO_NIVEL.movimientos,
      {
        desde,
        hasta,
        lat: 30.25,
        lng: -33.6,
        nivel_inicio_pct: 62,
        nivel_fin_pct: 51,
        cambio_puntos: -11,
        nivel_en_marcha_pct: 51,
        lectura: 'desviacion',
        motivo: 'no_se_recupera',
        asentando_desde: null,
        estado_desviacion: 'confirmada',
        lugar: 0,
      },
    ],
  };
}

const PROHIBIDAS = [/robo/i, /teltonika/i, /IO 8/, /fuente CAN/i, /sensor/i];

describe('modeloInformePeriodo: un mes real de un camión que solo envía el nivel', () => {
  const m = modeloInformePeriodo(entrada(SOLO_NIVEL));

  it('dice que no hubo desviación y cuánto se revisó', () => {
    expect(m.resultado.tipo).toBe('sin_desviacion');
    expect(m.resultado.titulo).toBe('Sin desviación de combustible en el período');
    expect(m.resultado.texto).toContain('74 detenciones');
    expect(m.cifras.map((c) => `${c.valor} ${c.unidad}`)).toEqual([
      '4.971 km',
      '17 de 24 días',
      '74 de 106',
      '7,4 puntos/100 km',
    ]);
  });

  it('respalda con las 13 detenciones en que el nivel cambió 5 puntos o más', () => {
    const cuenta = (lectura: string) => m.respaldo.filter((f) => f.lectura === lectura).length;
    expect(m.respaldo).toHaveLength(13);
    expect(cuenta('Carga')).toBe(2);
    expect(cuenta('Subida de nivel')).toBe(6);
    expect(cuenta('No se evalúa')).toBe(4);
    expect(cuenta('Sin desviación')).toBe(1);
    expect(cuenta('Desviación')).toBe(0);
    expect(m.respaldo[3]).toMatchObject({
      fecha: '17 nov',
      horas: '07:21–07:31',
      lugar: 'Lugar de carga 1',
      nivel: '0 → 51 %',
      puntos: '+51',
    });
  });

  it('el balance va en puntos de nivel, con el límite desde el que se informa', () => {
    expect(m.balance).toEqual([
      { concepto: 'Bajas de 5 puntos o más sin recuperación', valor: '0' },
      { concepto: 'Suma de variaciones del nivel en 74 detenciones', valor: '+27,0 puntos' },
      { concepto: 'Baja acumulada desde la que se informa una pérdida', valor: '38,8 puntos' },
    ]);
  });

  it('el alcance dice que no hay litros y cuántas cargas faltan', () => {
    expect(m.alcance.join(' ')).toContain('no trae cifras en litros');
    expect(m.alcance.join(' ')).toContain('Faltan 3 cargas registradas');
    expect(m.alcance.at(-1)).toBe('Las horas son de Chile continental.');
  });

  it('el gráfico marca las dos cargas y el tramo sin lectura', () => {
    expect(m.grafico?.cargas).toHaveLength(2);
    expect(m.grafico?.sinDato).toHaveLength(1);
    expect(m.grafico?.sinDato[0]?.texto).toBe('Sin lectura del nivel · 2.296 km');
    expect(m.grafico?.tramos.length).toBeGreaterThan(3);
  });
});

describe('informePeriodoPdf', () => {
  it('sin litros ni palabras vetadas en el texto del PDF de un camión sin contador ni cargas', async () => {
    const pdf = await informePeriodoPdf(entrada(SOLO_NIVEL));
    const paginas = await textoPorPagina(pdf);
    const texto = paginas.join(' ');
    expect(paginas).toHaveLength(2);
    expect(texto).toContain('Sin desviación de combustible en el período');
    expect(texto).toContain('ABCD12');
    expect(texto).toContain('Transportes Ejemplo SpA');
    expect(texto).toContain('3 nov – 3 dic 2026');
    expect(texto).toContain('74 de 106');
    expect(texto).toContain('Página 2 de 2');
    // Criterio 2: ninguna cifra en litros.
    expect(texto).not.toMatch(/\d\s?L\b/);
    expect(texto).not.toMatch(/L\/100/);
    for (const palabra of PROHIBIDAS) {
      expect(texto).not.toMatch(palabra);
    }
  });

  it('cada coordenada del respaldo lleva su enlace al mapa', async () => {
    const urls = await enlaces(await informePeriodoPdf(entrada(SOLO_NIVEL)));
    expect(urls).toHaveLength(13);
    expect(urls[3]).toBe('https://www.google.com/maps?q=29.96835,-33.80682');
  });

  it('con contador y una baja confirmada: una desviación por analizar con fecha, hora, lugar y litros', async () => {
    const m = modeloInformePeriodo(entrada(conDesviacion()));
    expect(m.resultado.tipo).toBe('con_desviacion');
    expect(m.resultado.titulo).toBe('1 desviación de combustible por analizar');
    expect(m.resultado.detalle).toEqual([
      '20 nov 2026, 12:00 a 12:40, en Lugar A (30.25000, -33.60000): 59 L ± 11.',
    ]);
    expect(m.respaldo.at(-1)).toMatchObject({ lectura: 'Desviación', tono: 'alerta' });
    expect(m.cifras[3]).toMatchObject({ valor: '41,2', unidad: 'L/100 km' });
    expect(m.balance[1]?.valor).toBe('−20 L');
    const texto = (await textoPorPagina(await informePeriodoPdf(entrada(conDesviacion())))).join(
      ' ',
    );
    expect(texto).toContain('1 desviación de combustible por analizar');
    expect(texto).toContain('59 L ± 11');
    for (const palabra of PROHIBIDAS) {
      expect(texto).not.toMatch(palabra);
    }
  });
});

describe('modeloInformePeriodo: los otros casos', () => {
  it('dos desviaciones, la suma de bajas pequeñas y el balance del mes cuentan cada una', () => {
    const base = conDesviacion();
    const a: AnalisisCombustible = {
      ...base,
      desviaciones: [
        ...base.desviaciones,
        {
          ...(base.desviaciones[0] as AnalisisCombustible['desviaciones'][number]),
          desde: '2026-11-25T10:00:00.000Z',
          hasta: '2026-11-25T10:30:00.000Z',
          faltante_l: null,
          tolerancia_l: null,
        },
        {
          ...(base.desviaciones[0] as AnalisisCombustible['desviaciones'][number]),
          estado: 'sin_confirmar',
        },
      ],
      balance_detenciones: {
        ...base.balance_detenciones,
        supera: true,
        estado: 'confirmada',
        neto_l: 150,
      },
      balance_mes: {
        desde: '2026-11-01T03:00:00.000Z',
        hasta: '2026-12-01T03:00:00.000Z',
        cargado_l: 3000,
        motor_l: 2700,
        cambio_estanque_l: 20,
        faltante_l: 280,
        tolerancia_l: 60,
        supera: true,
      },
    };
    const m = modeloInformePeriodo(entrada(a));
    expect(m.resultado.titulo).toBe('4 desviaciones de combustible por analizar');
    expect(m.resultado.detalle).toHaveLength(4);
    expect(m.resultado.detalle[1]).toContain('30.25000, -33.60000: 11 puntos de nivel.');
    expect(m.resultado.detalle[2]).toContain('150 L');
    expect(m.resultado.detalle[3]).toContain('faltan 280 L ± 60');
    expect(m.balance.map((b) => b.concepto)).toContain('Consumo del motor en el mes');
  });

  it('la suma de bajas pequeñas sin litros va en puntos', () => {
    const a: AnalisisCombustible = {
      ...SOLO_NIVEL,
      balance_detenciones: {
        ...SOLO_NIVEL.balance_detenciones,
        supera: true,
        estado: 'confirmada',
        neto_puntos: 44.5,
      },
    };
    const m = modeloInformePeriodo(entrada(a));
    expect(m.resultado.titulo).toBe('1 desviación de combustible por analizar');
    expect(m.resultado.detalle[0]).toContain('44,5 puntos de nivel');
  });

  it('una candidata sin confirmar no se le muestra al cliente como desviación (D1)', () => {
    const base = conDesviacion();
    const sinConfirmar = base.movimientos.map((x) =>
      x.lectura === 'desviacion' ? { ...x, estado_desviacion: 'sin_confirmar' as const } : x,
    );
    const descartada = base.movimientos.map((x) =>
      x.lectura === 'desviacion' ? { ...x, estado_desviacion: 'descartada' as const } : x,
    );
    const m1 = modeloInformePeriodo(
      entrada({ ...base, desviaciones: [], movimientos: sinConfirmar }),
    );
    expect(m1.resultado.tipo).toBe('sin_desviacion');
    expect(m1.respaldo.at(-1)).toMatchObject({ lectura: 'No se evalúa', tono: 'neutro' });
    expect(m1.respaldo.at(-1)?.porQue).toContain('no permiten confirmar ni descartar');
    const m2 = modeloInformePeriodo(
      entrada({ ...base, desviaciones: [], movimientos: descartada }),
    );
    expect(m2.respaldo.at(-1)).toMatchObject({ lectura: 'Sin desviación', tono: 'bien' });
  });

  it('un camión que no envía combustible: no se pudo revisar', async () => {
    const a: AnalisisCombustible = {
      ...SOLO_NIVEL,
      fuente_detectada: {
        ...SOLO_NIVEL.fuente_detectada,
        fuente: 'ninguna',
        nivel: { ...SOLO_NIVEL.fuente_detectada.nivel, detectado: false },
      },
      resumen: {
        ...SOLO_NIVEL.resumen,
        detenciones_detectadas: 0,
        detenciones_evaluadas: 0,
        baja_nivel_km: 0,
        baja_nivel_puntos: 0,
        tramos_sin_dato: [],
      },
      movimientos: [],
      lugares: [],
      serie_nivel: { desde: null, paso_min: 30, valores: [] },
    };
    const m = modeloInformePeriodo(entrada(a));
    expect(m.resultado.titulo).toBe('El equipo no envía combustible: no se pudo revisar');
    expect(m.grafico).toBeNull();
    expect(m.notaGrafico).toBe('');
    expect(m.balance).toEqual([]);
    expect(m.respaldo).toEqual([]);
    expect(m.cifras[3]?.valor).toBe('—');
    const paginas = await textoPorPagina(await informePeriodoPdf(entrada(a)));
    expect(paginas).toHaveLength(1);
    expect(paginas[0]).toContain('no se pudo revisar');
  });

  it('un camión solo con contador del motor: sin gráfico ni tabla, con el balance del mes', () => {
    const a: AnalisisCombustible = {
      ...conDesviacion(),
      fuente_detectada: { ...conDesviacion().fuente_detectada, fuente: 'contador' },
      desviaciones: [],
      resumen: {
        ...SOLO_NIVEL.resumen,
        detenciones_detectadas: 0,
        detenciones_evaluadas: 0,
        baja_nivel_km: 0,
        baja_nivel_puntos: 0,
        tramos_sin_dato: [],
      },
      movimientos: [],
      lugares: [],
      serie_nivel: { desde: null, paso_min: 30, valores: [] },
      consumo_nivel: null,
      balance_mes: {
        desde: '2026-11-01T03:00:00.000Z',
        hasta: '2026-12-01T03:00:00.000Z',
        cargado_l: 3000,
        motor_l: 2960,
        cambio_estanque_l: 20,
        faltante_l: 20,
        tolerancia_l: 60,
        supera: false,
      },
    };
    const m = modeloInformePeriodo(entrada(a));
    expect(m.resultado.tipo).toBe('sin_desviacion');
    expect(m.resultado.texto).toBe(
      'El balance entre lo cargado y lo que consumió el motor cuadra en el período.',
    );
    expect(m.grafico).toBeNull();
    expect(m.notaGrafico).toContain('no envía el nivel del estanque');
    expect(m.comoSeDecide).toEqual([]);
    expect(m.balance.map((b) => b.valor)).toEqual(['3.000 L', '2.960 L', '+20 L', '20 L ± 60']);
    expect(m.alcance[0]).toContain('envía el consumo del motor');
  });

  it('con contador el alcance dice cuándo una subida chica cuenta como carga', () => {
    const REGLA =
      'Una subida del nivel de menos de 15 puntos en una detención cuenta como carga solo si una hora después sigue ahí.';
    expect(modeloInformePeriodo(entrada(conDesviacion())).alcance).toContain(REGLA);
    // Sin contador del motor la regla no aplica (D4).
    expect(modeloInformePeriodo(entrada(SOLO_NIVEL)).alcance).not.toContain(REGLA);
  });

  it('con el nivel calibrado por cargas el alcance lo dice; con cargas que no calzan también', () => {
    const calibrado = modeloInformePeriodo(
      entrada({ ...SOLO_NIVEL, calibracion: { ...SOLO_NIVEL.calibracion, origen: 'cargas' } }),
    );
    expect(calibrado.alcance[0]).toContain('Los litros salen de las cargas registradas');
    const carga = {
      carga_id: 'c',
      cargada_en: '2026-11-17T10:30:00.000Z',
      litros: 300,
      calza: false,
      entregado_l: null,
      incompleta: false,
    };
    const sinCalzar = modeloInformePeriodo(
      entrada({ ...SOLO_NIVEL, cargas: [carga, carga, carga] }),
    );
    expect(sinCalzar.alcance[1]).toContain('todavía no calzan');
    const unaFalta = modeloInformePeriodo(entrada({ ...SOLO_NIVEL, cargas: [carga, carga] }));
    expect(unaFalta.alcance[1]).toContain('Falta 1 carga registrada');
  });

  it('los textos del respaldo cubren cada motivo', () => {
    const base = SOLO_NIVEL.movimientos[0] as AnalisisCombustible['movimientos'][number];
    const con = (extra: Partial<typeof base>) =>
      modeloInformePeriodo(entrada({ ...SOLO_NIVEL, movimientos: [{ ...base, ...extra }] }))
        .respaldo[0];
    expect(con({ motivo: 'se_recupera', lectura: 'sin_desviacion' })?.porQue).toBe(
      'El nivel se recupera al retomar la marcha.',
    );
    expect(con({ motivo: 'asentando', asentando_desde: null })?.porQue).toBe(
      'La lectura todavía se asentaba tras una subida.',
    );
    expect(con({ motivo: 'subida_no_se_mantiene', nivel_en_marcha_pct: null })?.porQue).toContain(
      'queda en 76 %',
    );
    expect(con({ lugar: 99 })?.lugar).toBe('Lugar sin nombre');
  });
});

describe('formato', () => {
  it('números con coma decimal, punto de miles y signo tipográfico', () => {
    expect(numero(4970.98)).toBe('4.971');
    expect(numero(7.36, 1)).toBe('7,4');
    expect(numero(-27, 1)).toBe('−27,0');
    expect(numero(-0.04, 1)).toBe('0,0');
    expect(numero(1234567)).toBe('1.234.567');
  });

  it('fechas y horas de Chile continental', () => {
    const t = Date.parse('2026-11-17T10:21:12Z');
    expect(fechaCorta(t)).toBe('17 nov');
    expect(horaChile(t)).toBe('07:21');
    // Invierno: UTC−4.
    expect(horaChile(Date.parse('2026-07-01T12:00:00Z'))).toBe('08:00');
  });

  it('parte un texto en líneas que caben, y una palabra larga queda sola', () => {
    const fuente = { widthOfTextAtSize: (t: string, tamano: number) => t.length * tamano * 0.5 };
    expect(partirEnLineas('uno dos tres cuatro', fuente, 10, 40)).toEqual([
      'uno dos',
      'tres',
      'cuatro',
    ]);
    expect(partirEnLineas('supercalifragilístico sí', fuente, 10, 40)).toEqual([
      'supercalifragilístico',
      'sí',
    ]);
    expect(partirEnLineas('   ', fuente, 10, 40)).toEqual([]);
  });
});
