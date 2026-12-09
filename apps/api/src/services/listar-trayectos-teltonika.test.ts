import type { Logger } from '@booster-ai/logger';
import { type DeteccionFuente, analisisCombustibleSchema } from '@booster-ai/shared-schemas';
import { describe, expect, it, vi } from 'vitest';
import { armarAnalisisCombustible } from './analisis-combustible.js';
import {
  FILAS_POR_TANDA,
  MAX_PUNTOS_POR_VEHICULO,
  ioNumerico,
  leerTrayectosDeLaFlota,
  listarTrayectosTeltonika,
  repartirPresupuesto,
} from './listar-trayectos-teltonika.js';

/** El análisis guardado de un camión con lo que manda su equipo (`fuente-combustible-por-datos`). */
function analisisCon(fuente: DeteccionFuente['fuente']) {
  const contador = fuente === 'contador_y_nivel' || fuente === 'contador';
  const nivel = fuente === 'contador_y_nivel' || fuente === 'nivel';
  const ahora = new Date('2026-09-08T00:00:00.000Z');
  return armarAnalisisCombustible({
    puntos: [],
    capacidadDeclaradaL: null,
    fuenteCombustibleCan: 'sin_sensor',
    deteccion: {
      fuente,
      lecturas_recientes: 500,
      en_movimiento: true,
      dejo_de_enviar_en: null,
      contador: {
        detectado: contador,
        porcentaje_recientes: contador ? 100 : 0,
        ultima_lectura_en: contador ? ahora.toISOString() : null,
        avance_l: contador ? 500 : null,
      },
      nivel: {
        detectado: nivel,
        porcentaje_recientes: nivel ? 100 : 0,
        ultima_lectura_en: nivel ? ahora.toISOString() : null,
        valores_distintos: nivel ? 80 : 0,
      },
    },
    cargas: [],
    desde: new Date('2026-08-09T00:00:00.000Z'),
    hasta: ahora,
    ahora,
  });
}

const EMPRESA = '22222222-2222-4222-8222-222222222222';
const VEHICULO = '11111111-1111-4111-8111-111111111111';

const noop = (): void => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: vi.fn(),
  error: noop,
  fatal: noop,
  child: () => logger,
} as never as Logger;

function cadena(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.from = vi.fn(self);
  chain.leftJoin = vi.fn(self);
  chain.where = vi.fn(self);
  chain.orderBy = vi.fn(self);
  chain.limit = vi.fn(async () => rows);
  chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve, reject);
  return chain;
}

function makeDb(
  vehiculos: unknown[],
  puntos: unknown[],
  umbrales: unknown[] = [{ umbralRoboGolpeL: null, umbralRoboHormigaL: null }],
) {
  let llamadas = 0;
  return {
    llamadas: () => llamadas,
    db: {
      select: vi.fn(() => {
        llamadas += 1;
        if (llamadas === 1) {
          return cadena(vehiculos);
        }
        if (llamadas === 2 && vehiculos.length > 0) {
          return cadena(umbrales);
        }
        return cadena(puntos);
      }),
    } as never,
  };
}

const desde = new Date('2026-09-01T00:00:00.000Z');
const hasta = new Date('2026-09-08T00:00:00.000Z');

