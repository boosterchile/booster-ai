import { SeriesBuilder, honestCycles } from '@booster-ai/fuel-deviation/fixture';
import { levelOnlyTruckPoints } from '@booster-ai/fuel-deviation/fixture-level-only';
import {
  type AnalisisCombustible,
  type DeteccionFuente,
  MARGEN_CONTEXTO_COMBUSTIBLE_HORAS,
  VERSION_METODO_COMBUSTIBLE,
  analisisCombustibleSchema,
} from '@booster-ai/shared-schemas';
import { describe, expect, it, vi } from 'vitest';
import {
  type CargaParaAnalisis,
  analizarCombustibleFlota,
  armarAnalisisCombustible,
  balancesMesDe,
  consumosNivelDe,
  desviacionesConfirmadasDe,
  deteccionDesdeCenso,
  filaACenso,
  filaASerie,
  inicioMesSantiago,
  nivelesSinCalibrarDe,
  nombrarLugares,
} from './analisis-combustible.js';

/** Un camión que manda contador y nivel en todos sus puntos. */
const DETECCION: DeteccionFuente = {
  fuente: 'contador_y_nivel',
  lecturas_recientes: 500,
  en_movimiento: true,
  dejo_de_enviar_en: null,
  contador: {
    detectado: true,
    porcentaje_recientes: 100,
    ultima_lectura_en: '2026-11-29T11:59:00.000Z',
    avance_l: 900,
  },
  nivel: {
    detectado: true,
    porcentaje_recientes: 100,
    ultima_lectura_en: '2026-11-29T11:59:00.000Z',
    valores_distintos: 80,
  },
};

/** Las series del generador parten el 1 de noviembre de 2026 a las 12:00 UTC. */
function camion(opts: { motor?: boolean } = {}) {
  return new SeriesBuilder({
    capacityL: 560,
    startLiters: 200,
    withEngineCounter: opts.motor ?? true,
  });
}

function armar(
  s: SeriesBuilder,
  extra: Partial<Parameters<typeof armarAnalisisCombustible>[0]> = {},
) {
  const desde = new Date(s.points[0]?.tMs ?? 0);
  const ahora = new Date(s.nowMs);
  return armarAnalisisCombustible({
    puntos: s.points,
    capacidadDeclaradaL: 560,
    fuenteCombustibleCan: '83',
    deteccion: DETECCION,
    cargas: [],
    desde,
    hasta: ahora,
    ahora,
    ...extra,
  });
}

