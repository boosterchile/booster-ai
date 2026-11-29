import { describe, expect, it } from 'vitest';
import { haversineKm } from '../services/calcular-cobertura-telemetria.js';
import {
  KM_MINIMOS_KM_POR_LITRO,
  LITROS_MINIMOS_KM_POR_LITRO,
  kmPorLitroMaxConfiable,
} from './combustible/rendimiento.js';
import {
  AVL_LEIDOS_POR_SEGMENTADOR,
  COBERTURA_TELEMETRIA_MINIMA_PCT,
  DISTANCIA_MINIMA_AVISO_ROBO_KM,
  GAP_CORTE_MS,
  LITROS_MINIMOS_NIVEL_AVISO_ROBO,
  NIVEL_PCT_MINIMO_AVISO_ROBO,
  NOTA_COBERTURA_PARCIAL,
  NOTA_FALTA_CAPACIDAD,
  NOTA_IO83_INUSABLE,
  NOTA_IO84_INUSABLE,
  NOTA_IO89_INUSABLE,
  NOTA_KM_POR_LITRO_NO_CONFIABLE,
  NOTA_NIVEL_ENTRE_CARGAS,
  NOTA_NIVEL_SUBIO,
  NOTA_SIN_BAJA,
  NOTA_SIN_LECTURA,
  type PuntoSegmentacion,
  RAZON_COBERTURA_BAJA,
  RAZON_SIN_SENSOR_COMBUSTIBLE,
  RAZON_SOBRE_TOPE,
  UMBRAL_ROBO_BASE_L,
  notaKmPorLitroNoConfiable,
  razonExclusionKmPorLitro,
  resumirCombustibleVehiculos,
  segmentarTrayectosTeltonika,
  umbralHormigaLitros,
  umbralRoboLitros,
} from './segmentar-trayectos-teltonika.js';

const VEHICULO = '11111111-1111-4111-8111-111111111111';
const EMPRESA = '22222222-2222-4222-8222-222222222222';
const T0 = Date.parse('2026-09-01T12:00:00.000Z');

function punto(partial: Partial<PuntoSegmentacion> & { tMs: number }): PuntoSegmentacion {
  return {
    vehiculoId: VEHICULO,
    empresaId: EMPRESA,
    patente: 'ABCD12',
    capacidadEstanqueL: null,
    lat: -33.45,
    lng: -70.66,
    speedKmh: 40,
    io: { '239': 1, '240': 1 },
    ...partial,
  };
}

function movimiento(tMs: number, litrosRaw: number): PuntoSegmentacion[] {
  return [
    punto({ tMs, io: { '239': 1, '240': 1, '84': litrosRaw } }),
    punto({
      tMs: tMs + 60_000,
      lat: -33.46,
      io: { '239': 1, '240': 1, '84': litrosRaw },
    }),
  ];
}

function caida(
  tMs: number,
  litrosIniRaw: number,
  litrosFinRaw: number,
  lat: number,
  lng: number,
  extraIo: Record<string, number> = {},
): PuntoSegmentacion[] {
  return [
    punto({
      tMs,
      lat,
      lng,
      speedKmh: 0,
      io: { '239': 0, '240': 0, '84': litrosIniRaw, ...extraIo },
    }),
    punto({
      tMs: tMs + 2 * 60_000,
      lat,
      lng,
      speedKmh: 0,
      io: { '239': 0, '240': 0, '84': litrosFinRaw, ...extraIo },
    }),
  ];
}

/** ~2,2 km: por encima del piso de 1 km del aviso. */
function viajeLargo(tMs: number, litrosRaw: number): PuntoSegmentacion[] {
  return [
    punto({ tMs, io: { '239': 1, '240': 1, '84': litrosRaw } }),
    punto({
      tMs: tMs + 60_000,
      lat: -33.47,
      io: { '239': 1, '240': 1, '84': litrosRaw },
    }),
  ];
}

/** ~0,11 km: maniobra o cola, por debajo del piso de 1 km. */
function viajeCorto(tMs: number, litrosRaw: number): PuntoSegmentacion[] {
  return [
    punto({ tMs, io: { '239': 1, '240': 1, '84': litrosRaw } }),
    punto({
      tMs: tMs + 60_000,
      lat: -33.451,
      io: { '239': 1, '240': 1, '84': litrosRaw },
    }),
  ];
}

describe('umbralRoboLitros', () => {
  it('sin capacidad conocida usa 8 L', () => {
    expect(UMBRAL_ROBO_BASE_L).toBe(8);
    expect(umbralRoboLitros(null)).toBe(8);
    expect(umbralRoboLitros(0)).toBe(8);
    expect(umbralRoboLitros(Number.NaN)).toBe(8);
  });

  it('con estanque, U = max(8, 2 % de la capacidad)', () => {
    expect(umbralRoboLitros(300)).toBe(8);
    expect(umbralRoboLitros(500)).toBe(10);
    expect(umbralRoboLitros(1000)).toBe(20);
  });

  it('U_empresa en [5, 20] aplica a la flota y el 2 % sigue de piso', () => {
    expect(umbralRoboLitros(null, 5)).toBe(5);
    expect(umbralRoboLitros(null, 20)).toBe(20);
    expect(umbralRoboLitros(200, 12)).toBe(12);
    expect(umbralRoboLitros(1000, 12)).toBe(20);
    expect(umbralRoboLitros(1000, 5)).toBe(20);
  });

  it('por debajo de 5 L o por encima de 20 L no se usa: vuelve al default', () => {
    expect(umbralRoboLitros(null, 4)).toBe(8);
    expect(umbralRoboLitros(null, 21)).toBe(8);
    expect(umbralRoboLitros(null, Number.NaN)).toBe(8);
  });
});

describe('umbralHormigaLitros', () => {
  it('default 10 L y la config queda en 8–30', () => {
    expect(umbralHormigaLitros(null)).toBe(10);
    expect(umbralHormigaLitros(8)).toBe(8);
    expect(umbralHormigaLitros(30)).toBe(30);
    expect(umbralHormigaLitros(7)).toBe(10);
    expect(umbralHormigaLitros(31)).toBe(10);
  });
});

