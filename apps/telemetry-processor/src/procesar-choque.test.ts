import type { CrashTrace } from '@booster-ai/codec8-parser';
import type { SafetyEvent } from '@booster-ai/shared-schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PuntoVelocidad } from './clasificar-choque.js';
import { ESPERA_MAX_MS, INTERVALO_LECTURA_MS, procesarChoque } from './procesar-choque.js';

const logger = {
  trace: vi.fn(),
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: vi.fn(),
  child: vi.fn().mockReturnThis(),
};

const IMEI = '356307042441013';
const VEHICLE_ID = '11111111-2222-4333-8444-555555555555';
const IMPACTO_MS = 1_700_000_000_000;

function trace(overrides: Partial<CrashTrace> = {}): CrashTrace {
  return {
    crashTimestampMs: BigInt(IMPACTO_MS),
    crashEventValue: 6,
    impactSpeedKmh: 90,
    peakGForce: 0,
    durationMs: 0,
    accelerometer: [],
    gnss: [],
    io: [],
    ...overrides,
  };
}

const p = (offsetMs: number, speedKmh: number): PuntoVelocidad => ({ offsetMs, speedKmh });

/** Reloj falso: `esperar` adelanta el tiempo sin dormir. */
function reloj() {
  let t = 5_000_000;
  return {
    ahora: () => t,
    esperar: vi.fn(async (ms: number) => {
      t += ms;
    }),
  };
}

function armar(opts: {
  trace?: CrashTrace;
  lecturas: Array<PuntoVelocidad[] | Error>;
  patente?: string | null | Error;
  vehicleId?: string | null;
}) {
  const r = reloj();
  const lecturas = [...opts.lecturas];
  let ultima: PuntoVelocidad[] | Error = [];
  const leerPuntos = vi.fn(async () => {
    ultima = lecturas.shift() ?? ultima;
    if (ultima instanceof Error) {
      throw ultima;
    }
    return ultima;
  });
  const publicarAviso = vi.fn(async (_e: SafetyEvent) => undefined);
  const persistir = vi.fn(async () => ({ crashId: 'crash-1', gcsPath: 'gs://b/o.json' }));
  const leerPatente = vi.fn(async () => {
    if (opts.patente instanceof Error) {
      throw opts.patente;
    }
    return opts.patente === undefined ? 'ABCD12' : opts.patente;
  });
  const run = () =>
    procesarChoque({
      trace: opts.trace ?? trace(),
      imei: IMEI,
      vehicleId: opts.vehicleId === undefined ? VEHICLE_ID : opts.vehicleId,
      messageId: 'm-1',
      persistir,
      leerPuntos,
      leerPatente,
      publicarAviso,
      esperar: r.esperar,
      ahora: r.ahora,
      logger: logger as never,
    });
  return { run, leerPuntos, publicarAviso, persistir, esperar: r.esperar };
}