describe('armarAnalisisCombustible', () => {
  it('un mes honesto: calibra con el camión, sin confirmadas, y el resultado valida', () => {
    const analisis = armar(honestCycles(camion(), 5));
    expect(analisisCombustibleSchema.safeParse(analisis).success).toBe(true);
    expect(analisis.version_metodo).toBe(VERSION_METODO_COMBUSTIBLE);
    expect(analisis.calibracion.origen).toBe('camion');
    expect(analisis.calibracion.capacidad_declarada_l).toBe(560);
    expect(analisis.tiene_contador_motor).toBe(true);
    expect(analisis.desviaciones.filter((d) => d.estado === 'confirmada')).toEqual([]);
    expect(analisis.puntos).toBeGreaterThan(0);
  });

  it('60 L sacados en una detención: una desviación confirmada con fecha, lugar y litros', () => {
    const s = honestCycles(camion(), 4);
    s.refuel(560).drive(240, 70, 32).stop(40, { extractL: 60 }).drive(240, 70, 32);
    const analisis = armar(s);
    const confirmadas = analisis.desviaciones.filter((d) => d.estado === 'confirmada');
    expect(confirmadas).toHaveLength(1);
    const d = confirmadas[0];
    expect(d?.motivo).toBe('faltan_litros');
    expect(d?.faltante_l ?? 0).toBeGreaterThan(45);
    // Con lecturas a 2 horas de la detención, de ahí salen los dos niveles del balance.
    const DOS_HORAS = 2 * 3_600_000;
    expect(new Date(d?.nivel_antes_en ?? 0).getTime()).toBe(
      new Date(d?.desde ?? 0).getTime() - DOS_HORAS,
    );
    expect(new Date(d?.nivel_despues_en ?? 0).getTime()).toBe(
      new Date(d?.hasta ?? 0).getTime() + DOS_HORAS,
    );
    expect(d?.desde).toMatch(/^2026-11-\d\dT/);
    expect(d?.lat).toBeCloseTo(-33.45, 2);
  });

  it('con la calibración sin comprobar la misma baja queda sin confirmar, con sus litros', () => {
    const s = honestCycles(camion(), 4);
    s.refuel(560).drive(240, 70, 32).stop(40, { extractL: 60 }).drive(240, 70, 32);
    // Declarados 200 L en un estanque de 560: lo medido en el camión lo contradice.
    const analisis = armar(s, { capacidadDeclaradaL: 200 });
    expect(analisis.calibracion.revisar_capacidad).toBe(true);
    expect(analisis.calibracion.comprobada).toBe(false);
    expect(analisis.calibracion.litros_por_punto_marcha ?? 0).toBeGreaterThan(5);
    expect(analisis.desviaciones.map((d) => [d.estado, d.motivo])).toEqual([
      ['sin_confirmar', 'calibracion_sin_comprobar'],
    ]);
    expect(analisis.desviaciones[0]?.faltante_l ?? 0).toBeGreaterThan(45);
    expect(analisisCombustibleSchema.safeParse(analisis).success).toBe(true);
  });

  it('con la calibración comprobada el análisis lo dice', () => {
    const analisis = armar(honestCycles(camion(), 5));
    expect(analisis.calibracion.comprobada).toBe(true);
  });

  it('sin contador del motor la misma baja queda sin confirmar (D2)', () => {
    const s = honestCycles(camion({ motor: false }), 4);
    s.refuel(560).drive(240, 70, 32).stop(40, { extractL: 60 }).drive(240, 70, 32);
    const analisis = armar(s);
    expect(analisis.tiene_contador_motor).toBe(false);
    expect(analisis.desviaciones.map((d) => [d.estado, d.motivo])).toEqual([
      ['sin_confirmar', 'sin_contador_motor'],
    ]);
  });

  it('sin cargas registradas no hay balance del mes', () => {
    expect(armar(honestCycles(camion(), 3)).balance_mes).toBeNull();
  });

  it('con cargas del mes y contador: balance del mes y cada carga conciliada', () => {
    const s = camion().drive(30);
    const cargas: CargaParaAnalisis[] = [];
    for (let c = 0; c < 3; c++) {
      cargas.push({ id: `c-${c}`, cargadaEn: new Date(s.nowMs + 60_000), litros: 380 });
      s.refuel(380, { stopMin: 20 });
      for (let leg = 0; leg < 8; leg++) {
        s.drive(90, 70, 32).stop(30, { extractL: leg % 4 === 0 ? 15 : 0 });
      }
    }
    const analisis = armar(s, { cargas });
    expect(analisis.balance_mes).not.toBeNull();
    expect(analisis.balance_mes?.cargado_l).toBe(1140);
    // La telemetría parte después del día 1: el período parte con ella.
    expect(analisis.balance_mes?.desde).toBe(new Date(s.points[0]?.tMs ?? 0).toISOString());
    expect(analisis.balance_mes?.faltante_l ?? 0).toBeGreaterThan(60);
    expect(analisis.cargas.map((c) => [c.carga_id, c.calza])).toEqual([
      ['c-0', true],
      ['c-1', true],
      ['c-2', true],
    ]);
  });

  it('con telemetría desde antes, el balance parte el día 1 y no cuenta cargas del mes anterior', () => {
    const s = new SeriesBuilder({
      capacityL: 560,
      startLiters: 200,
      startMs: Date.UTC(2026, 9, 29, 12),
    });
    const cargas: CargaParaAnalisis[] = [];
    for (let c = 0; c < 6; c++) {
      cargas.push({ id: `c-${c}`, cargadaEn: new Date(s.nowMs + 60_000), litros: 380 });
      s.refuel(380, { stopMin: 20 });
      for (let leg = 0; leg < 8; leg++) {
        s.drive(90, 70, 32).stop(30);
      }
    }
    const analisis = armar(s, { cargas });
    const delMes = cargas.filter((c) => c.cargadaEn.getTime() > Date.parse('2026-11-01T03:00:00Z'));
    expect(delMes.length).toBeLessThan(cargas.length);
    expect(analisis.balance_mes?.desde).toBe('2026-11-01T03:00:00.000Z');
    expect(analisis.balance_mes?.cargado_l).toBe(380 * delMes.length);
    expect(analisis.balance_mes?.supera).toBe(false);
  });

  it('una carga del mes anterior al primer punto de telemetría no abre un balance sin datos', () => {
    const s = honestCycles(camion(), 3);
    const antesDeLaTelemetria = new Date((s.points[0]?.tMs ?? 0) - 3 * 3_600_000);
    const analisis = armar(s, {
      cargas: [{ id: 'temprana', cargadaEn: antesDeLaTelemetria, litros: 300 }],
    });
    expect(antesDeLaTelemetria.toISOString() > '2026-11-01T03:00:00.000Z').toBe(true);
    expect(analisis.balance_mes).toBeNull();
  });

  it('con cargas pero sin contador del motor no hay balance del mes', () => {
    const s = honestCycles(camion({ motor: false }), 2);
    const analisis = armar(s, {
      cargas: [{ id: 'c-1', cargadaEn: new Date(s.points[5]?.tMs ?? 0), litros: 300 }],
    });
    expect(analisis.balance_mes).toBeNull();
  });

  it('una carga de un mes anterior no entra al balance del mes', () => {
    const s = honestCycles(camion(), 3);
    const analisis = armar(s, {
      cargas: [{ id: 'vieja', cargadaEn: new Date('2026-10-20T12:00:00Z'), litros: 300 }],
      desde: new Date('2026-10-15T12:00:00Z'),
    });
    expect(analisis.balance_mes).toBeNull();
    expect(analisis.cargas.map((c) => c.carga_id)).toEqual(['vieja']);
  });

  it('guarda la última lectura del nivel como nivel actual', () => {
    const s = honestCycles(camion(), 2);
    const analisis = armar(s);
    const ultimo = [...s.points].reverse().find((p) => p.levelPct != null);
    expect(analisis.nivel_actual).toEqual({
      pct: ultimo?.levelPct,
      leido_en: new Date(ultimo?.tMs ?? 0).toISOString(),
    });
  });

  it('sin puntos no inventa nada', () => {
    const ahora = new Date('2026-11-29T12:00:00Z');
    const analisis = armarAnalisisCombustible({
      puntos: [],
      capacidadDeclaradaL: null,
      fuenteCombustibleCan: '83',
      deteccion: DETECCION,
      cargas: [],
      desde: new Date('2026-10-30T12:00:00Z'),
      hasta: ahora,
      ahora,
    });
    expect(analisis.puntos).toBe(0);
    expect(analisis.calibracion.origen).toBe('ninguna');
    expect(analisis.desviaciones).toEqual([]);
    expect(analisis.balance_detenciones.estado).toBe('descartada');
  });
});

describe('consumo por nivel en el análisis (plan 3c)', () => {
  function dias(s: SeriesBuilder, n: number): SeriesBuilder {
    for (let d = 0; d < n; d++) {
      s.drive(240, 70, 32).stop(30).drive(240, 70, 32);
      s.refuel(560, { stopMin: 20 });
    }
    return s.drive(240, 70, 32);
  }

  it('con capacidad: litros, km y L/100 km de las bajadas, y el motor de los mismos tramos', () => {
    const analisis = armar(dias(camion(), 3));
    const c = analisis.consumo_nivel;
    expect(c).not.toBeNull();
    expect(c?.cargas).toBe(3);
    expect(c?.tramos).toBeGreaterThanOrEqual(3);
    expect(c?.km ?? 0).toBeGreaterThan(1000);
    // El L/100 km por nivel calza con el del motor sobre los mismos tramos.
    const porMotor = (100 * (c?.motor_l ?? 0)) / (c?.km ?? 1);
    expect((c?.litros_por_100_km ?? 0) / porMotor).toBeGreaterThan(0.9);
    expect((c?.litros_por_100_km ?? 0) / porMotor).toBeLessThan(1.1);
    expect((c?.litros ?? 0) / (c?.motor_l ?? 1)).toBeGreaterThan(0.9);
    expect((c?.litros ?? 0) / (c?.motor_l ?? 1)).toBeLessThan(1.1);
    expect(analisisCombustibleSchema.safeParse(analisis).success).toBe(true);
  });

  it('sin contador del motor igual hay consumo por nivel, con motor_l en null', () => {
    const c = armar(dias(camion({ motor: false }), 3)).consumo_nivel;
    expect(c?.motor_l).toBeNull();
    expect(c?.litros ?? 0).toBeGreaterThan(400);
    expect(c?.litros_por_100_km ?? 0).toBeGreaterThan(40);
  });

  it('sin capacidad ni calibración no hay litros que publicar', () => {
    const s = dias(camion({ motor: false }), 3);
    expect(armar(s, { capacidadDeclaradaL: null }).consumo_nivel).toBeNull();
  });

  it('sin bajadas sostenidas no hay consumo por nivel', () => {
    expect(armar(camion().drive(60, 60, 20)).consumo_nivel).toBeNull();
  });

  it('la versión del método es la 12: los ciclos de calibración parten bajo el tope', () => {
    expect(VERSION_METODO_COMBUSTIBLE).toBe(12);
  });
});