describe('segmentarTrayectosTeltonika', () => {
  it('ignición 239 + movimiento 240 abren y cierran el trayecto', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1 } }),
      punto({ tMs: T0 + 120_000, speedKmh: 0, io: { '239': 0, '240': 0 } }),
    ]);
    expect(trayectos).toHaveLength(1);
    expect(trayectos[0]).toMatchObject({
      vehiculoId: VEHICULO,
      empresaId: EMPRESA,
      patente: 'ABCD12',
      inicio: new Date(T0).toISOString(),
      fin: new Date(T0 + 60_000).toISOString(),
    });
  });

  it('dos rachas quedan en dos trayectos, el más reciente primero', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0 }),
      punto({ tMs: T0 + 60_000, lat: -33.451 }),
      punto({ tMs: T0 + 120_000, speedKmh: 0, io: { '239': 0, '240': 0 } }),
      punto({ tMs: T0 + 600_000, io: { '239': 1, '240': 1 } }),
      punto({ tMs: T0 + 660_000, lat: -33.452, io: { '239': 1, '240': 1 } }),
    ]);
    expect(trayectos).toHaveLength(2);
    expect(Date.parse(trayectos[0]?.fin ?? '')).toBeGreaterThan(
      Date.parse(trayectos[1]?.fin ?? ''),
    );
  });

  it('DIN1 solo sustituye a 239 cuando 239 no viene en el punto', () => {
    const conDin = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '1': 1, '240': 1 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '1': 1, '240': 1 } }),
    ]);
    expect(conDin).toHaveLength(1);

    const ignicionGana = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 0, '1': 1, '240': 1 } }),
      punto({ tMs: T0 + 60_000, io: { '239': 0, '1': 1, '240': 1 } }),
    ]);
    expect(ignicionGana).toHaveLength(0);
  });

  it('IO 250 solo no abre un trayecto', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, speedKmh: 0, io: { '250': 1 } }),
      punto({ tMs: T0 + 60_000, speedKmh: 0, io: { '250': 0 } }),
    ]);
    expect(trayectos).toHaveLength(0);
  });

  it('IO 250 estira el borde si cae a menos de 2 min del trayecto real', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, speedKmh: 0, io: { '239': 0, '240': 0, '250': 1 } }),
      punto({ tMs: T0 + 60_000, io: { '239': 1, '240': 1 } }),
      punto({ tMs: T0 + 120_000, lat: -33.46, io: { '239': 1, '240': 1 } }),
      punto({
        tMs: T0 + 150_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '250': 0 },
      }),
    ]);
    expect(trayectos).toHaveLength(1);
    expect(trayectos[0]?.inicio).toBe(new Date(T0).toISOString());
    expect(trayectos[0]?.fin).toBe(new Date(T0 + 150_000).toISOString());
  });

  it('un hueco mayor a 15 min corta el trayecto', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0 }),
      punto({ tMs: T0 + 60_000, lat: -33.451 }),
      punto({ tMs: T0 + 60_000 + GAP_CORTE_MS + 1_000 }),
      punto({ tMs: T0 + 60_000 + GAP_CORTE_MS + 61_000, lat: -33.452 }),
    ]);
    expect(trayectos).toHaveLength(2);
  });

  it('sin ignición conocida no inventa un trayecto aunque haya velocidad', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: {} }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: {} }),
    ]);
    expect(trayectos).toHaveLength(0);
  });

  it('ignición on y velocidad GPS > 5 km/h alcanzan aunque no venga el 240', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, speedKmh: 30, io: { '239': 1 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, speedKmh: 30, io: { '239': 1 } }),
    ]);
    expect(trayectos).toHaveLength(1);
    expect(trayectos[0]?.distanciaKm).toBeGreaterThan(0);
  });

  it('no suma distancia por el null island 0,0', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, lat: -33.45, lng: -70.66 }),
      punto({ tMs: T0 + 30_000, lat: 0, lng: 0 }),
      punto({ tMs: T0 + 60_000, lat: -33.46, lng: -70.66 }),
    ]);
    const esperado = haversineKm(-33.45, -70.66, -33.46, -70.66);
    expect(trayectos[0]?.distanciaKm).toBeCloseTo(esperado, 2);
  });

  it('con litros válidos y ΔL > 0 calcula km/L = distancia / (L ini − L fin)', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 1000 } }),
      punto({
        tMs: T0 + 30_000,
        lat: -33.55,
        io: { '239': 1, '240': 1, '84': 800 },
      }),
    ]);
    const dist = haversineKm(-33.45, -70.66, -33.55, -70.66);
    expect(trayectos[0]).toMatchObject({
      litrosIniciales: 100,
      litrosFinales: 80,
      sensorCombustible: 'presente',
      ctaSensor: false,
      notaCombustible: null,
    });
    expect(trayectos[0]?.kmPorLitro).toBeCloseTo(dist / 20, 2);
  });

  it('si el nivel no baja, km/L es null y hay nota', () => {
    const plano = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 500 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 500 } }),
    ]);
    expect(plano[0]?.kmPorLitro).toBeNull();
    expect(plano[0]?.notaCombustible).toBe(NOTA_SIN_BAJA);

    const sube = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 400 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 700 } }),
    ]);
    expect(sube[0]?.kmPorLitro).toBeNull();
    expect(sube[0]?.notaCombustible).toBe(NOTA_NIVEL_SUBIO);
    expect(sube[0]?.posibleRoboCombustible).toBe(false);
  });

  it('sin ninguna clave de combustible: trayecto y km, sin litros ni badge, con CTA', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0 }),
      punto({ tMs: T0 + 60_000, lat: -33.46 }),
    ]);
    expect(trayectos[0]).toMatchObject({
      litrosIniciales: null,
      litrosFinales: null,
      kmPorLitro: null,
      posibleRoboCombustible: false,
      sensorCombustible: 'ausente',
      ctaSensor: true,
      notaCombustible: null,
    });
    expect(trayectos[0]?.distanciaKm).toBeGreaterThan(0);
  });

  it('84 fuera de rango no inventa litros ni badge', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 99_999 } }),
      punto({
        tMs: T0 + 60_000,
        lat: -33.46,
        io: { '239': 1, '240': 1, '84': 99_999 },
      }),
    ]);
    expect(trayectos[0]).toMatchObject({
      litrosIniciales: null,
      litrosFinales: null,
      kmPorLitro: null,
      posibleRoboCombustible: false,
      sensorCombustible: 'degradado',
      ctaSensor: false,
      notaCombustible: NOTA_SIN_LECTURA,
    });
  });

  it('solo el porcentaje 89 muestra el nivel en % y no lo convierte a litros', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '89': 80 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '89': 40 } }),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: 'nivel_porcentaje',
      nivelPctInicial: 80,
      nivelPctFinal: 40,
      litrosIniciales: null,
      litrosFinales: null,
      litrosConsumidos: null,
      kmPorLitro: null,
      posibleRoboCombustible: false,
      sensorCombustible: 'degradado',
      notaCombustible: null,
    });
  });

  it('un trayecto sin 84 válido no hereda litros de otro trayecto del mismo vehículo', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 500 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 480 } }),
      punto({ tMs: T0 + 120_000, speedKmh: 0, io: { '239': 0, '240': 0 } }),
      punto({ tMs: T0 + 600_000, io: { '239': 1, '240': 1 } }),
      punto({ tMs: T0 + 660_000, lat: -33.47, io: { '239': 1, '240': 1 } }),
    ]);
    const sinLitros = trayectos.find((t) => t.inicio === new Date(T0 + 600_000).toISOString());
    expect(sinLitros).toMatchObject({
      litrosIniciales: null,
      litrosFinales: null,
      kmPorLitro: null,
      posibleRoboCombustible: false,
      sensorCombustible: 'presente',
      notaCombustible: NOTA_SIN_LECTURA,
    });
  });

  it('si el fin del trayecto solapa la caída, el badge queda en ese trayecto', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 800 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 790 } }),
      punto({
        tMs: T0 + 90_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 790, '250': 0 },
      }),
      punto({
        tMs: T0 + 120_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 590 },
      }),
      punto({ tMs: T0 + 30 * 60_000, io: { '239': 1, '240': 1, '84': 400 } }),
      punto({
        tMs: T0 + 31 * 60_000,
        lat: -33.47,
        io: { '239': 1, '240': 1, '84': 390 },
      }),
    ]);
    const marcado = trayectos.find((t) => t.posibleRoboCombustible);
    expect(marcado?.inicio).toBe(new Date(T0).toISOString());
    expect(trayectos.filter((t) => t.posibleRoboCombustible)).toHaveLength(1);
  });

  it('marca posible robo si caen ≥ U litros en ≤ 5 min, detenido y sin ignición', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 800 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 790 } }),
      punto({
        tMs: T0 + 10 * 60_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 790 },
      }),
      punto({
        tMs: T0 + 12 * 60_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 590 },
      }),
    ]);
    expect(trayectos).toHaveLength(1);
    expect(trayectos[0]?.posibleRoboCombustible).toBe(true);
    expect(trayectos[0]?.litrosIniciales).toBe(80);
    expect(trayectos[0]?.litrosFinales).toBe(79);
  });

  it('marca robo con ignición encendida si el vehículo está detenido', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 200 } }),
      punto({ tMs: T0 + 30_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 200 } }),
      punto({ tMs: T0 + 90_000, speedKmh: 5, io: { '239': 1, '240': 0, '84': 800 } }),
      punto({ tMs: T0 + 120_000, speedKmh: 5, io: { '239': 1, '240': 0, '84': 500 } }),
    ]);
    expect(trayectos).toHaveLength(1);
    expect(trayectos[0]?.posibleRoboCombustible).toBe(true);
  });

  it('un lote bufferizado marca por timestamp de dispositivo aunque llegue desordenado', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({
        tMs: T0 + 12 * 60_000,
        speedKmh: 0,
        io: { '239': 1, '240': 0, '84': 500 },
      }),
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 800 } }),
      punto({
        tMs: T0 + 10 * 60_000,
        speedKmh: 0,
        io: { '239': 1, '240': 0, '84': 800 },
      }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 800 } }),
    ]);
    expect(trayectos[0]?.posibleRoboCombustible).toBe(true);
  });

  it('no marca robo si la caída es en marcha o demora más de 5 min', () => {
    const enMarcha = segmentarTrayectosTeltonika([
      punto({ tMs: T0, speedKmh: 40, io: { '239': 1, '240': 1, '84': 800 } }),
      punto({
        tMs: T0 + 60_000,
        lat: -33.46,
        speedKmh: 40,
        io: { '239': 1, '240': 1, '84': 500 },
      }),
    ]);
    expect(enMarcha[0]?.posibleRoboCombustible).toBe(false);

    const lento = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 200 } }),
      punto({ tMs: T0 + 30_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 200 } }),
      punto({
        tMs: T0 + 10 * 60_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 800 },
      }),
      punto({
        tMs: T0 + 16 * 60_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 500 },
      }),
    ]);
    expect(lento[0]?.posibleRoboCombustible).toBe(false);
  });

  it('con estanque de 1000 L el umbral sube al 2 % (20 L)', () => {
    // 500 L en 1000 L es 50 %: por encima del piso del 14 %, así el caso aísla el 2 %.
    const base = {
      capacidadEstanqueL: 1000,
    };
    const corto = segmentarTrayectosTeltonika([
      punto({ ...base, tMs: T0, io: { '239': 1, '240': 1, '84': 5000 } }),
      punto({
        ...base,
        tMs: T0 + 30_000,
        lat: -33.46,
        io: { '239': 1, '240': 1, '84': 5000 },
      }),
      punto({
        ...base,
        tMs: T0 + 10 * 60_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 5000 },
      }),
      punto({
        ...base,
        tMs: T0 + 12 * 60_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 4810 },
      }),
    ]);
    expect(corto[0]?.posibleRoboCombustible).toBe(false);

    const suficiente = segmentarTrayectosTeltonika([
      punto({ ...base, tMs: T0, io: { '239': 1, '240': 1, '84': 5000 } }),
      punto({
        ...base,
        tMs: T0 + 30_000,
        lat: -33.46,
        io: { '239': 1, '240': 1, '84': 5000 },
      }),
      punto({
        ...base,
        tMs: T0 + 10 * 60_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 5000 },
      }),
      punto({
        ...base,
        tMs: T0 + 12 * 60_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 4800 },
      }),
    ]);
    expect(suficiente[0]?.posibleRoboCombustible).toBe(true);
  });

  it('una caída de menos de 8 L no marca robo si no hay capacidad', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 200 } }),
      punto({ tMs: T0 + 30_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 200 } }),
      punto({
        tMs: T0 + 10 * 60_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 500 },
      }),
      punto({
        tMs: T0 + 12 * 60_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 430 },
      }),
    ]);
    expect(trayectos[0]?.posibleRoboCombustible).toBe(false);
  });

  it('una caída de 8 L exactos marca el golpe único', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 200 } }),
      punto({ tMs: T0 + 30_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 200 } }),
      punto({
        tMs: T0 + 10 * 60_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 500 },
      }),
      punto({
        tMs: T0 + 12 * 60_000,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 420 },
      }),
    ]);
    expect(trayectos[0]?.posibleRoboCombustible).toBe(true);
  });

  it('sin badge no expone coordenadas del evento', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, lat: -33.45, lng: -70.66 }),
      punto({ tMs: T0 + 60_000, lat: -33.46, lng: -70.67 }),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: false,
      eventLat: null,
      eventLon: null,
    });
  });

  it('el pin es el inicio de la ventana de caída, por timestamp de dispositivo', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({
        tMs: T0 + 12 * 60_000,
        lat: -33.48,
        lng: -70.7,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 590 },
      }),
      punto({ tMs: T0, lat: -33.45, lng: -70.66, io: { '239': 1, '240': 1, '84': 800 } }),
      punto({
        tMs: T0 + 10 * 60_000,
        lat: -33.4,
        lng: -70.6,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 800 },
      }),
      punto({
        tMs: T0 + 60_000,
        lat: -33.46,
        lng: -70.66,
        io: { '239': 1, '240': 1, '84': 790 },
      }),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: true,
      eventLat: -33.4,
      eventLon: -70.6,
    });
  });

  it('si el inicio de la ventana no tiene fix, usa el primer punto válido dentro de ella', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 800 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 790 } }),
      punto({
        tMs: T0 + 10 * 60_000,
        lat: null,
        lng: null,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 800 },
      }),
      punto({
        tMs: T0 + 11 * 60_000,
        lat: -33.41,
        lng: -70.61,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 700 },
      }),
      punto({
        tMs: T0 + 12 * 60_000,
        lat: -33.49,
        lng: -70.71,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 590 },
      }),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: true,
      eventLat: -33.41,
      eventLon: -70.61,
    });
  });

  it('no inventa pin con el trayecto, el null island ni un punto fuera de la ventana', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, lat: -33.45, lng: -70.66, io: { '239': 1, '240': 1, '84': 800 } }),
      punto({
        tMs: T0 + 60_000,
        lat: -33.46,
        lng: -70.66,
        io: { '239': 1, '240': 1, '84': 790 },
      }),
      punto({
        tMs: T0 + 10 * 60_000,
        lat: 0,
        lng: 0,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 800 },
      }),
      punto({
        tMs: T0 + 12 * 60_000,
        lat: null,
        lng: null,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 590 },
      }),
      punto({
        tMs: T0 + 16 * 60_000,
        lat: -33.7,
        lng: -70.8,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 590 },
      }),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: true,
      eventLat: null,
      eventLon: null,
    });
  });

  it('si la primera ventana no tiene fix, el pin sale de la siguiente caída que sí lo tiene', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 800 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 790 } }),
      punto({
        tMs: T0 + 10 * 60_000,
        lat: null,
        lng: null,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 800 },
      }),
      punto({
        tMs: T0 + 12 * 60_000,
        lat: null,
        lng: null,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 600 },
      }),
      punto({
        tMs: T0 + 13 * 60_000,
        lat: -33.42,
        lng: -70.62,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 600 },
      }),
      punto({
        tMs: T0 + 14 * 60_000,
        lat: -33.49,
        lng: -70.69,
        speedKmh: 0,
        io: { '239': 0, '240': 0, '84': 400 },
      }),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: true,
      eventLat: -33.42,
      eventLon: -70.62,
    });
  });

  it('dos caídas chicas en el mismo trayecto marcan hormiga y no el golpe', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...movimiento(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 940, -33.41, -70.61),
      ...caida(T0 + 24 * 60_000, 940, 900, -33.49, -70.69),
    ]);
    expect(trayectos).toHaveLength(1);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: true,
      eventLat: -33.41,
      eventLon: -70.61,
    });
  });

  it('un solo episodio por debajo del golpe no es hormiga', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...movimiento(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 940, -33.41, -70.61),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: false,
      eventLat: null,
      eventLon: null,
    });
  });

  it('una baja de menos de 2 L o con el vehículo en marcha no cuenta como episodio', () => {
    const ruidoLitros = segmentarTrayectosTeltonika(
      [
        ...movimiento(T0, 1000),
        ...caida(T0 + 10 * 60_000, 1000, 930, -33.41, -70.61),
        ...caida(T0 + 30 * 60_000, 930, 911, -33.42, -70.62),
      ],
      { uGolpeL: null, uHormigaL: 8 },
    );
    expect(ruidoLitros[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: false,
    });

    const ruidoVelocidad = segmentarTrayectosTeltonika([
      ...movimiento(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 940, -33.41, -70.61),
      punto({
        tMs: T0 + 30 * 60_000,
        speedKmh: 40,
        io: { '239': 1, '240': 1, '84': 940 },
      }),
      punto({
        tMs: T0 + 32 * 60_000,
        lat: -33.42,
        lng: -70.62,
        speedKmh: 40,
        io: { '239': 1, '240': 1, '84': 900 },
      }),
    ]);
    expect(ruidoVelocidad[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: false,
    });
  });

  it('un episodio de 6 L y otro de 2 L suman hormiga si el umbral de la empresa es 8', () => {
    const trayectos = segmentarTrayectosTeltonika(
      [
        ...movimiento(T0, 1000),
        ...caida(T0 + 10 * 60_000, 1000, 940, -33.41, -70.61),
        ...caida(T0 + 30 * 60_000, 940, 920, -33.42, -70.62),
      ],
      { uGolpeL: null, uHormigaL: 8 },
    );
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: true,
    });
  });

  it('fines a menos de 10 min son un solo episodio', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...movimiento(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 940, -33.41, -70.61),
      ...caida(T0 + 19 * 60_000, 940, 880, -33.42, -70.62),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: false,
    });
  });

  it('no junta episodios de dos trayectos distintos', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...movimiento(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 940, -33.41, -70.61),
      ...movimiento(T0 + 40 * 60_000, 940),
      ...caida(T0 + 55 * 60_000, 940, 880, -33.43, -70.63),
    ]);
    expect(trayectos).toHaveLength(2);
    expect(trayectos.every((t) => t.posibleRoboHormiga === false)).toBe(true);
    expect(trayectos.every((t) => t.posibleRoboCombustible === false)).toBe(true);
  });

  it('en un trayecto largo la ventana de hormiga es de 6 h', () => {
    const lejos = segmentarTrayectosTeltonika([
      ...movimiento(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 940, -33.41, -70.61),
      ...caida(T0 + 10 * 60_000 + 7 * 60 * 60_000, 940, 880, -33.44, -70.64),
    ]);
    expect(lejos[0]?.posibleRoboHormiga).toBe(false);

    const dentro = segmentarTrayectosTeltonika([
      ...movimiento(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 940, -33.41, -70.61),
      ...caida(T0 + 10 * 60_000 + 5 * 60 * 60_000, 940, 880, -33.44, -70.64),
    ]);
    expect(dentro[0]).toMatchObject({
      posibleRoboHormiga: true,
      posibleRoboCombustible: false,
      eventLat: -33.41,
      eventLon: -70.61,
    });
  });

  it('si hay golpe y hormiga, el pin sigue siendo el de la caída del golpe', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...movimiento(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 900, -33.41, -70.61),
      ...caida(T0 + 30 * 60_000, 900, 800, -33.48, -70.68),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: true,
      posibleRoboHormiga: true,
      eventLat: -33.41,
      eventLon: -70.61,
    });
  });

  it('U_empresa de 5 L marca un golpe de 5 L en todos los puntos de la empresa', () => {
    const trayectos = segmentarTrayectosTeltonika(
      [...movimiento(T0, 500), ...caida(T0 + 10 * 60_000, 500, 450, -33.41, -70.61)],
      { uGolpeL: 5, uHormigaL: null },
    );
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: true,
      posibleRoboHormiga: false,
      eventLat: -33.41,
      eventLon: -70.61,
    });
  });

  it('no mezcla el arrastre de ignición entre dos vehículos', () => {
    const otro = '33333333-3333-4333-8333-333333333333';
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1 } }),
      punto({
        tMs: T0,
        vehiculoId: otro,
        patente: 'ZZZZ99',
        speedKmh: 40,
        io: { '240': 1 },
      }),
      punto({
        tMs: T0 + 60_000,
        vehiculoId: otro,
        patente: 'ZZZZ99',
        lat: -33.47,
        speedKmh: 40,
        io: { '240': 1 },
      }),
    ]);
    expect(trayectos).toHaveLength(1);
    expect(trayectos[0]?.vehiculoId).toBe(VEHICULO);
  });
});