describe('listarTrayectosTeltonika', () => {
  it('sin vehículos Teltonika devuelve vacío y CTA, sin leer puntos', async () => {
    const db = makeDb([], []);
    const lista = await listarTrayectosTeltonika({
      db: db.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
    });
    expect(lista.cta).toBe('vincular_teltonika');
    expect(lista.trayectos).toEqual([]);
    expect(lista.vehiculosTeltonika).toBe(0);
    expect(db.llamadas()).toBe(1);
  });

  it('pagina los trayectos más recientes y marca truncado si el tope se pasa', async () => {
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const puntos = [0, 1, 2, 3].map((i) => ({
      vehicleId: VEHICULO,
      timestampDevice: new Date(t0 + i * 60_000),
      latitude: String(-33.45 - i * 0.01),
      longitude: '-70.66',
      speedKmh: 40,
      ioData: { '239': 1, '240': 1 },
    }));
    const db = makeDb(
      [{ id: VEHICULO, plate: 'ABCD12', empresaId: EMPRESA }],
      // El servicio pide los más recientes primero; el mock devuelve este orden.
      [...puntos].reverse(),
    );
    const lista = await listarTrayectosTeltonika({
      db: db.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 1,
      maxPuntos: 3,
      combustible: 'sin_dato',
    });
    expect(lista.truncado).toBe(true);
    expect(lista.total).toBe(1);
    expect(lista.totalSinCombustible).toBe(1);
    expect(lista.totalConCombustible).toBe(0);
    expect(lista.trayectos).toHaveLength(1);
    expect(lista.trayectos[0]?.patente).toBe('ABCD12');
    expect(lista.trayectos[0]?.empresaId).toBe(EMPRESA);
    expect(lista.cta).toBeNull();
  });

  it('una caída de golpe ya no llega como aviso al cliente (D1: solo lo confirmado por balance)', async () => {
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const db = makeDb(
      [{ id: VEHICULO, plate: 'ABCD12', empresaId: EMPRESA }],
      [
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0 + 12 * 60_000),
          latitude: '-33.46',
          longitude: '-70.66',
          speedKmh: 0,
          ioData: { '239': 1, '240': 0, '84': 500 },
        },
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0 + 60_000),
          latitude: '-33.47',
          longitude: '-70.66',
          speedKmh: 40,
          ioData: { '239': 1, '240': 1, '84': 800 },
        },
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0 + 10 * 60_000),
          latitude: '-33.46',
          longitude: '-70.66',
          speedKmh: 0,
          ioData: { '239': 1, '240': 0, '84': 800 },
        },
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0),
          latitude: '-33.45',
          longitude: '-70.66',
          speedKmh: 40,
          ioData: { '239': 1, '240': 1, '84': 800 },
        },
      ],
    );
    const lista = await listarTrayectosTeltonika({
      db: db.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
    });
    expect(lista.trayectos[0]?.posibleRoboCombustible).toBe(false);
    expect(lista.trayectos[0]?.posibleRoboHormiga).toBe(false);
    expect(lista.trayectos[0]?.eventLat).toBeNull();
    expect(lista.trayectos[0]?.eventoLitros).toBeNull();
  });

  it('avisa si io_data no es un objeto y no inventa litros', async () => {
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const db = makeDb(
      [{ id: VEHICULO, plate: 'ABCD12', empresaId: EMPRESA }],
      [
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0 + 120_000),
          latitude: '-33.47',
          longitude: '-70.66',
          speedKmh: 30,
          ioData: { '239': 1, '240': 1 },
        },
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0 + 60_000),
          latitude: '-33.46',
          longitude: '-70.66',
          speedKmh: 30,
          ioData: ['no-es-objeto'],
        },
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0),
          latitude: '-33.45',
          longitude: '-70.66',
          speedKmh: 30,
          ioData: { '239': 1, '240': 1 },
        },
      ],
    );
    const warn = vi.fn();
    const lista = await listarTrayectosTeltonika({
      db: db.db,
      logger: { ...logger, warn } as Logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
      combustible: 'sin_dato',
    });
    expect(warn).toHaveBeenCalledOnce();
    expect(lista.trayectos[0]?.litrosIniciales).toBeNull();
    expect(lista.trayectos[0]?.posibleRoboCombustible).toBe(false);
    expect(lista.trayectos[0]?.posibleRoboHormiga).toBe(false);
  });

  it('separa los trayectos con dato de combustible de los sin dato y resume cada vehículo', async () => {
    const OTRO = '33333333-3333-4333-8333-333333333333';
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const puntos = [
      {
        vehicleId: OTRO,
        timestampDevice: new Date(t0 + 3 * 60_000),
        latitude: '-33.50',
        longitude: '-70.66',
        speedKmh: 40,
        ioData: { '239': 1, '240': 1 },
      },
      {
        vehicleId: OTRO,
        timestampDevice: new Date(t0 + 2 * 60_000),
        latitude: '-33.49',
        longitude: '-70.66',
        speedKmh: 40,
        ioData: { '239': 1, '240': 1 },
      },
      {
        vehicleId: VEHICULO,
        timestampDevice: new Date(t0 + 30_000),
        latitude: '-33.56',
        longitude: '-70.66',
        speedKmh: 40,
        ioData: { '239': 0, '240': 1, '85': 1200, '83': 581_570, '89': 58 },
      },
      {
        vehicleId: VEHICULO,
        timestampDevice: new Date(t0),
        latitude: '-33.45',
        longitude: '-70.66',
        speedKmh: 40,
        ioData: { '239': 0, '240': 1, '85': 1100, '83': 581_520, '89': 60 },
      },
    ];
    const vehiculos = [
      { id: VEHICULO, plate: 'RCPC20', empresaId: EMPRESA },
      { id: OTRO, plate: 'KZBB26', empresaId: EMPRESA },
    ];

    const conDato = await listarTrayectosTeltonika({
      db: makeDb(vehiculos, puntos).db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
    });
    expect(conDato).toMatchObject({
      combustible: 'con_dato',
      total: 1,
      totalConCombustible: 1,
      totalSinCombustible: 1,
      vehiculos: [
        { vehiculoId: OTRO, patente: 'KZBB26', combustible: 'sin_sensor' },
        { vehiculoId: VEHICULO, patente: 'RCPC20', combustible: 'consumo_can' },
      ],
    });
    expect(conDato.trayectos).toHaveLength(1);
    expect(conDato.trayectos[0]).toMatchObject({
      patente: 'RCPC20',
      fuenteCombustible: 'consumo_can',
      litrosConsumidos: 5,
      nivelPctInicial: 60,
      nivelPctFinal: 58,
    });
    expect(conDato.trayectos[0]?.kmPorLitro).toBeGreaterThan(0);

    const sinDato = await listarTrayectosTeltonika({
      db: makeDb(vehiculos, puntos).db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
      combustible: 'sin_dato',
    });
    expect(sinDato.combustible).toBe('sin_dato');
    expect(sinDato.total).toBe(1);
    expect(sinDato.trayectos.map((t) => t.patente)).toEqual(['KZBB26']);
    expect(sinDato.trayectos[0]?.fuenteCombustible).toBeNull();
  });

  it('no emite el aviso si el trayecto es corto o el AVL 89 está bajo 14 %', async () => {
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const vehiculo = [{ id: VEHICULO, plate: 'JLKT54', empresaId: EMPRESA }];
    const corto = makeDb(vehiculo, [
      {
        vehicleId: VEHICULO,
        timestampDevice: new Date(t0 + 12 * 60_000),
        latitude: '-30.3078',
        longitude: '-71.5117',
        speedKmh: 0,
        ioData: { '239': 0, '240': 0, '84': 600, '89': 30 },
      },
      {
        vehicleId: VEHICULO,
        timestampDevice: new Date(t0 + 10 * 60_000),
        latitude: '-30.3078',
        longitude: '-71.5117',
        speedKmh: 0,
        ioData: { '239': 0, '240': 0, '84': 800, '89': 40 },
      },
      {
        vehicleId: VEHICULO,
        timestampDevice: new Date(t0 + 60_000),
        latitude: '-33.451',
        longitude: '-70.66',
        speedKmh: 40,
        ioData: { '239': 1, '240': 1, '84': 800, '89': 40 },
      },
      {
        vehicleId: VEHICULO,
        timestampDevice: new Date(t0),
        latitude: '-33.45',
        longitude: '-70.66',
        speedKmh: 40,
        ioData: { '239': 1, '240': 1, '84': 800, '89': 40 },
      },
    ]);
    const sinBadgeCorto = await listarTrayectosTeltonika({
      db: corto.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
    });
    expect(sinBadgeCorto.trayectos[0]?.distanciaKm).toBeLessThan(1);
    expect(sinBadgeCorto.trayectos[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: false,
      eventLat: null,
      eventLon: null,
    });

    const tanqueBajo = makeDb(vehiculo, [
      {
        vehicleId: VEHICULO,
        timestampDevice: new Date(t0 + 12 * 60_000),
        latitude: '-30.3078',
        longitude: '-71.5117',
        speedKmh: 0,
        ioData: { '239': 0, '240': 0, '84': 1600, '89': 8 },
      },
      {
        vehicleId: VEHICULO,
        timestampDevice: new Date(t0 + 10 * 60_000),
        latitude: '-30.3078',
        longitude: '-71.5117',
        speedKmh: 0,
        ioData: { '239': 0, '240': 0, '84': 2000, '89': 10 },
      },
      {
        vehicleId: VEHICULO,
        timestampDevice: new Date(t0 + 60_000),
        latitude: '-33.47',
        longitude: '-70.66',
        speedKmh: 40,
        ioData: { '239': 1, '240': 1, '84': 2000, '89': 10 },
      },
      {
        vehicleId: VEHICULO,
        timestampDevice: new Date(t0),
        latitude: '-33.45',
        longitude: '-70.66',
        speedKmh: 40,
        ioData: { '239': 1, '240': 1, '84': 2000, '89': 10 },
      },
    ]);
    const sinBadgeBajo = await listarTrayectosTeltonika({
      db: tanqueBajo.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
    });
    expect(sinBadgeBajo.trayectos[0]?.distanciaKm).toBeGreaterThanOrEqual(1);
    expect(sinBadgeBajo.trayectos[0]).toMatchObject({
      posibleRoboCombustible: false,
      posibleRoboHormiga: false,
      eventLat: null,
      eventLon: null,
    });
  });

  it('sin vehículos devuelve los totales en cero y el resumen vacío', async () => {
    const lista = await listarTrayectosTeltonika({
      db: makeDb([], []).db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
      combustible: 'sin_dato',
    });
    expect(lista).toMatchObject({
      combustible: 'sin_dato',
      total: 0,
      totalConCombustible: 0,
      totalSinCombustible: 0,
      vehiculos: [],
      resumenVehiculo: null,
    });
  });

  it('vehiculoId deja solo ese vehículo y arma el resumen sin inventar km/L', async () => {
    const otro = '33333333-3333-4333-8333-333333333333';
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const punto = (vehicleId: string, offsetMin: number) => ({
      vehicleId,
      timestampDevice: new Date(t0 + offsetMin * 60_000),
      latitude: String(-33.45 - offsetMin * 0.01),
      longitude: '-70.66',
      speedKmh: 40,
      ioData: { '239': 1, '240': 1 },
    });
    const db = makeDb(
      [
        { id: VEHICULO, plate: 'ABCD12', empresaId: EMPRESA },
        { id: otro, plate: 'ZZZZ99', empresaId: EMPRESA },
      ],
      [punto(VEHICULO, 0), punto(VEHICULO, 1), punto(otro, 0), punto(otro, 1)],
    );
    const lista = await listarTrayectosTeltonika({
      db: db.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
      combustible: 'sin_dato',
      vehiculoId: VEHICULO,
    });
    expect(lista.trayectos.map((t) => t.patente)).toEqual(['ABCD12']);
    expect(lista.resumenVehiculo?.recientes.map((t) => t.patente)).toEqual(['ABCD12']);
    expect(lista.resumenVehiculo?.kmPorLitro).toBeNull();
    expect(lista.resumenVehiculo?.kmRecientes).toBeGreaterThan(0);
    expect(lista.cta).toBeNull();
  });

  it('detalleId mete en la página un trayecto que el page size habría cortado', async () => {
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const punto = (offsetMin: number) => ({
      vehicleId: VEHICULO,
      timestampDevice: new Date(t0 + offsetMin * 60_000),
      latitude: String(-33.45 - offsetMin * 0.01),
      longitude: '-70.66',
      speedKmh: 40,
      ioData: { '239': 1, '240': 1 },
    });
    const db = makeDb(
      [{ id: VEHICULO, plate: 'ABCD12', empresaId: EMPRESA }],
      [punto(0), punto(1), punto(40), punto(41)],
    );
    const idViejo = `${VEHICULO}:${new Date(t0).toISOString()}`;
    const lista = await listarTrayectosTeltonika({
      db: db.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 1,
      combustible: 'sin_dato',
      vehiculoId: VEHICULO,
      detalleId: idViejo,
    });
    expect(lista.total).toBe(2);
    expect(lista.trayectos.map((t) => t.id)).toContain(idViejo);
    expect(lista.trayectos[0]?.id).not.toBe(lista.trayectos[1]?.id);
  });

  it('sin combustible detectado no inventa litros aunque el IO traiga 84', async () => {
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const db = makeDb(
      [
        {
          id: VEHICULO,
          plate: 'JWTH77',
          empresaId: EMPRESA,
          analisis: analisisCon('ninguna'),
          capacidadEstanqueL: null,
        },
      ],
      [
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0),
          latitude: '-33.45',
          longitude: '-70.66',
          speedKmh: 40,
          ioData: { '239': 1, '240': 1, '89': 50, '84': 1000 },
        },
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0 + 60_000),
          latitude: '-33.55',
          longitude: '-70.66',
          speedKmh: 40,
          ioData: { '239': 1, '240': 1, '89': 40, '84': 800 },
        },
      ],
    );
    const lista = await listarTrayectosTeltonika({
      db: db.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
      combustible: 'sin_dato',
    });
    expect(lista.trayectos[0]).toMatchObject({
      patente: 'JWTH77',
      litrosConsumidos: null,
      kmPorLitro: null,
      fuenteCombustible: null,
    });
    expect(lista.trayectos[0]?.distanciaKm).toBeGreaterThan(0);
    expect(lista.vehiculos[0]?.combustible).toBe('sin_sensor');
  });

  it('con contador detectado lee el 83, aunque el camión esté configurado en otra fuente', async () => {
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const db = makeDb(
      [
        {
          id: VEHICULO,
          plate: 'KFKW23',
          empresaId: EMPRESA,
          analisis: analisisCon('contador_y_nivel'),
          capacidadEstanqueL: 560,
        },
      ],
      [
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0 + 60_000),
          latitude: '-33.55',
          longitude: '-70.66',
          speedKmh: 40,
          ioData: { '239': 1, '240': 1, '83': 144100, '89': 50 },
        },
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0),
          latitude: '-33.45',
          longitude: '-70.66',
          speedKmh: 40,
          ioData: { '239': 1, '240': 1, '83': 144000, '89': 51 },
        },
      ],
    );
    const lista = await listarTrayectosTeltonika({
      db: db.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
    });
    expect(lista.trayectos[0]).toMatchObject({
      patente: 'KFKW23',
      fuenteCombustible: 'consumo_can',
    });
    expect(lista.vehiculos[0]?.combustible).toBe('consumo_can');
  });

  it('valida el análisis guardado una vez por vehículo, no por punto (.specs/ficha-vehiculo-lectura-rapida, SC1)', async () => {
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const validar = vi.spyOn(analisisCombustibleSchema, 'safeParse');
    async function validacionesCon(cantidad: number) {
      const db = makeDb(
        [
          {
            id: VEHICULO,
            plate: 'KFKW23',
            empresaId: EMPRESA,
            analisis: analisisCon('contador_y_nivel'),
            capacidadEstanqueL: 560,
          },
        ],
        Array.from({ length: cantidad }, (_, i) => ({
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0 + (cantidad - i) * 30_000),
          latitude: '-33.45',
          longitude: '-70.66',
          speedKmh: 40,
          ioData: { '239': 1, '240': 1, '83': 144000 + (cantidad - i) * 10, '89': 50 },
        })),
      );
      validar.mockClear();
      const lectura = await leerTrayectosDeLaFlota({
        db: db.db,
        logger,
        empresaId: EMPRESA,
        desde,
        hasta,
      });
      expect(lectura.puntosLeidos).toBe(cantidad);
      return validar.mock.calls.length;
    }
    try {
      const conDos = await validacionesCon(2);
      const conDoscientos = await validacionesCon(200);
      expect(conDoscientos).toBe(conDos);
      expect(conDos).toBeLessThanOrEqual(2);
    } finally {
      validar.mockRestore();
    }
  });

  it('sin análisis guardado no hay fuente: no inventa litros', async () => {
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const db = makeDb(
      [
        {
          id: VEHICULO,
          plate: 'NUEV01',
          empresaId: EMPRESA,
          analisis: null,
          capacidadEstanqueL: 560,
        },
      ],
      [
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0 + 60_000),
          latitude: '-33.55',
          longitude: '-70.66',
          speedKmh: 40,
          ioData: { '239': 1, '240': 1, '83': 144100 },
        },
        {
          vehicleId: VEHICULO,
          timestampDevice: new Date(t0),
          latitude: '-33.45',
          longitude: '-70.66',
          speedKmh: 40,
          ioData: { '239': 1, '240': 1, '83': 144000 },
        },
      ],
    );
    const lista = await listarTrayectosTeltonika({
      db: db.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
      combustible: 'sin_dato',
    });
    expect(lista.trayectos[0]).toMatchObject({ litrosConsumidos: null, fuenteCombustible: null });
  });

  function puntosNivel(t0: number) {
    return [
      {
        vehicleId: VEHICULO,
        timestampDevice: new Date(t0),
        latitude: '-33.45',
        longitude: '-70.66',
        speedKmh: 40,
        ioData: { '239': 1, '240': 1, '89': 80, '84': 400 },
      },
      {
        vehicleId: VEHICULO,
        timestampDevice: new Date(t0 + 60_000),
        latitude: '-33.55',
        longitude: '-70.66',
        speedKmh: 40,
        ioData: { '239': 1, '240': 1, '89': 60, '84': 300 },
      },
    ];
  }
  const listar = (db: ReturnType<typeof makeDb>) =>
    listarTrayectosTeltonika({
      db: db.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      page: 1,
      pageSize: 20,
    });

  it('solo nivel y sin cargas: la capacidad declarada no da litros (.specs/combustible-claro)', async () => {
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const db = makeDb(
      [
        {
          id: VEHICULO,
          plate: 'JLKT54',
          empresaId: EMPRESA,
          analisis: analisisCon('nivel'),
          capacidadEstanqueL: 200,
        },
      ],
      puntosNivel(t0),
    );
    const lista = await listar(db);
    expect(lista.trayectos[0]).toMatchObject({
      patente: 'JLKT54',
      litrosIniciales: null,
      litrosFinales: null,
      litrosConsumidos: null,
      nivelPctInicial: 80,
      nivelPctFinal: 60,
      fuenteCombustible: 'nivel_porcentaje',
      notaCombustible: null,
    });
    expect(lista.vehiculos[0]?.combustible).toBe('nivel_porcentaje');
  });

  it('solo nivel calibrado con cargas: litros con la capacidad que implican las cargas, no el 84', async () => {
    const t0 = Date.parse('2026-09-02T12:00:00.000Z');
    const base = analisisCon('nivel');
    const calibrado = {
      ...base,
      calibracion: {
        ...base.calibracion,
        origen: 'cargas' as const,
        litros_por_punto: 5,
        capacidad_implicita_l: 500,
      },
    };
    const db = makeDb(
      [
        {
          id: VEHICULO,
          plate: 'JLKT54',
          empresaId: EMPRESA,
          analisis: calibrado,
          capacidadEstanqueL: 200,
        },
      ],
      puntosNivel(t0),
    );
    const lista = await listar(db);
    expect(lista.trayectos[0]).toMatchObject({
      patente: 'JLKT54',
      litrosIniciales: 400,
      litrosFinales: 300,
      litrosConsumidos: null,
      nivelPctInicial: 80,
      nivelPctFinal: 60,
      fuenteCombustible: 'nivel_litros',
    });
    expect(lista.vehiculos[0]?.combustible).toBe('nivel_litros');
  });
});