describe('informe del período en el análisis (.specs/informe-combustible-descargable)', () => {
  const DETECCION_NIVEL: DeteccionFuente = {
    ...DETECCION,
    fuente: 'nivel',
    contador: {
      detectado: false,
      porcentaje_recientes: 0,
      ultima_lectura_en: null,
      avance_l: null,
    },
  };
  const puntos = levelOnlyTruckPoints();
  const desde = new Date('2026-11-03T03:00:00Z');
  const hasta = new Date('2026-12-03T12:00:00Z');
  const analisis = armarAnalisisCombustible({
    puntos,
    capacidadDeclaradaL: 760,
    fuenteCombustibleCan: 'sin_sensor',
    deteccion: DETECCION_NIVEL,
    cargas: [],
    desde,
    hasta,
    ahora: hasta,
  });

  it('un mes real de un camión solo con nivel: 74 de 106 detenciones y 13 movimientos', () => {
    expect(analisisCombustibleSchema.safeParse(analisis).success).toBe(true);
    expect(analisis.desviaciones).toEqual([]);
    expect(analisis.resumen).toMatchObject({
      dias_con_reporte: 24,
      dias_con_lectura: 17,
      detenciones_detectadas: 106,
      detenciones_evaluadas: 74,
      umbral_puntos: 5,
    });
    const cuenta = (lectura: string) =>
      analisis.movimientos.filter((m) => m.lectura === lectura).length;
    expect(analisis.movimientos).toHaveLength(13);
    expect(cuenta('carga')).toBe(2);
    expect(cuenta('subida_nivel')).toBe(6);
    expect(cuenta('no_se_evalua')).toBe(4);
    expect(cuenta('sin_desviacion')).toBe(1);
    expect(cuenta('desviacion')).toBe(0);
  });

  it('guarda la serie del nivel, los tramos sin dato y los lugares con nombre', () => {
    expect(analisis.serie_nivel.paso_min).toBe(30);
    expect(analisis.serie_nivel.desde).not.toBeNull();
    expect(analisis.serie_nivel.valores.length).toBeLessThanOrEqual(1500);
    expect(analisis.resumen.tramos_sin_dato[0]?.km).toBeGreaterThan(2000);
    const nombres = analisis.lugares.map((l) => l.nombre);
    expect(nombres).toContain('Base habitual');
    expect(nombres).toContain('Lugar de carga 1');
    expect(nombres).toContain('Lugar de carga 2');
    expect(analisis.resumen.tramos_sin_dato).toHaveLength(1);
    expect(nombres).toContain('Lugar A');
    expect(new Set(nombres).size).toBe(nombres.length);
    for (const m of analisis.movimientos) {
      expect(analisis.lugares[m.lugar]).toBeDefined();
    }
  });

  it('el JSON guardado pesa menos de 100 KB', () => {
    expect(JSON.stringify(analisis).length).toBeLessThan(100_000);
  });

  it('una sucursal a menos de 300 m le da su nombre al lugar', () => {
    const base = analisis.lugares.find((l) => l.tipo === 'base');
    const conSucursal = armarAnalisisCombustible({
      puntos,
      capacidadDeclaradaL: 760,
      fuenteCombustibleCan: 'sin_sensor',
      deteccion: DETECCION_NIVEL,
      cargas: [],
      lugaresConNombre: [
        { nombre: 'Patio Norte', lat: (base?.lat ?? 0) + 0.001, lng: base?.lng ?? 0 },
        { nombre: 'Lejos', lat: 0, lng: 0 },
      ],
      desde,
      hasta,
      ahora: hasta,
    });
    const nombres = conSucursal.lugares.map((l) => l.nombre);
    expect(nombres).toContain('Patio Norte');
    expect(nombres).not.toContain('Base habitual');
    expect(nombres).not.toContain('Lejos');
    expect(conSucursal.lugares.find((l) => l.nombre === 'Patio Norte')?.tipo).toBe('sucursal');
  });

  it('una baja confirmada queda como movimiento con lectura desviación y su estado', () => {
    const s = honestCycles(camion(), 4);
    s.refuel(560).drive(240, 70, 32).stop(40, { extractL: 60 }).drive(240, 70, 32);
    honestCycles(s, 1);
    const a = armar(s);
    const m = a.movimientos.find((x) => x.lectura === 'desviacion');
    expect(m).toMatchObject({ motivo: 'no_se_recupera', estado_desviacion: 'confirmada' });
    expect(m?.cambio_puntos).toBeLessThan(0);
    expect(a.movimientos.filter((x) => x.lectura === 'carga').length).toBeGreaterThan(3);
  });

  it('sin puntos: resumen en cero, sin movimientos, serie ni lugares', () => {
    const vacio = armarAnalisisCombustible({
      puntos: [],
      capacidadDeclaradaL: null,
      fuenteCombustibleCan: null,
      deteccion: DETECCION,
      cargas: [],
      desde,
      hasta,
      ahora: hasta,
    });
    expect(vacio.resumen).toMatchObject({ km: 0, detenciones_detectadas: 0, tramos_sin_dato: [] });
    expect(vacio.movimientos).toEqual([]);
    expect(vacio.lugares).toEqual([]);
    expect(vacio.serie_nivel).toEqual({ desde: null, paso_min: 30, valores: [] });
  });
});

describe('nombrarLugares', () => {
  const lugar = (kind: 'base' | 'refuel' | 'other', movements: number, lat: number) => ({
    lat,
    lng: 10,
    kind,
    movements,
  });

  it('numera los lugares de carga si hay más de uno y ordena las letras por repetición', () => {
    const nombres = nombrarLugares(
      [lugar('other', 1, 1), lugar('refuel', 1, 2), lugar('other', 4, 3), lugar('refuel', 2, 4)],
      [],
    ).map((l) => l.nombre);
    expect(nombres).toEqual(['Lugar B', 'Lugar de carga 1', 'Lugar A', 'Lugar de carga 2']);
  });

  it('después de la Z sigue con A2', () => {
    const muchos = Array.from({ length: 27 }, (_, i) => lugar('other', 1, i));
    const nombres = nombrarLugares(muchos, []).map((l) => l.nombre);
    expect(nombres[25]).toBe('Lugar Z');
    expect(nombres[26]).toBe('Lugar A2');
  });
});