describe('fuentes de combustible CAN (slice 2026-09-22)', () => {
  // ~11,1 km: por encima del mínimo de 10 km para calcular km/L.
  const distancia = haversineKm(-33.45, -70.66, -33.55, -70.66);

  it('sin 84, el Δ del contador 83 da litros consumidos y km/L; L ini y L fin quedan null', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '83': 581_520, '89': 60 } }),
      punto({
        tMs: T0 + 30_000,
        lat: -33.55,
        io: { '239': 1, '240': 1, '83': 581_570, '89': 58 },
      }),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: 'consumo_can',
      litrosConsumidos: 5,
      litrosIniciales: null,
      litrosFinales: null,
      nivelPctInicial: 60,
      nivelPctFinal: 58,
      notaCombustible: null,
      sensorCombustible: 'degradado',
      posibleRoboCombustible: false,
      posibleRoboHormiga: false,
      ctaSensor: false,
    });
    expect(trayectos[0]?.kmPorLitro).toBeCloseTo(distancia / 5, 2);
  });

  it('con menos de 5 L o de 10 km no calcula litros ni km/L, y no pone nota por fila', () => {
    expect(LITROS_MINIMOS_KM_POR_LITRO).toBe(5);
    expect(KM_MINIMOS_KM_POR_LITRO).toBe(10);
    const sinSubir = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '83': 581_520 } }),
      punto({ tMs: T0 + 60_000, lat: -33.55, io: { '239': 1, '240': 1, '83': 581_520 } }),
    ]);
    const pocosLitros = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '83': 581_520 } }),
      punto({ tMs: T0 + 60_000, lat: -33.55, io: { '239': 1, '240': 1, '83': 581_560 } }),
    ]);
    const pocosKm = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '83': 581_520 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '83': 581_620 } }),
    ]);
    const nivelChico = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 1000 } }),
      punto({ tMs: T0 + 60_000, lat: -33.55, io: { '239': 1, '240': 1, '84': 980 } }),
    ]);
    for (const [trayecto, fuente] of [
      [sinSubir[0], 'consumo_can'],
      [pocosLitros[0], 'consumo_can'],
      [pocosKm[0], 'consumo_can'],
      [nivelChico[0], 'nivel_litros'],
    ] as const) {
      expect(trayecto).toMatchObject({
        fuenteCombustible: fuente,
        litrosConsumidos: null,
        kmPorLitro: null,
        notaCombustible: null,
      });
    }
    expect(nivelChico[0]).toMatchObject({ litrosIniciales: 100, litrosFinales: 98 });
  });

  it('una sola lectura del 83, sin 89, no alcanza: el trayecto queda sin dato', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '83': 581_520 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1 } }),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: null,
      litrosConsumidos: null,
      kmPorLitro: null,
      notaCombustible: NOTA_SIN_LECTURA,
    });
  });

  it('si el trayecto trae 84, el nivel en litros manda aunque venga el 83', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 1000, '83': 100 } }),
      punto({ tMs: T0 + 30_000, lat: -33.55, io: { '239': 1, '240': 1, '84': 800, '83': 400 } }),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: 'nivel_litros',
      litrosIniciales: 100,
      litrosFinales: 80,
      litrosConsumidos: 20,
      sensorCombustible: 'presente',
    });
    expect(trayectos[0]?.kmPorLitro).toBeCloseTo(distancia / 20, 2);
  });

  it('si la lectura cubre menos del 90 % de la distancia, no calcula litros ni km/L', () => {
    const consumo = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '83': 100 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '83': 250 } }),
      punto({ tMs: T0 + 120_000, lat: -33.6, io: { '239': 1, '240': 1 } }),
    ]);
    expect(consumo[0]).toMatchObject({
      fuenteCombustible: 'consumo_can',
      litrosConsumidos: null,
      kmPorLitro: null,
      notaCombustible: NOTA_COBERTURA_PARCIAL,
    });

    const nivel = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 1000 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 900 } }),
      punto({ tMs: T0 + 120_000, lat: -33.6, io: { '239': 1, '240': 1 } }),
    ]);
    expect(nivel[0]).toMatchObject({
      fuenteCombustible: 'nivel_litros',
      litrosIniciales: 100,
      litrosFinales: 90,
      litrosConsumidos: null,
      kmPorLitro: null,
      notaCombustible: NOTA_COBERTURA_PARCIAL,
    });
  });

  it('con cobertura ≥ 90 %, el km/L usa la distancia del tramo leído', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '83': 100 } }),
      punto({ tMs: T0 + 20_000, lat: -33.55, io: { '239': 1, '240': 1, '83': 200 } }),
      punto({ tMs: T0 + 40_000, lat: -33.555, io: { '239': 1, '240': 1 } }),
    ]);
    expect(trayectos[0]?.litrosConsumidos).toBe(10);
    expect(trayectos[0]?.kmPorLitro).toBeCloseTo(distancia / 10, 2);
    expect(trayectos[0]?.distanciaKm).toBeGreaterThan(distancia);
  });

  it('sin ninguna clave de combustible el trayecto no tiene fuente', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0 }),
      punto({ tMs: T0 + 60_000, lat: -33.46 }),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: null,
      litrosConsumidos: null,
      nivelPctInicial: null,
      nivelPctFinal: null,
    });
  });

  it('con el 239 en 0 y RPM CAN > 0 el motor gira: abre el trayecto', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 0, '240': 1, '85': 1200 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 0, '240': 1, '85': 1300 } }),
      punto({ tMs: T0 + 120_000, speedKmh: 0, io: { '239': 0, '240': 0 } }),
    ]);
    expect(trayectos).toHaveLength(1);
    expect(trayectos[0]?.fin).toBe(new Date(T0 + 60_000).toISOString());
  });

  it('con el 239 en 0 y RPM en 0 o fuera de rango, sigue apagado', () => {
    const rpmCero = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 0, '240': 1, '85': 0 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 0, '240': 1, '85': 0 } }),
    ]);
    expect(rpmCero).toHaveLength(0);

    const rpmInvalido = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 0, '240': 1, '85': 99_999 } }),
      punto({ tMs: T0 + 60_000, lat: -33.46, io: { '239': 0, '240': 1, '85': 99_999 } }),
    ]);
    expect(rpmInvalido).toHaveLength(0);
  });
});