describe('repartirPresupuesto', () => {
  it('si todo cabe, cada vehículo lleva todos sus puntos', () => {
    const cuotas = repartirPresupuesto(
      new Map([
        ['a', 100],
        ['b', 300],
      ]),
      1_000,
    );
    expect(Object.fromEntries(cuotas)).toEqual({ a: 100, b: 300 });
  });

  it('si no cabe, reparte parejo y lo que un vehículo no usa pasa a los demás', () => {
    const cuotas = repartirPresupuesto(
      new Map([
        ['poco', 50],
        ['mucho', 5_000],
        ['medio', 400],
      ]),
      900,
    );
    expect(Object.fromEntries(cuotas)).toEqual({ poco: 50, medio: 400, mucho: 450 });
    const parejo = repartirPresupuesto(
      new Map([
        ['a', 5_000],
        ['b', 5_000],
        ['c', 5_000],
      ]),
      900,
    );
    expect(Object.fromEntries(parejo)).toEqual({ a: 300, b: 300, c: 300 });
  });
});

describe('leerTrayectosDeLaFlota por vehículo', () => {
  const OTRO = '33333333-3333-4333-8333-333333333333';
  const T0 = Date.parse('2026-09-02T12:00:00.000Z');

  function punto(vehicleId: string, minuto: number, io: Record<string, number>) {
    return {
      vehicleId,
      timestampDevice: new Date(T0 + minuto * 60_000),
      latitude: String(-33.45 - minuto * 0.01),
      longitude: '-70.66',
      speedKmh: 40,
      ioData: io,
    };
  }

  /** Respuestas en orden: flota, umbrales, conteos y luego una lectura por vehículo. */
  function dbPorVehiculo(respuestas: unknown[][]) {
    const limites: number[] = [];
    let llamadas = 0;
    const db = {
      select: vi.fn(() => {
        const filas = respuestas[llamadas] ?? [];
        llamadas += 1;
        const chain: Record<string, unknown> = {};
        const self = () => chain;
        chain.from = vi.fn(self);
        chain.leftJoin = vi.fn(self);
        chain.where = vi.fn(self);
        chain.groupBy = vi.fn(self);
        chain.orderBy = vi.fn(self);
        chain.limit = vi.fn((n: number) => {
          limites.push(n);
          return Promise.resolve(filas.slice(0, n));
        });
        chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
          Promise.resolve(filas).then(resolve, reject);
        return chain;
      }),
    };
    return { db: db as never, limites, llamadas: () => llamadas };
  }

  const flota = [
    {
      id: VEHICULO,
      plate: 'ABCD12',
      empresaId: EMPRESA,
      capacidadEstanqueL: null,
      analisis: null,
    },
    {
      id: OTRO,
      plate: 'WXYZ98',
      empresaId: EMPRESA,
      capacidadEstanqueL: null,
      analisis: null,
    },
  ];
  const umbrales = [{ umbralRoboGolpeL: null, umbralRoboHormigaL: null }];
  const de = (vehicleId: string, n: number) =>
    Array.from({ length: n }, (_, i) => punto(vehicleId, n - i, { '239': 1, '240': 1 }));

  it('si la ventana cabe en el presupuesto lee todo y no declara recorte', async () => {
    const mock = dbPorVehiculo([
      flota,
      umbrales,
      [
        { vehicleId: VEHICULO, puntos: 3 },
        { vehicleId: OTRO, puntos: 2 },
      ],
      de(VEHICULO, 3),
      de(OTRO, 2),
    ]);
    const lectura = await leerTrayectosDeLaFlota({
      db: mock.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      reparto: 'por_vehiculo',
      maxPuntos: 100,
    });
    expect(lectura.truncado).toBe(false);
    expect(lectura.coberturaDesde).toBeNull();
    expect(lectura.puntosLeidos).toBe(5);
    expect(lectura.puntosEnVentana).toBe(5);
    // El primer límite es el de la lectura de umbrales de la empresa.
    expect(mock.limites.slice(1)).toEqual([3, 2]);
    expect(lectura.trayectos.map((t) => t.patente).sort()).toEqual(['ABCD12', 'WXYZ98']);
  });

  it('si no cabe, cada vehículo conserva historia y dice desde cuándo', async () => {
    const mock = dbPorVehiculo([
      flota,
      umbrales,
      [
        { vehicleId: VEHICULO, puntos: 50 },
        { vehicleId: OTRO, puntos: 4 },
      ],
      de(VEHICULO, 50),
      de(OTRO, 4),
    ]);
    const lectura = await leerTrayectosDeLaFlota({
      db: mock.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      reparto: 'por_vehiculo',
      maxPuntos: 10,
    });
    expect(lectura.truncado).toBe(true);
    expect(mock.limites.slice(1).sort((a, b) => a - b)).toEqual([4, 6]);
    expect(lectura.puntosLeidos).toBe(10);
    expect(lectura.puntosEnVentana).toBe(54);
    expect(lectura.coberturaDesde).toBe(new Date(T0 + 1 * 60_000).toISOString());
    expect(lectura.trayectos.map((t) => t.patente).sort()).toEqual(['ABCD12', 'WXYZ98']);
  });

  it('un vehículo no trae más que su tope, aunque el presupuesto alcance', async () => {
    const mock = dbPorVehiculo([
      [flota[0]],
      umbrales,
      [{ vehicleId: VEHICULO, puntos: MAX_PUNTOS_POR_VEHICULO + 10 }],
      de(VEHICULO, 3),
    ]);
    const lectura = await leerTrayectosDeLaFlota({
      db: mock.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      reparto: 'por_vehiculo',
      maxPuntos: 400_000,
    });
    // Tenía más puntos que el tope: la lectura lo dice aunque el presupuesto sobrara.
    expect(lectura.truncado).toBe(true);
    expect(lectura.coberturaDesde).not.toBeNull();
    // Nunca pide a la base más de una tanda de filas.
    expect(Math.max(...mock.limites.slice(1))).toBeLessThanOrEqual(FILAS_POR_TANDA);
  });

  it('lee cada vehículo por tandas y segmenta igual que de una vez', async () => {
    const total = FILAS_POR_TANDA * 2 + 7;
    const puntos = de(VEHICULO, total);
    const mock = dbPorVehiculo([
      [flota[0]],
      umbrales,
      [{ vehicleId: VEHICULO, puntos: total }],
      puntos.slice(0, FILAS_POR_TANDA),
      puntos.slice(FILAS_POR_TANDA, FILAS_POR_TANDA * 2),
      puntos.slice(FILAS_POR_TANDA * 2),
    ]);
    const lectura = await leerTrayectosDeLaFlota({
      db: mock.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      reparto: 'por_vehiculo',
      maxPuntos: 400_000,
    });
    expect(mock.limites.slice(1)).toEqual([FILAS_POR_TANDA, FILAS_POR_TANDA, 7]);
    expect(lectura.puntosLeidos).toBe(total);
    expect(lectura.truncado).toBe(false);

    const deUnaVez = await leerTrayectosDeLaFlota({
      db: makeDb([flota[0]], puntos).db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      maxPuntos: 400_000,
    });
    expect(lectura.trayectos).toEqual(deUnaVez.trayectos);
    expect(lectura.vehiculos).toEqual(deUnaVez.vehiculos);
  });

  it('la lectura de un solo vehículo también respeta el tope', async () => {
    const limites: number[] = [];
    let llamadas = 0;
    const db = {
      select: vi.fn(() => {
        llamadas += 1;
        const filas = llamadas === 1 ? [flota[0]] : llamadas === 2 ? umbrales : de(VEHICULO, 3);
        const chain = cadena(filas);
        chain.limit = vi.fn(async (n: number) => {
          limites.push(n);
          return filas;
        });
        return chain;
      }),
    } as never;
    await leerTrayectosDeLaFlota({
      db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      vehiculoId: VEHICULO,
    });
    expect(limites.at(-1)).toBe(MAX_PUNTOS_POR_VEHICULO + 1);
  });

  it('registra cuánto tomó cada fase de la lectura', async () => {
    const info = vi.fn();
    const conInfo = { ...(logger as never as Record<string, unknown>), info } as never as Logger;
    const total = FILAS_POR_TANDA + 3;
    const puntos = de(VEHICULO, total);
    const mock = dbPorVehiculo([
      [flota[0]],
      umbrales,
      [{ vehicleId: VEHICULO, puntos: total }],
      puntos.slice(0, FILAS_POR_TANDA),
      puntos.slice(FILAS_POR_TANDA),
    ]);
    await leerTrayectosDeLaFlota({
      db: mock.db,
      logger: conInfo,
      empresaId: EMPRESA,
      desde,
      hasta,
      reparto: 'por_vehiculo',
      maxPuntos: 400_000,
    });
    expect(info).toHaveBeenCalledOnce();
    const [campos, mensaje] = info.mock.calls[0] ?? [];
    expect(mensaje).toBe('trayectos-teltonika: lectura por fases');
    expect(campos).toMatchObject({
      empresaId: EMPRESA,
      reparto: 'por_vehiculo',
      vehiculos: 1,
      puntosLeidos: total,
      tandas: 2,
    });
    for (const fase of ['conteoMs', 'baseMs', 'conversionMs', 'segmentacionMs', 'totalMs']) {
      expect(campos[fase]).toEqual(expect.any(Number));
      expect(campos[fase]).toBeGreaterThanOrEqual(0);
    }
    // La suma de las fases no puede pasar del total.
    expect(
      campos.conteoMs + campos.baseMs + campos.conversionMs + campos.segmentacionMs,
    ).toBeLessThanOrEqual(campos.totalMs + 1);
  });

  it('sin puntos en la ventana no lee por vehículo', async () => {
    const mock = dbPorVehiculo([flota, umbrales, []]);
    const lectura = await leerTrayectosDeLaFlota({
      db: mock.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      reparto: 'por_vehiculo',
    });
    expect(lectura.trayectos).toEqual([]);
    expect(lectura.truncado).toBe(false);
    expect(mock.llamadas()).toBe(3);
  });

  it('el reparto global sigue cortando por fecha y también dice desde cuándo', async () => {
    const mock = dbPorVehiculo([flota, umbrales, de(VEHICULO, 8)]);
    const lectura = await leerTrayectosDeLaFlota({
      db: mock.db,
      logger,
      empresaId: EMPRESA,
      desde,
      hasta,
      maxPuntos: 5,
    });
    expect(lectura.truncado).toBe(true);
    expect(lectura.puntosLeidos).toBe(5);
    expect(lectura.puntosEnVentana).toBeNull();
    expect(lectura.coberturaDesde).toBe(new Date(T0 + 4 * 60_000).toISOString());
  });
});

describe('ioNumerico', () => {
  it('deja solo los valores numéricos de un IO bien formado', () => {
    expect(ioNumerico({ '239': 1, '84': 120.5, '89': 0, nota: 'texto' })).toEqual({
      '239': 1,
      '84': 120.5,
      '89': 0,
    });
    expect(ioNumerico({})).toEqual({});
  });

  it('un IO que no es un objeto de números o textos se descarta entero', () => {
    for (const malo of [
      null,
      undefined,
      'texto',
      7,
      ['no-es-objeto'],
      { '84': null },
      { '84': true },
      { '84': { anidado: 1 } },
      { '84': [1] },
      { '84': Number.NaN },
      { '84': Number.POSITIVE_INFINITY },
    ]) {
      expect(ioNumerico(malo)).toBeNull();
    }
  });
});