describe('calibración por cargas registradas (plan 3d)', () => {
  /** Sin contador: maneja, carga `litros` sin llenar el estanque y sigue. */
  function conCargas(litros: readonly number[]) {
    const s = new SeriesBuilder({ capacityL: 560, startLiters: 400, withEngineCounter: false });
    const cargas: CargaParaAnalisis[] = [];
    s.drive(300, 70, 32);
    litros.forEach((l, i) => {
      cargas.push({ id: `c-${i}`, cargadaEn: new Date(s.nowMs + 120_000), litros: l });
      s.refuel(l, { stopMin: 15 }).drive(420, 70, 32);
    });
    return { s, cargas };
  }

  it('sin contador y con tres cargas, los litros por punto salen de las cargas', () => {
    const { s, cargas } = conCargas([200, 220, 180, 210]);
    // Declarados 760 L, como JLKT54: las cargas dicen que son ~560.
    const analisis = armar(s, { cargas, capacidadDeclaradaL: 760, fuenteCombustibleCan: '89' });
    expect(analisis.calibracion.origen).toBe('cargas');
    expect(analisis.calibracion.ciclos).toBeGreaterThanOrEqual(3);
    expect(analisis.calibracion.litros_por_punto ?? 0).toBeGreaterThan(5.1);
    expect(analisis.calibracion.litros_por_punto ?? 0).toBeLessThan(6.1);
    expect(analisis.calibracion.revisar_capacidad).toBe(true);
    expect(analisisCombustibleSchema.safeParse(analisis).success).toBe(true);
    // El consumo por nivel usa esos litros por punto, no los 7,6 declarados.
    const conDeclarada = armar(s, { capacidadDeclaradaL: 760, fuenteCombustibleCan: '89' });
    expect(conDeclarada.calibracion.origen).toBe('declarada');
    expect(
      (analisis.consumo_nivel?.litros ?? 0) / (conDeclarada.consumo_nivel?.litros ?? 1),
    ).toBeLessThan(0.85);
  });

  it('con dos cargas sigue con la capacidad declarada', () => {
    const { s, cargas } = conCargas([200, 220]);
    const analisis = armar(s, { cargas, capacidadDeclaradaL: 760, fuenteCombustibleCan: '89' });
    expect(analisis.calibracion.origen).toBe('declarada');
    expect(analisis.calibracion.litros_por_punto).toBe(7.6);
  });
});

describe('inicioMesSantiago', () => {
  it('el 1 a las 00:00 de Santiago (UTC−3 en verano)', () => {
    expect(inicioMesSantiago(new Date('2026-11-29T02:00:00Z')).toISOString()).toBe(
      '2026-11-01T03:00:00.000Z',
    );
  });
  it('a las 23:00 del último día del mes en Santiago sigue siendo ese mes', () => {
    expect(inicioMesSantiago(new Date('2026-12-01T02:00:00Z')).toISOString()).toBe(
      '2026-11-01T03:00:00.000Z',
    );
  });
  it('en invierno (UTC−4)', () => {
    expect(inicioMesSantiago(new Date('2026-07-15T12:00:00Z')).toISOString()).toBe(
      '2026-07-01T04:00:00.000Z',
    );
  });
});

describe('filaASerie', () => {
  const base = {
    t: new Date('2026-11-20T10:00:00Z'),
    lat: '-33.4500000',
    lng: '-70.6000000',
    v: 0,
  };
  it('lee el nivel del 89 y el contador del 83 en litros (×0,1)', () => {
    expect(filaASerie({ ...base, n89: '45', c83: '144025' })).toEqual({
      tMs: Date.parse('2026-11-20T10:00:00Z'),
      lat: -33.45,
      lng: -70.6,
      speedKmh: 0,
      levelPct: 45,
      engineFuelL: 14402.5,
    });
  });
  it('un nivel fuera de 0–100 o un contador en cero no cuentan', () => {
    const p = filaASerie({ ...base, n89: '250', c83: '0' });
    expect(p.levelPct).toBeNull();
    expect(p.engineFuelL).toBeNull();
  });
  it('sin posición ni IO quedan en null', () => {
    expect(filaASerie({ t: base.t, lat: null, lng: null, v: null, n89: null, c83: null })).toEqual({
      tMs: base.t.getTime(),
      lat: null,
      lng: null,
      speedKmh: null,
      levelPct: null,
      engineFuelL: null,
    });
  });
});

/** El censo de un camión que manda contador y nivel en todas sus lecturas recientes. */
const CENSO_CONTADOR_Y_NIVEL = {
  recentReadings: 500,
  recentWhileMoving: true,
  recentCounterReadings: 500,
  recentLevelReadings: 500,
  counterLastMs: Date.parse('2026-11-29T11:59:00Z'),
  counterAdvanceL: 3000,
  levelLastMs: Date.parse('2026-11-29T11:59:00Z'),
  levelDistinct: 90,
};