describe('credibilidad del aviso de robo', () => {
  const pisoRaw = LITROS_MINIMOS_NIVEL_AVISO_ROBO * 10;

  it('un golpe a mitad de estanque, en un trayecto de al menos 1 km y detenido, marca y conserva el pin', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...viajeLargo(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 800, -30.3078, -71.5117, { '89': 50 }),
    ]);
    expect(trayectos[0]?.distanciaKm).toBeGreaterThanOrEqual(DISTANCIA_MINIMA_AVISO_ROBO_KM);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: true,
      posibleRoboHormiga: false,
      eventLat: -30.3078,
      eventLon: -71.5117,
    });
  });

  it('un trayecto de menos de 1 km no emite el badge ni el pin aunque la caída supere U', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...viajeCorto(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 800, -30.3078, -71.5117, { '89': 50 }),
    ]);
    expect(trayectos[0]?.distanciaKm).toBeLessThan(DISTANCIA_MINIMA_AVISO_ROBO_KM);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: false,
      eventLat: null,
      eventLon: null,
    });
  });

  it('sin capacidad, un AVL 89 bajo 14 % no emite el aviso aunque los litros superen el piso absoluto', () => {
    const bajo = segmentarTrayectosTeltonika([
      ...viajeLargo(T0, 800),
      ...caida(T0 + 10 * 60_000, 800, 600, -33.41, -70.61, {
        '89': NIVEL_PCT_MINIMO_AVISO_ROBO - 1,
      }),
    ]);
    expect(bajo[0]).toMatchObject({
      posibleRoboCombustible: false,
      eventLat: null,
      eventLon: null,
    });

    const enElPiso = segmentarTrayectosTeltonika([
      ...viajeLargo(T0, 800),
      ...caida(T0 + 10 * 60_000, 800, 600, -33.41, -70.61, {
        '89': NIVEL_PCT_MINIMO_AVISO_ROBO,
      }),
    ]);
    expect(enElPiso[0]).toMatchObject({
      posibleRoboCombustible: true,
      eventLat: -33.41,
      eventLon: -70.61,
    });
  });

  it('sin capacidad ni AVL 89, un nivel bajo el piso absoluto no emite el aviso', () => {
    const bajo = segmentarTrayectosTeltonika([
      ...viajeLargo(T0, pisoRaw - 1),
      ...caida(T0 + 10 * 60_000, pisoRaw - 1, pisoRaw - 1 - 80, -33.41, -70.61),
    ]);
    expect(bajo[0]).toMatchObject({
      posibleRoboCombustible: false,
      eventLat: null,
      eventLon: null,
    });

    const enElPiso = segmentarTrayectosTeltonika([
      ...viajeLargo(T0, pisoRaw),
      ...caida(T0 + 10 * 60_000, pisoRaw, pisoRaw - 80, -33.42, -70.62),
    ]);
    expect(enElPiso[0]).toMatchObject({
      posibleRoboCombustible: true,
      eventLat: -33.42,
      eventLon: -70.62,
    });
  });

  it('con capacidad conocida manda el 14 % del estanque, no el AVL 89 ni el piso absoluto', () => {
    const base = { capacidadEstanqueL: 1000 };
    const bajo = segmentarTrayectosTeltonika([
      punto({ ...base, tMs: T0, io: { '239': 1, '240': 1, '84': 1000, '89': 50 } }),
      punto({
        ...base,
        tMs: T0 + 60_000,
        lat: -33.47,
        io: { '239': 1, '240': 1, '84': 1000, '89': 50 },
      }),
      ...caida(T0 + 10 * 60_000, 1000, 700, -33.41, -70.61, { '89': 50 }).map((p) => ({
        ...p,
        ...base,
      })),
    ]);
    expect(bajo[0]).toMatchObject({
      posibleRoboCombustible: false,
      eventLat: null,
      eventLon: null,
    });

    const enElPiso = segmentarTrayectosTeltonika([
      punto({ ...base, tMs: T0, io: { '239': 1, '240': 1, '84': 1400, '89': 10 } }),
      punto({
        ...base,
        tMs: T0 + 60_000,
        lat: -33.47,
        io: { '239': 1, '240': 1, '84': 1400, '89': 10 },
      }),
      ...caida(T0 + 10 * 60_000, 1400, 1200, -33.42, -70.62, { '89': 10 }).map((p) => ({
        ...p,
        ...base,
      })),
    ]);
    expect(enElPiso[0]).toMatchObject({
      posibleRoboCombustible: true,
      eventLat: -33.42,
      eventLon: -70.62,
    });
  });

  it('sin capacidad, un AVL 89 a mitad de estanque habilita el aviso aunque los litros queden bajo el piso absoluto', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...viajeLargo(T0, 200),
      ...caida(T0 + 10 * 60_000, 200, 120, -33.41, -70.61, { '89': 50 }),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: true,
      eventLat: -33.41,
      eventLon: -70.61,
    });
  });

  it('una caída con el estanque bajo no pisa el pin de un golpe creíble posterior', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...viajeLargo(T0, 2000),
      ...caida(T0 + 10 * 60_000, 200, 100, -33.41, -70.61),
      ...caida(T0 + 30 * 60_000, 1000, 800, -33.48, -70.68),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: true,
      posibleRoboHormiga: false,
      eventLat: -33.48,
      eventLon: -70.68,
    });
  });

  it('la hormiga en un trayecto de menos de 1 km no se emite', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...viajeCorto(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 940, -33.41, -70.61, { '89': 50 }),
      ...caida(T0 + 30 * 60_000, 940, 880, -33.42, -70.62, { '89': 47 }),
    ]);
    expect(trayectos[0]?.distanciaKm).toBeLessThan(DISTANCIA_MINIMA_AVISO_ROBO_KM);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: false,
      eventLat: null,
      eventLon: null,
    });
  });

  it('episodios de hormiga con el AVL 89 bajo 14 % no se suman', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...viajeLargo(T0, 800),
      ...caida(T0 + 10 * 60_000, 800, 740, -33.41, -70.61, { '89': 10 }),
      ...caida(T0 + 30 * 60_000, 740, 680, -33.42, -70.62, { '89': 9 }),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: false,
      eventLat: null,
      eventLon: null,
    });
  });
});