function logDe(mensaje: string): Record<string, unknown> | undefined {
  for (const nivel of [logger.info, logger.warn, logger.error]) {
    const llamada = nivel.mock.calls.find((c) => c[1] === mensaje);
    if (llamada) {
      return llamada[0] as Record<string, unknown>;
    }
  }
  return undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('procesarChoque', () => {
  it('siguió andando: por revisar al agotar la espera, sin aviso, y el log trae el contexto', async () => {
    const t = armar({ lecturas: [[p(-3000, 92), p(2000, 91), p(8000, 90), p(12000, 91)]] });
    const r = await t.run();

    expect(r.clasificacion).toBe('por_revisar');
    expect(t.esperar.mock.calls.length * INTERVALO_LECTURA_MS).toBe(ESPERA_MAX_MS);
    expect(t.publicarAviso).not.toHaveBeenCalled();
    expect(t.persistir).toHaveBeenCalledTimes(1);
    expect(logDe('choque clasificado')).toEqual({
      clasificacion: 'por_revisar',
      io247: 6,
      equipoCalibrado: false,
      velocidadKmh: 90,
      velocidadAntesKmh: 92,
      velocidadMinDespuesKmh: 90,
      peakGForce: 0,
      imei: IMEI,
      vehicleId: VEHICLE_ID,
      patente: 'ABCD12',
      crashId: 'crash-1',
      messageId: 'm-1',
    });
    expect(logger.info.mock.calls.some((c) => c[1] === 'choque clasificado')).toBe(true);
  });

  it('quedó detenido: choque probable, avisa una vez y loguea como warn', async () => {
    const t = armar({
      trace: trace({ crashEventValue: 1, impactSpeedKmh: 60, peakGForce: 4.2 }),
      lecturas: [[p(1000, 30), p(4000, 0)]],
    });
    const r = await t.run();

    expect(r.clasificacion).toBe('choque_probable');
    expect(t.publicarAviso).toHaveBeenCalledTimes(1);
    expect(t.publicarAviso.mock.calls[0]?.[0]).toEqual({
      eventType: 'crash',
      imei: IMEI,
      vehicleId: VEHICLE_ID,
      occurredAt: new Date(IMPACTO_MS).toISOString(),
    });
    expect(logger.warn.mock.calls.some((c) => c[1] === 'choque clasificado')).toBe(true);
    expect(logDe('choque clasificado')?.equipoCalibrado).toBe(true);
    expect(logDe('equipo sin calibrar')).toBeUndefined();
  });

  it('los registros de la traza llegan tarde: relee y avisa apenas ve la detención', async () => {
    const t = armar({
      trace: trace({ impactSpeedKmh: 60 }),
      lecturas: [[], [p(12000, 8)], [p(-4000, 62), p(4000, 0), p(12000, 8)]],
    });
    const r = await t.run();

    expect(r.clasificacion).toBe('choque_probable');
    expect(t.leerPuntos).toHaveBeenCalledTimes(3);
    expect(t.esperar).toHaveBeenCalledTimes(2);
    expect(t.esperar).toHaveBeenCalledWith(INTERVALO_LECTURA_MS);
    expect(t.publicarAviso).toHaveBeenCalledTimes(1);
  });

  it('el registro del impacto ya trae la frenada (3 km/h): espera los puntos previos y avisa', async () => {
    const t = armar({
      trace: trace({ impactSpeedKmh: 3 }),
      lecturas: [[], [], [p(-6000, 70), p(-1000, 40), p(2000, 0)]],
    });
    const r = await t.run();

    expect(r.clasificacion).toBe('choque_probable');
    expect(logDe('choque clasificado')?.velocidadAntesKmh).toBe(70);
    expect(t.publicarAviso).toHaveBeenCalledTimes(1);
  });

  it('andando y sin datos posteriores: espera el máximo y avisa', async () => {
    const t = armar({ lecturas: [[p(-2000, 70)]] });
    const r = await t.run();

    expect(r.clasificacion).toBe('sin_datos_posteriores');
    expect(t.esperar.mock.calls.length * INTERVALO_LECTURA_MS).toBe(ESPERA_MAX_MS);
    expect(t.publicarAviso).toHaveBeenCalledTimes(1);
  });

  it('detenido: por revisar al agotar la espera, sin aviso, con pico 0 o alto', async () => {
    for (const peakGForce of [0, 8]) {
      const t = armar({
        trace: trace({ impactSpeedKmh: 0, peakGForce }),
        lecturas: [[p(-5000, 0), p(3000, 0), p(14000, 0)]],
      });
      const r = await t.run();
      expect(r.clasificacion).toBe('por_revisar');
      expect(t.esperar.mock.calls.length * INTERVALO_LECTURA_MS).toBe(ESPERA_MAX_MS);
      expect(t.publicarAviso).not.toHaveBeenCalled();
    }
  });

  it('equipoCalibrado: true con 1, false con 6, null si el valor no se conoce', async () => {
    for (const [io247, esperado] of [
      [1, true],
      [6, false],
      [7, null],
      [null, null],
    ] as const) {
      vi.clearAllMocks();
      const t = armar({ trace: trace({ crashEventValue: io247 }), lecturas: [[p(4000, 0)]] });
      await t.run();
      expect(logDe('choque clasificado')?.equipoCalibrado).toBe(esperado);
    }
  });

  it('equipo sin calibrar (IO 247 = 6): deja además el log para calibrarlo', async () => {
    const t = armar({ lecturas: [[p(2000, 91), p(12000, 91)]] });
    await t.run();
    expect(logDe('equipo sin calibrar')).toEqual({
      imei: IMEI,
      vehicleId: VEHICLE_ID,
      patente: 'ABCD12',
      crashId: 'crash-1',
    });
  });

  it('si la lectura de puntos falla y venía andando, avisa (no esconde el choque)', async () => {
    const t = armar({ lecturas: [new Error('db caída')] });
    const r = await t.run();
    expect(r.clasificacion).toBe('sin_datos_posteriores');
    expect(t.publicarAviso).toHaveBeenCalledTimes(1);
    expect(logDe('no se pudieron leer los puntos alrededor del choque')).toBeDefined();
  });

  it('si la patente no se puede leer, clasifica igual y la deja en null', async () => {
    const t = armar({
      patente: new Error('db caída'),
      lecturas: [[p(2000, 91), p(12000, 91)]],
    });
    const r = await t.run();
    expect(r.clasificacion).toBe('por_revisar');
    expect(logDe('choque clasificado')?.patente).toBeNull();
  });

  it('si persistir falla, propaga el error y no clasifica ni avisa', async () => {
    const t = armar({ lecturas: [[p(4000, 0)]] });
    t.persistir.mockRejectedValueOnce(new Error('gcs caído'));
    await expect(t.run()).rejects.toThrow('gcs caído');
    expect(t.publicarAviso).not.toHaveBeenCalled();
    expect(logDe('choque clasificado')).toBeUndefined();
  });

  it('mantiene el log «crash-trace persistido» que alimenta la métrica actual', async () => {
    const t = armar({ lecturas: [[p(2000, 91), p(12000, 91)]] });
    await t.run();
    expect(logDe('crash-trace persistido')).toMatchObject({ imei: IMEI, crashId: 'crash-1' });
  });
});