describe('analizarCombustibleFlota', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const vehiculos = [
    { id: 'v-1', empresaId: 'e-1', capacidadEstanqueL: 560, fuenteCombustibleCan: '83' },
    { id: 'v-2', empresaId: 'e-1', capacidadEstanqueL: null, fuenteCombustibleCan: '83' },
    { id: 'v-3', empresaId: 'e-2', capacidadEstanqueL: 760, fuenteCombustibleCan: '89' },
  ];

  it('analiza camión por camión y un camión que falla no corta a los demás', async () => {
    const serie = honestCycles(camion(), 3).points;
    const guardar = vi.fn().mockResolvedValue(undefined);
    const resultado = await analizarCombustibleFlota({
      ahora: new Date('2026-11-29T12:00:00Z'),
      logger,
      deps: {
        listarVehiculos: async () => vehiculos,
        leerCenso: async () => CENSO_CONTADOR_Y_NIVEL,
        leerSerie: async (id) => {
          if (id === 'v-2') {
            throw new Error('timeout de la base');
          }
          return serie;
        },
        leerCargas: async () => [],
        guardar,
      },
    });
    expect(resultado).toEqual({
      analizados: 2,
      fallidos: 1,
      confirmadas: 0,
      desviacionesGuardadas: 0,
      desviacionesMarcadas: {
        retirada_por_metodo: 0,
        cerrada_por_antiguedad: 0,
        confirmada_sin_deteccion: 0,
      },
      detectadas: { contador_y_nivel: 3, contador: 0, nivel: 0, ninguna: 0 },
    });
    expect(guardar.mock.calls.map((c) => c[0].vehiculoId)).toEqual(['v-1', 'v-3']);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('lee las sucursales una vez por empresa y nombra con ellas los lugares', async () => {
    const serie = honestCycles(camion(), 3).points;
    const parada = serie.find((p) => p.speedKmh === 0);
    const leerLugaresConNombre = vi
      .fn()
      .mockResolvedValue([{ nombre: 'Bodega Sur', lat: parada?.lat ?? 0, lng: parada?.lng ?? 0 }]);
    const guardar = vi.fn().mockResolvedValue(undefined);
    await analizarCombustibleFlota({
      ahora: new Date('2026-11-29T12:00:00Z'),
      logger,
      deps: {
        listarVehiculos: async () => vehiculos,
        leerCenso: async () => CENSO_CONTADOR_Y_NIVEL,
        leerSerie: async () => serie,
        leerCargas: async () => [],
        leerLugaresConNombre,
        guardar,
      },
    });
    expect(leerLugaresConNombre.mock.calls.map((c) => c[0])).toEqual(['e-1', 'e-2']);
    const lugares = guardar.mock.calls[0]?.[0].analisis.lugares as { nombre: string }[];
    expect(lugares.map((l) => l.nombre)).toContain('Bodega Sur');
  });

  it('pasa la ventana de 30 días y la capacidad de cada camión', async () => {
    const leerSerie = vi.fn().mockResolvedValue([]);
    const guardar = vi.fn().mockResolvedValue(undefined);
    await analizarCombustibleFlota({
      ahora: new Date('2026-11-29T12:00:00Z'),
      logger,
      deps: {
        listarVehiculos: async () => [vehiculos[2] as (typeof vehiculos)[number]],
        leerCenso: async () => CENSO_CONTADOR_Y_NIVEL,
        leerSerie,
        leerCargas: async () => [],
        guardar,
      },
    });
    // La serie se lee con un día de margen antes de la ventana.
    expect(leerSerie).toHaveBeenCalledWith(
      'v-3',
      new Date('2026-10-29T12:00:00Z'),
      new Date('2026-11-29T12:00:00Z'),
    );
    expect(guardar.mock.calls[0]?.[0].analisis.desde).toBe('2026-10-30T12:00:00.000Z');
    expect(guardar.mock.calls[0]?.[0].analisis.calibracion.capacidad_declarada_l).toBe(760);
    expect(guardar.mock.calls[0]?.[0].empresaId).toBe('e-2');
    expect(guardar.mock.calls[0]?.[0].analisis.fuente_combustible_can).toBe('89');
  });
});

describe('margen de contexto antes de la ventana (.specs/desviaciones-borde-ventana)', () => {
  const MIN = 60_000;
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

  it('el margen es de 24 horas', () => {
    expect(MARGEN_CONTEXTO_COMBUSTIBLE_HORAS).toBe(24);
  });

  it('el censo se lee de la ventana; la serie y las cargas, desde un día antes', async () => {
    const leerCenso = vi.fn().mockResolvedValue(CENSO_CONTADOR_Y_NIVEL);
    const leerSerie = vi.fn().mockResolvedValue([]);
    const leerCargas = vi.fn().mockResolvedValue([]);
    await analizarCombustibleFlota({
      ahora: new Date('2026-11-29T12:00:00Z'),
      logger,
      deps: {
        listarVehiculos: async () => [
          { id: 'v-1', empresaId: 'e-1', capacidadEstanqueL: 560, fuenteCombustibleCan: '83' },
        ],
        leerCenso,
        leerSerie,
        leerCargas,
        guardar: vi.fn().mockResolvedValue(undefined),
      },
    });
    const hasta = new Date('2026-11-29T12:00:00Z');
    expect(leerCenso).toHaveBeenCalledWith('v-1', new Date('2026-10-30T12:00:00Z'), hasta);
    expect(leerSerie).toHaveBeenCalledWith('v-1', new Date('2026-10-29T12:00:00Z'), hasta);
    expect(leerCargas).toHaveBeenCalledWith('v-1', new Date('2026-10-29T12:00:00Z'), hasta);
  });

  it('una detención que empieza antes de la ventana no es una desviación de esta ventana', () => {
    const s = honestCycles(camion(), 4);
    s.refuel(560).drive(240, 70, 32);
    const inicio = s.nowMs + MIN;
    s.stop(40, { extractL: 60 }).drive(240, 70, 32);
    honestCycles(s, 1);
    expect(armar(s).desviaciones.map((d) => d.desde)).toEqual([new Date(inicio).toISOString()]);
    const conMargen = armar(s, { desde: new Date(inicio + 10 * MIN) });
    expect(conMargen.desviaciones).toEqual([]);
    expect(conMargen.movimientos.some((m) => m.desde === new Date(inicio).toISOString())).toBe(
      false,
    );
  });

  it('los puntos, el resumen y la serie del nivel cuentan la ventana, no el margen', () => {
    const s = honestCycles(camion(), 2).drive(30, 70, 32);
    const desde = new Date(s.nowMs + MIN);
    honestCycles(s, 2);
    const dentro = s.points.filter((p) => p.tMs >= desde.getTime());
    const conMargen = armar(s, { desde });
    const solo = armar(s, { puntos: dentro, desde });
    expect(conMargen.puntos).toBe(dentro.length);
    expect(conMargen.desde).toBe(desde.toISOString());
    expect(conMargen.resumen.km).toBe(solo.resumen.km);
    expect(conMargen.resumen.detenciones_detectadas).toBe(solo.resumen.detenciones_detectadas);
    expect(conMargen.serie_nivel).toEqual(solo.serie_nivel);
    // Los litros dependen de la calibración, que sí usa el margen: se comparan los tramos.
    expect(conMargen.consumo_nivel?.tramos).toBe(solo.consumo_nivel?.tramos);
    expect(conMargen.consumo_nivel?.km).toBe(solo.consumo_nivel?.km);
  });

  it('una carga registrada en el margen calibra, pero no se lista entre las cargas de la ventana', () => {
    const s = honestCycles(camion(), 2);
    const cargadaEn = new Date(s.nowMs - 60 * MIN);
    const desde = new Date(s.nowMs + MIN);
    honestCycles(s, 2);
    const cargas: CargaParaAnalisis[] = [{ id: 'c-margen', cargadaEn, litros: 300 }];
    expect(armar(s, { cargas }).cargas.map((c) => c.carga_id)).toEqual(['c-margen']);
    expect(armar(s, { cargas, desde }).cargas).toEqual([]);
  });
});

describe('analizarCombustibleFlota con la fuente detectada', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const SIN_NADA = {
    recentReadings: 500,
    recentWhileMoving: true,
    recentCounterReadings: 0,
    recentLevelReadings: 0,
    counterLastMs: null,
    counterAdvanceL: null,
    levelLastMs: null,
    levelDistinct: 0,
  };
  const SOLO_NIVEL = {
    ...SIN_NADA,
    recentLevelReadings: 500,
    levelLastMs: Date.parse('2026-11-29T11:59:00Z'),
    levelDistinct: 90,
  };

  it('un camión en sin_sensor que no manda combustible se guarda sin leer la serie', async () => {
    const leerSerie = vi.fn().mockResolvedValue([]);
    const guardar = vi.fn().mockResolvedValue(undefined);
    const resultado = await analizarCombustibleFlota({
      ahora: new Date('2026-11-29T12:00:00Z'),
      logger,
      deps: {
        listarVehiculos: async () => [
          {
            id: 'v-9',
            empresaId: 'e-1',
            capacidadEstanqueL: null,
            fuenteCombustibleCan: 'sin_sensor',
          },
        ],
        leerCenso: async () => SIN_NADA,
        leerSerie,
        leerCargas: async () => [],
        guardar,
      },
    });
    expect(leerSerie).not.toHaveBeenCalled();
    const analisis = guardar.mock.calls[0]?.[0].analisis as AnalisisCombustible;
    expect(analisis.puntos).toBe(0);
    expect(analisis.fuente_combustible_can).toBe('sin_sensor');
    expect(analisis.fuente_detectada.fuente).toBe('ninguna');
    expect(analisisCombustibleSchema.parse(analisis)).toEqual(analisis);
    expect(resultado.detectadas).toEqual({
      contador_y_nivel: 0,
      contador: 0,
      nivel: 0,
      ninguna: 1,
    });
  });

  it('un camión en sin_sensor que manda el nivel se analiza completo', async () => {
    const serie = honestCycles(camion({ motor: false }), 3).points;
    const leerSerie = vi.fn().mockResolvedValue(serie);
    const guardar = vi.fn().mockResolvedValue(undefined);
    const resultado = await analizarCombustibleFlota({
      ahora: new Date('2026-11-29T12:00:00Z'),
      logger,
      deps: {
        listarVehiculos: async () => [
          {
            id: 'v-8',
            empresaId: 'e-1',
            capacidadEstanqueL: 560,
            fuenteCombustibleCan: 'sin_sensor',
          },
        ],
        leerCenso: async () => SOLO_NIVEL,
        leerSerie,
        leerCargas: async () => [],
        guardar,
      },
    });
    expect(leerSerie).toHaveBeenCalledTimes(1);
    const analisis = guardar.mock.calls[0]?.[0].analisis as AnalisisCombustible;
    expect(analisis.puntos).toBe(serie.length);
    expect(analisis.fuente_detectada.fuente).toBe('nivel');
    expect(resultado.detectadas.nivel).toBe(1);
  });

  it('un camión configurado se sigue analizando aunque no mande combustible (entrega 1)', async () => {
    const leerSerie = vi.fn().mockResolvedValue([]);
    await analizarCombustibleFlota({
      ahora: new Date('2026-11-29T12:00:00Z'),
      logger,
      deps: {
        listarVehiculos: async () => [
          { id: 'v-7', empresaId: 'e-1', capacidadEstanqueL: 700, fuenteCombustibleCan: '89' },
        ],
        leerCenso: async () => SIN_NADA,
        leerSerie,
        leerCargas: async () => [],
        guardar: vi.fn().mockResolvedValue(undefined),
      },
    });
    expect(leerSerie).toHaveBeenCalledTimes(1);
  });

  it('un censo que falla cuenta como camión fallido y no corta a los demás', async () => {
    const guardar = vi.fn().mockResolvedValue(undefined);
    const resultado = await analizarCombustibleFlota({
      ahora: new Date('2026-11-29T12:00:00Z'),
      logger,
      deps: {
        listarVehiculos: async () => [
          {
            id: 'v-1',
            empresaId: 'e-1',
            capacidadEstanqueL: null,
            fuenteCombustibleCan: 'sin_sensor',
          },
          {
            id: 'v-2',
            empresaId: 'e-1',
            capacidadEstanqueL: null,
            fuenteCombustibleCan: 'sin_sensor',
          },
        ],
        leerCenso: async (id) => {
          if (id === 'v-1') {
            throw new Error('timeout de la base');
          }
          return SIN_NADA;
        },
        leerSerie: async () => [],
        leerCargas: async () => [],
        guardar,
      },
    });
    expect(resultado.fallidos).toBe(1);
    expect(resultado.analizados).toBe(1);
    expect(guardar.mock.calls.map((c) => c[0].vehiculoId)).toEqual(['v-2']);
  });
});