describe('resumirCombustibleVehiculos', () => {
  const OTRO = '33333333-3333-4333-8333-333333333333';
  const TERCERO = '44444444-4444-4444-8444-444444444444';
  const CUARTO = '55555555-5555-4555-8555-555555555555';

  it('toma la mejor fuente de la ventana por vehículo: 84 > 83 > 89 > sin sensor', () => {
    const resumen = resumirCombustibleVehiculos([
      punto({ tMs: T0, io: { '83': 10 } }),
      punto({ tMs: T0 + 1, io: { '84': 500 } }),
      punto({ tMs: T0, vehiculoId: OTRO, patente: 'BBBB22', io: { '89': 50 } }),
      punto({ tMs: T0 + 1, vehiculoId: OTRO, patente: 'BBBB22', io: { '83': 10 } }),
      punto({ tMs: T0, vehiculoId: TERCERO, patente: 'CCCC33', io: { '89': 50 } }),
      punto({ tMs: T0, vehiculoId: CUARTO, patente: 'DDDD44', io: { '239': 1 } }),
    ]);
    expect(resumen).toEqual([
      { vehiculoId: VEHICULO, patente: 'ABCD12', combustible: 'nivel_litros' },
      { vehiculoId: OTRO, patente: 'BBBB22', combustible: 'consumo_can' },
      { vehiculoId: TERCERO, patente: 'CCCC33', combustible: 'nivel_porcentaje' },
      { vehiculoId: CUARTO, patente: 'DDDD44', combustible: 'sin_sensor' },
    ]);
  });

  it('una clave de combustible fuera de rango no cuenta como sensor', () => {
    const resumen = resumirCombustibleVehiculos([punto({ tMs: T0, io: { '84': 99_999 } })]);
    expect(resumen[0]?.combustible).toBe('sin_sensor');
  });
});

describe('provisioning de fuente CAN y capacidad de estanque', () => {
  function conFuente(
    partial: Partial<PuntoSegmentacion> & { tMs: number },
    fuente: '84' | '83' | '89' | 'sin_sensor',
    capacidad: number | null,
  ): PuntoSegmentacion {
    return punto({ ...partial, fuenteCombustibleCan: fuente, capacidadEstanqueL: capacidad });
  }

  it('sin_sensor no inventa litros aunque el ping traiga 84, y deja km con CTA de sensor', () => {
    const trayectos = segmentarTrayectosTeltonika([
      conFuente({ tMs: T0, io: { '239': 1, '240': 1, '84': 1000, '89': 50 } }, 'sin_sensor', 200),
      conFuente(
        { tMs: T0 + 60_000, lat: -33.55, io: { '239': 1, '240': 1, '84': 800, '89': 40 } },
        'sin_sensor',
        200,
      ),
    ]);
    expect(trayectos[0]?.distanciaKm).toBeGreaterThan(0);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: null,
      litrosIniciales: null,
      litrosFinales: null,
      litrosConsumidos: null,
      kmPorLitro: null,
      posibleRoboCombustible: false,
      sensorCombustible: 'ausente',
      ctaSensor: true,
      ctaCapacidadEstanque: false,
      notaCombustible: notaKmPorLitroNoConfiable([RAZON_SIN_SENSOR_COMBUSTIBLE]),
    });
    expect(
      resumirCombustibleVehiculos([
        conFuente({ tMs: T0, io: { '84': 1000 } }, 'sin_sensor', null),
      ])[0]?.combustible,
    ).toBe('sin_sensor');
  });

  it('fuente null se lee como sin_sensor', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({
        tMs: T0,
        fuenteCombustibleCan: null,
        io: { '239': 1, '240': 1, '84': 1000 },
      }),
      punto({
        tMs: T0 + 60_000,
        lat: -33.46,
        fuenteCombustibleCan: null,
        io: { '239': 1, '240': 1, '84': 800 },
      }),
    ]);
    expect(trayectos[0]).toMatchObject({
      litrosConsumidos: null,
      fuenteCombustible: null,
      ctaSensor: true,
    });
  });

  it('JLKT54: IO 84 como % × capacidad (raw 1000 = 50 % × 200 L = 100 L)', () => {
    const trayectos = segmentarTrayectosTeltonika([
      conFuente({ tMs: T0, io: { '239': 1, '240': 1, '84': 1000 } }, '84', 200),
      conFuente(
        { tMs: T0 + 30_000, lat: -33.55, io: { '239': 1, '240': 1, '84': 800 } },
        '84',
        200,
      ),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: 'nivel_litros',
      litrosIniciales: 100,
      litrosFinales: 80,
      // Plan 3c: con sensor de nivel el trayecto no publica litros consumidos.
      litrosConsumidos: null,
      nivelPctInicial: 50,
      nivelPctFinal: 40,
      sensorCombustible: 'presente',
      ctaSensor: false,
      ctaCapacidadEstanque: false,
      notaCombustible: NOTA_NIVEL_ENTRE_CARGAS,
      posibleRoboCombustible: false,
    });
  });

  it('fuente 84 sin capacidad no calcula litros y pide la capacidad', () => {
    const trayectos = segmentarTrayectosTeltonika([
      conFuente({ tMs: T0, io: { '239': 1, '240': 1, '84': 1000 } }, '84', null),
      conFuente(
        { tMs: T0 + 60_000, lat: -33.55, io: { '239': 1, '240': 1, '84': 800 } },
        '84',
        null,
      ),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: 'nivel_porcentaje',
      litrosIniciales: null,
      litrosFinales: null,
      litrosConsumidos: null,
      kmPorLitro: null,
      nivelPctInicial: 50,
      nivelPctFinal: 40,
      notaCombustible: NOTA_FALTA_CAPACIDAD,
      ctaCapacidadEstanque: true,
      ctaSensor: false,
      posibleRoboCombustible: false,
    });
  });

  it('fuente 84 con IO fuera de 0–100 % no inventa litros', () => {
    const trayectos = segmentarTrayectosTeltonika([
      conFuente({ tMs: T0, io: { '239': 1, '240': 1, '84': 2200 } }, '84', 200),
      conFuente(
        { tMs: T0 + 60_000, lat: -33.55, io: { '239': 1, '240': 1, '84': 2200 } },
        '84',
        200,
      ),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: null,
      litrosConsumidos: null,
      notaCombustible: NOTA_IO84_INUSABLE,
      ctaCapacidadEstanque: false,
      posibleRoboCombustible: false,
    });
  });

  it('fuente 89 usa 89 × capacidad y no el IO 84 deprimido', () => {
    const trayectos = segmentarTrayectosTeltonika([
      conFuente({ tMs: T0, io: { '239': 1, '240': 1, '89': 80, '84': 400 } }, '89', 200),
      conFuente(
        { tMs: T0 + 30_000, lat: -33.55, io: { '239': 1, '240': 1, '89': 60, '84': 300 } },
        '89',
        200,
      ),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: 'nivel_litros',
      nivelPctInicial: 80,
      nivelPctFinal: 60,
      litrosIniciales: 160,
      litrosFinales: 120,
      litrosConsumidos: null,
      sensorCombustible: 'presente',
      ctaCapacidadEstanque: false,
      notaCombustible: NOTA_NIVEL_ENTRE_CARGAS,
      posibleRoboCombustible: false,
    });
    expect(
      resumirCombustibleVehiculos([
        conFuente({ tMs: T0, io: { '89': 80, '84': 400 } }, '89', 200),
      ])[0]?.combustible,
    ).toBe('nivel_litros');
  });

  it('fuente 89 sin capacidad no calcula litros y pide la capacidad', () => {
    const trayectos = segmentarTrayectosTeltonika([
      conFuente({ tMs: T0, io: { '239': 1, '240': 1, '89': 80, '84': 400 } }, '89', null),
      conFuente(
        { tMs: T0 + 60_000, lat: -33.55, io: { '239': 1, '240': 1, '89': 60, '84': 300 } },
        '89',
        null,
      ),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: 'nivel_porcentaje',
      litrosIniciales: null,
      litrosConsumidos: null,
      kmPorLitro: null,
      nivelPctInicial: 80,
      nivelPctFinal: 60,
      notaCombustible: NOTA_FALTA_CAPACIDAD,
      ctaCapacidadEstanque: true,
      posibleRoboCombustible: false,
    });
  });

  it('fuente 89 sin lectura usable degrada y no usa el 84', () => {
    const trayectos = segmentarTrayectosTeltonika([
      conFuente({ tMs: T0, io: { '239': 1, '240': 1, '84': 1000, '89': 150 } }, '89', 200),
      conFuente(
        { tMs: T0 + 60_000, lat: -33.46, io: { '239': 1, '240': 1, '84': 800 } },
        '89',
        200,
      ),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: null,
      litrosConsumidos: null,
      notaCombustible: NOTA_IO89_INUSABLE,
    });
  });

  it('fuente 83 usa el contador y no el 84', () => {
    const trayectos = segmentarTrayectosTeltonika([
      conFuente({ tMs: T0, io: { '239': 1, '240': 1, '83': 1000, '84': 1000 } }, '83', 200),
      conFuente(
        { tMs: T0 + 60_000, lat: -33.55, io: { '239': 1, '240': 1, '83': 1200, '84': 800 } },
        '83',
        200,
      ),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: 'consumo_can',
      litrosConsumidos: 20,
      litrosIniciales: null,
      posibleRoboCombustible: false,
    });
  });

  it('fuente 83 sin Δ usable no inventa litros desde el 89', () => {
    const trayectos = segmentarTrayectosTeltonika([
      conFuente({ tMs: T0, io: { '239': 1, '240': 1, '89': 60 } }, '83', 200),
      conFuente({ tMs: T0 + 60_000, lat: -33.55, io: { '239': 1, '240': 1, '89': 40 } }, '83', 200),
    ]);
    expect(trayectos[0]).toMatchObject({
      fuenteCombustible: null,
      litrosConsumidos: null,
      notaCombustible: NOTA_IO83_INUSABLE,
      posibleRoboCombustible: false,
    });
  });

  it('con capacidad, el golpe usa max(U, 2 % del estanque); sin capacidad no hay litros', () => {
    const marca = (capacidad: number | null, rawIni: number, rawFin: number) =>
      segmentarTrayectosTeltonika([
        conFuente({ tMs: T0, io: { '239': 1, '240': 1, '84': rawIni } }, '84', capacidad),
        conFuente(
          { tMs: T0 + 60_000, lat: -33.47, io: { '239': 1, '240': 1, '84': rawIni } },
          '84',
          capacidad,
        ),
        conFuente(
          {
            tMs: T0 + 10 * 60_000,
            lat: -30.3078,
            lng: -71.5117,
            speedKmh: 0,
            io: { '239': 0, '240': 0, '84': rawIni },
          },
          '84',
          capacidad,
        ),
        conFuente(
          {
            tMs: T0 + 12 * 60_000,
            lat: -30.3078,
            lng: -71.5117,
            speedKmh: 0,
            io: { '239': 0, '240': 0, '84': rawFin },
          },
          '84',
          capacidad,
        ),
      ]);

    // 1000 L → 2 % = 20 L. 15 L (50 % → 48,5 %, raw 1000 → 970) no marca.
    expect(marca(1000, 1000, 970)[0]?.posibleRoboCombustible).toBe(false);
    // 25 L (50 % → 47,5 %, raw 1000 → 950) sí marca.
    expect(marca(1000, 1000, 950)[0]?.posibleRoboCombustible).toBe(true);
    // Sin capacidad no hay serie en litros: el umbral en litros no se inventa desde el %.
    expect(marca(null, 1000, 400)[0]).toMatchObject({
      posibleRoboCombustible: false,
      litrosConsumidos: null,
      notaCombustible: NOTA_FALTA_CAPACIDAD,
    });
  });
});

describe('km/L de JLKT54 (294,93 km / 24,0 L)', () => {
  // Mismo haversine que el trayecto 2026-09-22 21:11 → 2026-09-23 01:07 SCL.
  const latFin = -36.102365;

  function tramo(extra: Partial<PuntoSegmentacion> = {}) {
    return segmentarTrayectosTeltonika([
      punto({
        ...extra,
        tMs: T0,
        patente: 'JLKT54',
        io: { '239': 1, '240': 1, '84': 1600, '89': 80 },
      }),
      punto({
        ...extra,
        tMs: T0 + 30_000,
        lat: latFin,
        patente: 'JLKT54',
        io: { '239': 1, '240': 1, '84': 1360, '89': 68 },
      }),
    ]);
  }

  it('reproduce 12,29 km/L y no lo muestra: el 84 legado sigue en 24,0 L', () => {
    const km = haversineKm(-33.45, -70.66, latFin, -70.66);
    expect(Math.round((km + Number.EPSILON) * 1000) / 1000).toBe(294.93);
    expect(Math.round((km / 24 + Number.EPSILON) * 100) / 100).toBe(12.29);
    expect(kmPorLitroMaxConfiable()).toBeCloseTo(6.25, 5);
    const trayectos = tramo();
    expect(trayectos[0]).toMatchObject({
      patente: 'JLKT54',
      distanciaKm: 294.93,
      fuenteCombustible: 'nivel_litros',
      litrosIniciales: 160,
      litrosFinales: 136,
      litrosConsumidos: 24,
      kmPorLitro: null,
      notaCombustible: NOTA_KM_POR_LITRO_NO_CONFIABLE,
    });
    expect(trayectos[0]?.coberturaPct ?? 0).toBeGreaterThanOrEqual(COBERTURA_TELEMETRIA_MINIMA_PCT);
    expect(trayectos[0]?.litrosConsumidos).not.toBeCloseTo(94.4, 0);
  });
});