describe('filaACenso', () => {
  it('lee los conteos como texto, los instantes como fecha y el 83 en décimas de litro', () => {
    expect(
      filaACenso({
        recientes: '500',
        en_movimiento: true,
        recientes83: '436',
        recientes89: '436',
        ultima83: new Date('2026-12-01T17:00:00Z'),
        avance83: '44810',
        ultima89: '2026-12-01T17:00:00.000Z',
        distintos89: '78',
      }),
    ).toEqual({
      recentReadings: 500,
      recentWhileMoving: true,
      recentCounterReadings: 436,
      recentLevelReadings: 436,
      counterLastMs: Date.parse('2026-12-01T17:00:00Z'),
      counterAdvanceL: 4481,
      levelLastMs: Date.parse('2026-12-01T17:00:00Z'),
      levelDistinct: 78,
    });
  });

  it('sin lecturas: nulos y ceros', () => {
    expect(
      filaACenso({
        recientes: '0',
        en_movimiento: false,
        recientes83: '0',
        recientes89: '0',
        ultima83: null,
        avance83: null,
        ultima89: null,
        distintos89: '0',
      }),
    ).toEqual({
      recentReadings: 0,
      recentWhileMoving: false,
      recentCounterReadings: 0,
      recentLevelReadings: 0,
      counterLastMs: null,
      counterAdvanceL: null,
      levelLastMs: null,
      levelDistinct: 0,
    });
  });

  it('una fila con otra forma no pasa', () => {
    expect(() => filaACenso({ recientes: { raro: true } })).toThrow();
  });
});

describe('deteccionDesdeCenso', () => {
  it('guarda la fuente con los datos que la justifican', () => {
    expect(
      deteccionDesdeCenso({
        recentReadings: 500,
        recentWhileMoving: true,
        recentCounterReadings: 436,
        recentLevelReadings: 437,
        counterLastMs: Date.parse('2026-12-01T17:00:00Z'),
        counterAdvanceL: 4481.04,
        levelLastMs: Date.parse('2026-12-01T17:00:00Z'),
        levelDistinct: 78,
      }),
    ).toEqual({
      fuente: 'contador_y_nivel',
      lecturas_recientes: 500,
      en_movimiento: true,
      dejo_de_enviar_en: null,
      contador: {
        detectado: true,
        porcentaje_recientes: 87.2,
        ultima_lectura_en: '2026-12-01T17:00:00.000Z',
        avance_l: 4481,
      },
      nivel: {
        detectado: true,
        porcentaje_recientes: 87.4,
        ultima_lectura_en: '2026-12-01T17:00:00.000Z',
        valores_distintos: 78,
      },
    });
  });

  it('un camión que dejó de mandar el CAN guarda cuándo lo dejó de mandar (KZXB64)', () => {
    const d = deteccionDesdeCenso({
      recentReadings: 500,
      recentWhileMoving: true,
      recentCounterReadings: 0,
      recentLevelReadings: 0,
      counterLastMs: Date.parse('2026-12-01T17:46:54Z'),
      counterAdvanceL: 3791,
      levelLastMs: Date.parse('2026-12-01T17:46:54Z'),
      levelDistinct: 97,
    });
    expect(d.fuente).toBe('ninguna');
    expect(d.dejo_de_enviar_en).toBe('2026-12-01T17:46:54.000Z');
  });
});

describe('desviacionesConfirmadasDe', () => {
  function base(): AnalisisCombustible {
    const ahora = new Date('2026-11-29T12:00:00Z');
    return armarAnalisisCombustible({
      puntos: [],
      capacidadDeclaradaL: 560,
      fuenteCombustibleCan: '83',
      deteccion: DETECCION,
      cargas: [],
      desde: new Date('2026-10-30T12:00:00Z'),
      hasta: ahora,
      ahora,
    });
  }
  const detencion = (estado: 'confirmada' | 'sin_confirmar' | 'descartada') => ({
    desde: '2026-11-20T10:00:00.000Z',
    hasta: '2026-11-20T10:40:00.000Z',
    lat: -33.45,
    lng: -70.6,
    baja_puntos: 11,
    nivel_antes_pct: 70,
    nivel_despues_pct: 40,
    nivel_antes_en: null,
    nivel_despues_en: null,
    motor_l: 160,
    faltante_l: 58,
    tolerancia_l: 11.2,
    estado,
    motivo: estado === 'confirmada' ? ('faltan_litros' as const) : ('sin_contador_motor' as const),
  });

  it('solo las confirmadas: una baja en detención es golpe con su lugar', () => {
    const analisis = {
      ...base(),
      desviaciones: [detencion('confirmada'), detencion('sin_confirmar'), detencion('descartada')],
    };
    expect(desviacionesConfirmadasDe(new Map([['v-1', analisis]]))).toEqual([
      {
        vehiculoId: 'v-1',
        tipo: 'golpe',
        desde: '2026-11-20T10:00:00.000Z',
        hasta: '2026-11-20T10:40:00.000Z',
        litros: 58,
        toleranciaL: 11.2,
        lat: -33.45,
        lon: -70.6,
      },
    ]);
  });

  it('el balance del mes que supera es hormiga, sin lugar', () => {
    const analisis = {
      ...base(),
      balance_mes: {
        desde: '2026-11-01T03:00:00.000Z',
        hasta: '2026-11-29T12:00:00.000Z',
        cargado_l: 1200,
        motor_l: 1000,
        cambio_estanque_l: 20,
        faltante_l: 180,
        tolerancia_l: 52.4,
        supera: true,
      },
    };
    expect(desviacionesConfirmadasDe(new Map([['v-1', analisis]]))).toEqual([
      {
        vehiculoId: 'v-1',
        tipo: 'hormiga',
        desde: '2026-11-01T03:00:00.000Z',
        hasta: '2026-11-29T12:00:00.000Z',
        litros: 180,
        toleranciaL: 52.4,
        lat: null,
        lon: null,
      },
    ]);
  });

  it('el balance en detenciones solo cuenta si quedó confirmado', () => {
    const confirmado: AnalisisCombustible = {
      ...base(),
      balance_detenciones: {
        detenciones: 120,
        neto_puntos: 40,
        neto_l: 224,
        piso_l: 140,
        supera: true,
        estado: 'confirmada',
      },
    };
    const sinContador: AnalisisCombustible = {
      ...confirmado,
      balance_detenciones: { ...confirmado.balance_detenciones, estado: 'sin_confirmar' },
    };
    const lista = desviacionesConfirmadasDe(
      new Map([
        ['v-1', confirmado],
        ['v-2', sinContador],
      ]),
    );
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({
      vehiculoId: 'v-1',
      tipo: 'hormiga',
      litros: 224,
      toleranciaL: 140,
    });
  });

  it('un balance del mes que no supera no se muestra', () => {
    const analisis = {
      ...base(),
      balance_mes: {
        desde: '2026-11-01T03:00:00.000Z',
        hasta: '2026-11-29T12:00:00.000Z',
        cargado_l: 1000,
        motor_l: 990,
        cambio_estanque_l: 5,
        faltante_l: 5,
        tolerancia_l: 52,
        supera: false,
      },
    };
    expect(desviacionesConfirmadasDe(new Map([['v-1', analisis]]))).toEqual([]);
  });
});