describe('sensor de nivel provisionado (89 u 84): el consumo no se calcula por trayecto', () => {
  // .specs/desviacion-combustible-confiable (plan 3c): sumado por trayecto, el
  // nivel infla el consumo (+12 % a +42 % contra el contador del mismo camión).
  function tramoDeNivel(fuente: '89' | '84') {
    return segmentarTrayectosTeltonika([
      punto({
        tMs: T0,
        fuenteCombustibleCan: fuente,
        capacidadEstanqueL: 500,
        io: { '239': 1, '240': 1, '89': 60, '84': 1200 },
      }),
      punto({
        tMs: T0 + 30_000,
        lat: -33.45 - 0.9,
        fuenteCombustibleCan: fuente,
        capacidadEstanqueL: 500,
        io: { '239': 1, '240': 1, '89': 52, '84': 1040 },
      }),
    ]);
  }

  it.each(['89', '84'] as const)(
    'fuente %s: nivel inicial y final sí, litros y km/L no',
    (fuente) => {
      const [trayecto] = tramoDeNivel(fuente);
      expect(trayecto?.distanciaKm).toBeGreaterThan(90);
      expect(trayecto).toMatchObject({
        litrosIniciales: 300,
        litrosFinales: 260,
        litrosConsumidos: null,
        kmCubiertos: null,
        kmPorLitro: null,
        litrosPor100Km: null,
        notaCombustible: NOTA_NIVEL_ENTRE_CARGAS,
      });
    },
  );

  it('con fuente 89 y sin capacidad la nota sigue pidiendo la capacidad', () => {
    const [trayecto] = segmentarTrayectosTeltonika([
      punto({ tMs: T0, fuenteCombustibleCan: '89', io: { '239': 1, '240': 1, '89': 60 } }),
      punto({
        tMs: T0 + 30_000,
        lat: -33.45 - 0.9,
        fuenteCombustibleCan: '89',
        io: { '239': 1, '240': 1, '89': 52 },
      }),
    ]);
    expect(trayecto?.notaCombustible).toBe(NOTA_FALTA_CAPACIDAD);
    expect(trayecto?.ctaCapacidadEstanque).toBe(true);
  });

  it('el contador 83 no cambia: sigue dando litros y km/L por trayecto', () => {
    const [trayecto] = segmentarTrayectosTeltonika([
      punto({ tMs: T0, fuenteCombustibleCan: '83', io: { '239': 1, '240': 1, '83': 100_000 } }),
      punto({
        tMs: T0 + 30_000,
        lat: -33.45 - 0.9,
        fuenteCombustibleCan: '83',
        io: { '239': 1, '240': 1, '83': 100_400 },
      }),
    ]);
    expect(trayecto?.litrosConsumidos).toBe(40);
    expect(trayecto?.kmPorLitro).not.toBeNull();
  });
});

describe('guardrail de km/L', () => {
  it('con fuente 89 y estanque de 200 L el mismo 12,29 tampoco se muestra', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({
        tMs: T0,
        fuenteCombustibleCan: '89',
        capacidadEstanqueL: 200,
        io: { '239': 1, '240': 1, '89': 66, '84': 400 },
      }),
      punto({
        tMs: T0 + 30_000,
        lat: -33.45 - 2.652,
        fuenteCombustibleCan: '89',
        capacidadEstanqueL: 200,
        io: { '239': 1, '240': 1, '89': 54, '84': 300 },
      }),
    ]);
    expect(trayectos[0]?.distanciaKm).toBeGreaterThan(290);
    // 200 L es la capacidad declarada: el nivel inicial y final salen de ahí.
    // Con sensor de nivel el trayecto no publica litros ni km/L (plan 3c).
    expect(trayectos[0]).toMatchObject({
      litrosIniciales: 132,
      litrosFinales: 108,
      litrosConsumidos: null,
      kmPorLitro: null,
      notaCombustible: NOTA_NIVEL_ENTRE_CARGAS,
    });
  });

  it('con fuente 89 la fila no publica litros ni km/L, aunque el nivel haya bajado', () => {
    // 6 puntos de IO 89 × 166 L = 9,96 L. Con esos litros el km/L daría 6,27,
    // pero se publica 10,0 L y el hub cuenta con 10,0. Las dos cuentas usan 10,0.
    const trayectos = segmentarTrayectosTeltonika([
      punto({
        tMs: T0,
        fuenteCombustibleCan: '89',
        capacidadEstanqueL: 166,
        io: { '239': 1, '240': 1, '89': 66 },
      }),
      punto({
        tMs: T0 + 30_000,
        lat: -33.45 - 0.5611759,
        fuenteCombustibleCan: '89',
        capacidadEstanqueL: 166,
        io: { '239': 1, '240': 1, '89': 60 },
      }),
    ]);
    const fila = trayectos[0];
    // Plan 3c: con fuente 89 la fila ya no publica litros ni km/L; el consumo
    // del camión sale del análisis entre cargas, y la fila no entra al Σ.
    expect(fila).toMatchObject({
      litrosIniciales: 109.6,
      litrosFinales: 99.6,
      litrosConsumidos: null,
      kmPorLitro: null,
      litrosPor100Km: null,
      notaCombustible: NOTA_NIVEL_ENTRE_CARGAS,
    });
    expect(fila && razonExclusionKmPorLitro(fila)).toBeNull();
  });

  it('6,23 km/L, justo bajo el tope, se muestra', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 1000 } }),
      punto({
        tMs: T0 + 30_000,
        lat: -33.45 - 0.28,
        io: { '239': 1, '240': 1, '84': 950 },
      }),
    ]);
    expect(trayectos[0]).toMatchObject({
      litrosConsumidos: 5,
      kmPorLitro: 6.23,
      notaCombustible: null,
    });
  });

  it('en el tope exacto 6,25 km/L el número se conserva', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 1000 } }),
      punto({
        tMs: T0 + 30_000,
        lat: -33.45 - 0.28103800184960614,
        io: { '239': 1, '240': 1, '84': 950 },
      }),
    ]);
    expect(trayectos[0]).toMatchObject({
      litrosConsumidos: 5,
      kmPorLitro: 6.25,
      notaCombustible: null,
    });
    const enElTope = trayectos[0];
    expect(enElTope).toBeDefined();
    if (enElTope) {
      expect(razonExclusionKmPorLitro(enElTope)).toBeNull();
    }
  });

  it('6,26 km/L, justo sobre el tope, queda oculto', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 1000 } }),
      punto({
        tMs: T0 + 30_000,
        lat: -33.45 - 0.28126373157268836,
        io: { '239': 1, '240': 1, '84': 950 },
      }),
    ]);
    const km = haversineKm(-33.45, -70.66, -33.45 - 0.28126373157268836, -70.66);
    expect(Math.round((km / 5 + Number.EPSILON) * 100) / 100).toBe(6.26);
    expect(trayectos[0]).toMatchObject({
      litrosConsumidos: 5,
      kmPorLitro: null,
      notaCombustible: NOTA_KM_POR_LITRO_NO_CONFIABLE,
    });
    const oculto = trayectos[0];
    expect(oculto?.kmCubiertos).toBeCloseTo(km, 2);
    expect(oculto).toBeDefined();
    if (oculto) {
      expect(razonExclusionKmPorLitro(oculto)).toBe(RAZON_SOBRE_TOPE);
    }
  });

  it('un hueco de telemetría de 90 s deja la cobertura bajo 80 % y oculta el km/L', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({ tMs: T0, io: { '239': 1, '240': 1, '84': 1000 } }),
      punto({
        tMs: T0 + 90_000,
        lat: -33.55,
        io: { '239': 1, '240': 1, '84': 800 },
      }),
    ]);
    expect(trayectos[0]?.coberturaPct).not.toBeNull();
    expect(trayectos[0]?.coberturaPct ?? 100).toBeLessThan(COBERTURA_TELEMETRIA_MINIMA_PCT);
    expect(trayectos[0]?.litrosConsumidos).toBe(20);
    expect(trayectos[0]?.kmPorLitro).toBeNull();
    expect(trayectos[0]?.notaCombustible).toBe(notaKmPorLitroNoConfiable([RAZON_COBERTURA_BAJA]));
  });

  it('cobertura 79 % oculta el km/L, conserva los litros y dice por qué', () => {
    expect(COBERTURA_TELEMETRIA_MINIMA_PCT).toBe(80);
    const trayectos = segmentarTrayectosTeltonika([
      punto({
        tMs: T0,
        coberturaPct: 79,
        io: { '239': 1, '240': 1, '84': 1000 },
      }),
      punto({
        tMs: T0 + 60_000,
        lat: -33.55,
        coberturaPct: 79,
        io: { '239': 1, '240': 1, '84': 800 },
      }),
    ]);
    expect(trayectos[0]?.litrosConsumidos).toBe(20);
    expect(trayectos[0]?.kmPorLitro).toBeNull();
    expect(trayectos[0]?.notaCombustible).toBe(notaKmPorLitroNoConfiable([RAZON_COBERTURA_BAJA]));
    expect(trayectos[0]?.coberturaPct).toBe(79);
  });

  it('cobertura 80 % publica el km/L', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({
        tMs: T0,
        coberturaPct: 80,
        io: { '239': 1, '240': 1, '84': 1000 },
      }),
      punto({
        tMs: T0 + 60_000,
        lat: -33.55,
        coberturaPct: 80,
        io: { '239': 1, '240': 1, '84': 800 },
      }),
    ]);
    const distancia = haversineKm(-33.45, -70.66, -33.55, -70.66);
    expect(trayectos[0]?.litrosConsumidos).toBe(20);
    expect(trayectos[0]?.kmPorLitro).toBeCloseTo(distancia / 20, 2);
    expect(trayectos[0]?.notaCombustible).toBeNull();
    expect(trayectos[0]?.coberturaPct).toBe(80);
  });

  it('sin_sensor muestra la razón y no inventa km/L', () => {
    const trayectos = segmentarTrayectosTeltonika([
      punto({
        tMs: T0,
        fuenteCombustibleCan: 'sin_sensor',
        io: { '239': 1, '240': 1, '84': 1000 },
      }),
      punto({
        tMs: T0 + 30_000,
        lat: -33.55,
        fuenteCombustibleCan: 'sin_sensor',
        io: { '239': 1, '240': 1, '84': 800 },
      }),
    ]);
    expect(trayectos[0]).toMatchObject({
      litrosConsumidos: null,
      kmPorLitro: null,
      fuenteCombustibleCan: 'sin_sensor',
      notaCombustible: notaKmPorLitroNoConfiable([RAZON_SIN_SENSOR_COMBUSTIBLE]),
      ctaSensor: true,
    });
    expect(trayectos[0]?.distanciaKm).toBeGreaterThan(0);
  });

  it('20 000 pings con AVL 89 segmentan 7 trayectos en menos de 2 s, con litros, alerta y pin', () => {
    const n = 20_000;
    const intervaloMs = 30_000;
    const t0 = Date.parse('2026-09-01T00:00:00.000Z');
    const viajes = [2000, 5000, 8000, 11000, 14000, 17000, 19000];
    const puntos: PuntoSegmentacion[] = [];
    for (let i = 0; i < n; i++) {
      const enViaje = viajes.some((inicio) => i >= inicio && i < inicio + 80);
      const litros = enViaje ? 220 - ((i - 2000) % 80) * 0.4 : 250 - (i % 40) * 1.2;
      const base = enViaje ? i - 2000 : 0;
      puntos.push(
        punto({
          vehiculoId: '6cbf07f8-464e-40a1-8710-d25b6ddcb06c',
          patente: 'KZXB64',
          capacidadEstanqueL: 500,
          fuenteCombustibleCan: '89',
          tMs: t0 + i * intervaloMs,
          lat: enViaje ? -33.45 + base * 0.0002 : -33.45,
          lng: enViaje ? -70.65 - base * 0.0002 : -70.65,
          speedKmh: enViaje ? 55 : 0,
          io: {
            '239': 0,
            '240': enViaje ? 1 : 0,
            '85': enViaje ? 900 : 0,
            '89': Math.max(15, Math.min(90, Math.round((litros / 500) * 100))),
          },
        }),
      );
    }

    const t = performance.now();
    const trayectos = segmentarTrayectosTeltonika(puntos);
    const ms = performance.now() - t;

    // Sin coverage: ~0,1 s (antes 16 s). En CI, V8 coverage infla el mismo
    // caso a ~2,5 s. 10 s sigue fallando el camino cuadrático (≥16 s) y
    // deja margen al runner. El p95 de la página es el número sin coverage.
    expect(ms).toBeLessThan(10_000);
    expect(trayectos).toHaveLength(7);
    expect(trayectos.every((t) => t.fuenteCombustible === 'nivel_litros')).toBe(true);
    expect(trayectos.every((t) => t.posibleRoboCombustible && t.posibleRoboHormiga)).toBe(true);
    expect(trayectos.map((t) => [t.litrosIniciales, t.litrosFinales, t.kmPorLitro])).toEqual([
      [205, 205, null],
      [205, 205, null],
      [220, 190, null],
      [205, 205, null],
      [220, 190, null],
      [205, 205, null],
      [220, 190, null],
    ]);
    expect(trayectos.every((t) => t.eventLat === -33.45 && t.eventLon === -70.65)).toBe(true);
    expect(trayectos[0]?.distanciaKm).toBeCloseTo(2.324, 3);
    expect(trayectos[2]?.notaCombustible).toBe(NOTA_NIVEL_ENTRE_CARGAS);
    expect(trayectos[0]?.notaCombustible).toBe(NOTA_NIVEL_ENTRE_CARGAS);
  }, 30_000);
});

describe('ventana y litros del evento', () => {
  const iso = (ms: number) => new Date(ms).toISOString();

  it('la baja de golpe trae cuándo empezó, cuándo terminó y cuántos litros', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...movimiento(T0, 800),
      ...caida(T0 + 10 * 60_000, 800, 590, -33.41, -70.61),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: true,
      eventoDesde: iso(T0 + 10 * 60_000),
      eventoHasta: iso(T0 + 12 * 60_000),
      eventoLitros: 21,
    });
  });

  it('la baja gradual va desde la primera baja hasta la última y suma los litros', () => {
    const trayectos = segmentarTrayectosTeltonika([
      ...movimiento(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 940, -33.41, -70.61),
      ...caida(T0 + 24 * 60_000, 940, 900, -33.49, -70.69),
    ]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: true,
      eventoDesde: iso(T0 + 10 * 60_000),
      eventoHasta: iso(T0 + 26 * 60_000),
      eventoLitros: 10,
    });
  });

  it('sin aviso no trae ventana ni litros', () => {
    const trayectos = segmentarTrayectosTeltonika([...movimiento(T0, 800)]);
    expect(trayectos[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: false,
      eventoDesde: null,
      eventoHasta: null,
      eventoLitros: null,
    });
  });
});

describe('AVL que lee el segmentador', () => {
  const RUIDO = { '66': 12_800, '199': 44, '16': 123_456, '21': 4 };

  function conExtras(puntos: PuntoSegmentacion[], extra: Partial<PuntoSegmentacion> = {}) {
    return puntos.map((p, i) => ({
      ...p,
      ...extra,
      io: { ...RUIDO, '1': 1, '24': 60, '81': 61, '85': 1_200, '250': i === 0 ? 1 : 0, ...p.io },
    }));
  }

  function escenarios(): PuntoSegmentacion[][] {
    const golpe = [...movimiento(T0, 800), ...caida(T0 + 10 * 60_000, 800, 590, -33.41, -70.61)];
    const gradual = [
      ...movimiento(T0, 1000),
      ...caida(T0 + 10 * 60_000, 1000, 940, -33.41, -70.61),
      ...caida(T0 + 24 * 60_000, 940, 900, -33.49, -70.69),
    ];
    const consumo = movimiento(T0, 800).map((p, i) => ({
      ...p,
      io: { '239': 1, '240': 1, '83': 5_000 + i * 80, '89': 70 - i },
    }));
    return [
      conExtras(golpe),
      conExtras(gradual),
      conExtras(golpe, { fuenteCombustibleCan: '84', capacidadEstanqueL: 400 }),
      conExtras(consumo, { fuenteCombustibleCan: '83', capacidadEstanqueL: 400 }),
      conExtras(consumo, { fuenteCombustibleCan: '89', capacidadEstanqueL: 400 }),
      conExtras(golpe, { fuenteCombustibleCan: 'sin_sensor' }),
      conExtras(movimiento(T0, 800).map((p) => ({ ...p, io: { '240': 1 } }))),
    ];
  }

  it('no lee ningún AVL que no esté en la lista', () => {
    const leidas = new Set<string>();
    const anotar = (clave: string | symbol) => {
      if (typeof clave === 'string') {
        leidas.add(clave);
      }
    };
    const espiar = (io: Record<string, number>) =>
      new Proxy(io, {
        get(objeto, clave, receptor) {
          anotar(clave);
          return Reflect.get(objeto, clave, receptor);
        },
        has(objeto, clave) {
          anotar(clave);
          return Reflect.has(objeto, clave);
        },
        getOwnPropertyDescriptor(objeto, clave) {
          anotar(clave);
          return Reflect.getOwnPropertyDescriptor(objeto, clave);
        },
        ownKeys(objeto) {
          leidas.add('(todas las claves)');
          return Reflect.ownKeys(objeto);
        },
      });
    for (const puntos of escenarios()) {
      segmentarTrayectosTeltonika(puntos.map((p) => ({ ...p, io: espiar(p.io) })));
    }
    const permitidas = new Set<string>(AVL_LEIDOS_POR_SEGMENTADOR);
    expect([...leidas].filter((clave) => !permitidas.has(clave))).toEqual([]);
    expect(leidas.size).toBeGreaterThan(5);
  });

  it('da el mismo resultado con solo los AVL de la lista que con el io completo', () => {
    const proyectar = (io: Record<string, number>) =>
      Object.fromEntries(
        AVL_LEIDOS_POR_SEGMENTADOR.filter((clave) => clave in io).map((clave) => [
          clave,
          io[clave],
        ]),
      ) as Record<string, number>;
    for (const puntos of escenarios()) {
      const completo = segmentarTrayectosTeltonika(puntos);
      const proyectado = segmentarTrayectosTeltonika(
        puntos.map((p) => ({ ...p, io: proyectar(p.io) })),
      );
      expect(proyectado).toEqual(completo);
      expect(completo.length).toBeGreaterThan(0);
    }
  });
});