describe('balancesMesDe', () => {
  function base(extra: Partial<AnalisisCombustible> = {}): AnalisisCombustible {
    const ahora = new Date('2026-11-29T12:00:00Z');
    return {
      ...armarAnalisisCombustible({
        puntos: [],
        capacidadDeclaradaL: 560,
        fuenteCombustibleCan: '83',
        deteccion: DETECCION,
        cargas: [],
        desde: new Date('2026-10-30T12:00:00Z'),
        hasta: ahora,
        ahora,
      }),
      ...extra,
    };
  }
  const mes = {
    desde: '2026-11-01T03:00:00.000Z',
    hasta: '2026-11-29T12:00:00.000Z',
    cargado_l: 1200,
    motor_l: 1010,
    cambio_estanque_l: 20,
    faltante_l: 170,
    tolerancia_l: 52.7,
    supera: true,
  };

  it('con balance del mes lo entrega; ese camión no pide registrar cargas', () => {
    const r = balancesMesDe(
      new Map([['v-1', base({ balance_mes: mes, tiene_contador_motor: true })]]),
    );
    expect(r.balances).toEqual([
      {
        vehiculoId: 'v-1',
        desde: mes.desde,
        hasta: mes.hasta,
        cargadoL: 1200,
        motorL: 1010,
        cambioEstanqueL: 20,
        faltanteL: 170,
        toleranciaL: 52.7,
        supera: true,
      },
    ]);
    expect(r.sinCargas).toEqual([]);
  });

  it('con contador y calibración pero sin balance, pide registrar cargas', () => {
    const r = balancesMesDe(new Map([['v-1', base({ tiene_contador_motor: true })]]));
    expect(r.balances).toEqual([]);
    expect(r.sinCargas).toEqual(['v-1']);
  });

  it('sin contador del motor o sin calibración no pide nada: no podría cuadrar', () => {
    const sinContador = base({ tiene_contador_motor: false });
    const sinCalibrar = base({ tiene_contador_motor: true });
    sinCalibrar.calibracion = {
      ...sinCalibrar.calibracion,
      litros_por_punto: null,
      origen: 'ninguna',
    };
    const r = balancesMesDe(
      new Map([
        ['v-1', sinContador],
        ['v-2', sinCalibrar],
      ]),
    );
    expect(r).toEqual({ balances: [], sinCargas: [] });
  });
});

describe('consumosNivelDe (plan 3c, D1 de fuente-combustible-por-datos)', () => {
  const SOLO_NIVEL: DeteccionFuente = {
    ...DETECCION,
    fuente: 'nivel',
    contador: {
      detectado: false,
      porcentaje_recientes: 0,
      ultima_lectura_en: null,
      avance_l: null,
    },
  };
  function con(
    fuente: string,
    consumo: AnalisisCombustible['consumo_nivel'],
    opts: {
      deteccion?: DeteccionFuente;
      origen?: AnalisisCombustible['calibracion']['origen'];
    } = {},
  ): AnalisisCombustible {
    const ahora = new Date('2026-11-29T12:00:00Z');
    const base = armarAnalisisCombustible({
      puntos: [],
      capacidadDeclaradaL: 560,
      fuenteCombustibleCan: fuente,
      deteccion: opts.deteccion ?? SOLO_NIVEL,
      cargas: [],
      desde: new Date('2026-10-30T12:00:00Z'),
      hasta: ahora,
      ahora,
    });
    return {
      ...base,
      calibracion: { ...base.calibracion, origen: opts.origen ?? 'cargas' },
      consumo_nivel: consumo,
    };
  }
  const consumo = {
    tramos: 9,
    cargas: 8,
    km: 3000,
    litros: 1290,
    litros_por_100_km: 43,
    motor_l: null,
  };

  it('solo los camiones que mandan solo el nivel, calibrados con cargas y con consumo calculado', () => {
    const r = consumosNivelDe(
      new Map([
        ['nivel-calibrado', con('89', consumo)],
        // La etiqueta ya no decide: lo que manda el equipo sí.
        ['etiqueta-sin-sensor', con('sin_sensor', consumo)],
        ['nivel-declarada', con('89', consumo, { origen: 'declarada' })],
        ['contador', con('83', consumo, { deteccion: DETECCION, origen: 'camion' })],
        ['sin-consumo', con('89', null)],
      ]),
    );
    expect(r).toEqual([
      { vehiculoId: 'nivel-calibrado', km: 3000, litros: 1290, litrosPor100Km: 43 },
      { vehiculoId: 'etiqueta-sin-sensor', km: 3000, litros: 1290, litrosPor100Km: 43 },
    ]);
  });

  it('nivelesSinCalibrarDe: solo nivel sin calibrar, con el nivel actual y las cargas que lleva', () => {
    const sinCalibrar = {
      ...con('89', consumo, { origen: 'declarada' }),
      nivel_actual: { pct: 62, leido_en: '2026-11-29T11:40:00.000Z' },
      cargas: [
        {
          carga_id: 'c-1',
          cargada_en: '2026-11-20T10:00:00.000Z',
          litros: 200,
          calza: true,
          entregado_l: 198,
          incompleta: false,
        },
      ],
    };
    const r = nivelesSinCalibrarDe(
      new Map([
        ['sin-calibrar', sinCalibrar],
        ['sin-nivel-leido', { ...con('89', null, { origen: 'ninguna' }), nivel_actual: null }],
        ['calibrado', con('89', consumo)],
        ['contador', con('83', consumo, { deteccion: DETECCION, origen: 'declarada' })],
      ]),
    );
    expect(r).toEqual([
      {
        vehiculoId: 'sin-calibrar',
        nivelPct: 62,
        leidoEn: '2026-11-29T11:40:00.000Z',
        cargasRegistradas: 1,
      },
      { vehiculoId: 'sin-nivel-leido', nivelPct: null, leidoEn: null, cargasRegistradas: 0 },
    ]);
  });

  it('el análisis guarda la fuente con que se calculó', () => {
    expect(con('89', null).fuente_combustible_can).toBe('89');
  });
});

describe('análisis de prueba del informe de combustible', () => {
  it('es el que el servicio arma hoy con la serie de solo nivel', async () => {
    const { levelOnlyTruckPoints } = await import('@booster-ai/fuel-deviation/fixture-level-only');
    const { default: guardado } = await import(
      '@booster-ai/fuel-report/fixture-analisis-solo-nivel'
    );
    const hasta = new Date('2026-12-03T12:00:00Z');
    const analisis = armarAnalisisCombustible({
      puntos: levelOnlyTruckPoints(),
      capacidadDeclaradaL: 760,
      fuenteCombustibleCan: 'sin_sensor',
      deteccion: {
        fuente: 'nivel',
        lecturas_recientes: 500,
        en_movimiento: true,
        dejo_de_enviar_en: null,
        contador: {
          detectado: false,
          porcentaje_recientes: 0,
          ultima_lectura_en: null,
          avance_l: null,
        },
        nivel: {
          detectado: true,
          porcentaje_recientes: 100,
          ultima_lectura_en: '2026-12-01T19:05:00.000Z',
          valores_distintos: 95,
        },
      },
      cargas: [],
      desde: new Date('2026-11-03T03:00:00Z'),
      hasta,
      ahora: hasta,
    });
    // Si el método cambia, se regenera el archivo del paquete del informe.
    expect(JSON.parse(JSON.stringify(analisis))).toEqual(guardado);
  });
});
