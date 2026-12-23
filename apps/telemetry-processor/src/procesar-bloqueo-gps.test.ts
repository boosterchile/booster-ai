import type { SafetyEvent } from '@booster-ai/shared-schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventoBloqueo, PuntoBloqueo } from './clasificar-bloqueo-gps.js';
import {
  ESPERA_BLOQUEO_MS,
  ESPERA_MINIMA_BLOQUEO_MS,
  INTERVALO_LECTURA_BLOQUEO_MS,
  RECUERDO_BLOQUEO_MS,
  crearRegistroDeBloqueos,
  procesarBloqueoGps,
} from './procesar-bloqueo-gps.js';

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
const EVENTO_MS = 1_700_000_000_000;

function punto(offsetMs: number, extra: Partial<PuntoBloqueo> = {}): PuntoBloqueo {
  return {
    offsetMs,
    eventIoId: 0,
    io318: null,
    ignicion: null,
    satelites: 0,
    latitud: -33,
    longitud: -70,
    ...extra,
  };
}

function armar(opts: {
  lecturas: Array<PuntoBloqueo[] | Error>;
  ignicion?: boolean | null;
  /** Cuánto después del evento empieza a procesarse el mensaje. */
  atrasoMs?: number;
  patente?: string | null | Error;
  vehicleId?: string | null;
}) {
  let t = EVENTO_MS + (opts.atrasoMs ?? 2_000);
  const esperar = vi.fn(async (ms: number) => {
    t += ms;
  });
  const lecturas = [...opts.lecturas];
  let ultima: PuntoBloqueo[] | Error = [];
  const leerPuntos = vi.fn(async () => {
    ultima = lecturas.shift() ?? ultima;
    if (ultima instanceof Error) {
      throw ultima;
    }
    return ultima;
  });
  const publicarAviso = vi.fn(async (_e: SafetyEvent) => undefined);
  const leerPatente = vi.fn(async () => {
    if (opts.patente instanceof Error) {
      throw opts.patente;
    }
    return opts.patente === undefined ? 'ABCD12' : opts.patente;
  });
  const evento: EventoBloqueo = {
    ignicion: opts.ignicion === undefined ? true : opts.ignicion,
    latitud: -33,
    longitud: -70,
  };
  const correr = () =>
    procesarBloqueoGps({
      imei: IMEI,
      vehicleId: opts.vehicleId === undefined ? VEHICLE_ID : opts.vehicleId,
      messageId: 'm-1',
      eventoMs: EVENTO_MS,
      evento,
      leerPuntos,
      leerPatente,
      publicarAviso,
      esperar,
      ahora: () => t,
      // biome-ignore lint/suspicious/noExplicitAny: logger de prueba
      logger: logger as any,
    });
  return { correr, esperar, leerPuntos, publicarAviso, leerPatente };
}

function logClasificado(nivel: 'warn' | 'info'): Record<string, unknown> | undefined {
  const llamada = logger[nivel].mock.calls.find((c) => c[1] === 'bloqueo de gps clasificado');
  return llamada?.[0] as Record<string, unknown> | undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('procesarBloqueoGps', () => {
  it('termina a los 2 min: por revisar, log info, sin aviso y sin agotar la espera', async () => {
    const h = armar({
      lecturas: [
        [],
        [punto(30_000, { ignicion: true })],
        [punto(30_000, { ignicion: true }), punto(120_000, { eventIoId: 318, io318: 0 })],
      ],
    });
    const r = await h.correr();

    expect(r.clasificacion).toBe('por_revisar');
    expect(r.avisoAlCliente).toBe(false);
    expect(h.publicarAviso).not.toHaveBeenCalled();
    expect(h.esperar).toHaveBeenCalledTimes(2);
    expect(logClasificado('warn')).toBeUndefined();
    expect(logClasificado('info')).toMatchObject({
      clasificacion: 'por_revisar',
      imei: IMEI,
      vehicleId: VEHICLE_ID,
      patente: 'ABCD12',
      terminoALosMs: 120_000,
      messageId: 'm-1',
    });
  });

  it('sin término y motor encendido: confirmado, log warn y un aviso de jamming', async () => {
    const h = armar({ lecturas: [[punto(60_000, { ignicion: true })]] });
    const r = await h.correr();

    expect(r.clasificacion).toBe('bloqueo_confirmado');
    expect(r.avisoAlCliente).toBe(true);
    expect(h.publicarAviso).toHaveBeenCalledTimes(1);
    expect(h.publicarAviso.mock.calls[0]?.[0]).toEqual({
      eventType: 'jamming',
      imei: IMEI,
      vehicleId: VEHICLE_ID,
      occurredAt: new Date(EVENTO_MS).toISOString(),
      rawValue: 2,
    });
    expect(logClasificado('info')).toBeUndefined();
    expect(logClasificado('warn')).toMatchObject({
      clasificacion: 'bloqueo_confirmado',
      ignicionEnEvento: true,
      ignicionFinal: true,
      terminoALosMs: null,
      puntosPosteriores: 1,
    });
  });

  it('espera hasta 5 min 30 s desde el evento, releyendo cada 15 s', async () => {
    const h = armar({ lecturas: [[punto(60_000, { ignicion: true })]], atrasoMs: 0 });
    await h.correr();

    const esperado = h.esperar.mock.calls.reduce((suma, c) => suma + (c[0] as number), 0);
    expect(esperado).toBe(ESPERA_BLOQUEO_MS);
    expect(h.esperar.mock.calls[0]?.[0]).toBe(INTERVALO_LECTURA_BLOQUEO_MS);
    expect(h.leerPuntos).toHaveBeenCalledTimes(
      ESPERA_BLOQUEO_MS / INTERVALO_LECTURA_BLOQUEO_MS + 1,
    );
  });

  it('evento viejo: espera solo el mínimo, releyendo, y no la espera completa', async () => {
    const h = armar({
      lecturas: [[punto(60_000, { ignicion: true })]],
      atrasoMs: ESPERA_BLOQUEO_MS + 60_000,
    });
    const r = await h.correr();

    expect(r.clasificacion).toBe('bloqueo_confirmado');
    const esperado = h.esperar.mock.calls.reduce((suma, c) => suma + (c[0] as number), 0);
    expect(esperado).toBe(ESPERA_MINIMA_BLOQUEO_MS);
    expect(h.leerPuntos).toHaveBeenCalledTimes(
      ESPERA_MINIMA_BLOQUEO_MS / INTERVALO_LECTURA_BLOQUEO_MS + 1,
    );
  });

  it('evento viejo cuyos puntos llegan después que él: no queda sin datos posteriores', async () => {
    // El equipo guardó 8 minutos sin señal y envió todo junto: el registro
    // del evento se procesa antes de que sus puntos estén guardados.
    const h = armar({
      lecturas: [
        [],
        [],
        [punto(30_000, { ignicion: true }), punto(100_000, { eventIoId: 318, io318: 0 })],
      ],
      atrasoMs: 480_000,
    });
    const r = await h.correr();

    expect(r.clasificacion).toBe('por_revisar');
    expect(h.publicarAviso).not.toHaveBeenCalled();
  });

  it('evento viejo con motor apagado: ve el desplazamiento que llega después', async () => {
    const h = armar({
      lecturas: [[], [punto(200_000, { ignicion: false, satelites: 6, latitud: -33.004 })]],
      ignicion: false,
      atrasoMs: 480_000,
    });
    const r = await h.correr();

    expect(r.clasificacion).toBe('bloqueo_confirmado');
  });

  it('reloj del equipo adelantado: no espera más que la espera completa', async () => {
    const h = armar({ lecturas: [[]], atrasoMs: -3_600_000 });
    await h.correr();

    const esperado = h.esperar.mock.calls.reduce((suma, c) => suma + (c[0] as number), 0);
    expect(esperado).toBe(ESPERA_BLOQUEO_MS);
  });

  it('motor encendido y ningún punto posterior: sin datos posteriores y aviso', async () => {
    const h = armar({ lecturas: [[]] });
    const r = await h.correr();

    expect(r.clasificacion).toBe('sin_datos_posteriores');
    expect(h.publicarAviso).toHaveBeenCalledTimes(1);
    expect(logClasificado('warn')).toMatchObject({ clasificacion: 'sin_datos_posteriores' });
  });

  it('motor apagado y ningún punto posterior: por revisar, sin aviso', async () => {
    const h = armar({ lecturas: [[]], ignicion: false });
    const r = await h.correr();

    expect(r.clasificacion).toBe('por_revisar');
    expect(h.publicarAviso).not.toHaveBeenCalled();
  });

  it('la lectura falla siempre con el motor encendido: no queda por revisar', async () => {
    const h = armar({ lecturas: [new Error('db caída')] });
    const r = await h.correr();

    expect(r.clasificacion).toBe('sin_datos_posteriores');
    expect(h.publicarAviso).toHaveBeenCalledTimes(1);
    const errores = logger.error.mock.calls.filter(
      (c) => c[1] === 'no se pudieron leer los puntos tras el bloqueo de gps',
    );
    expect(errores).toHaveLength(1);
    expect(logClasificado('warn')).toMatchObject({ lecturaFallida: true });
  });

  it('una lectura que falla y luego responde usa los puntos que llegaron', async () => {
    const h = armar({
      lecturas: [new Error('timeout'), [punto(20_000, { eventIoId: 318, io318: 0 })]],
    });
    const r = await h.correr();

    expect(r.clasificacion).toBe('por_revisar');
    expect(logClasificado('info')).toMatchObject({ lecturaFallida: false });
  });

  it('si la patente no se puede leer, clasifica igual con patente null', async () => {
    const h = armar({
      lecturas: [[punto(60_000, { ignicion: true })]],
      patente: new Error('db caída'),
    });
    const r = await h.correr();

    expect(r.clasificacion).toBe('bloqueo_confirmado');
    expect(logClasificado('warn')).toMatchObject({ patente: null });
  });

  it('sin vehicleId el aviso no lo incluye', async () => {
    const h = armar({ lecturas: [[punto(60_000, { ignicion: true })]], vehicleId: null });
    await h.correr();

    expect(h.publicarAviso.mock.calls[0]?.[0]).not.toHaveProperty('vehicleId');
  });
});

describe('crearRegistroDeBloqueos', () => {
  it('toma una clave una sola vez', () => {
    const registro = crearRegistroDeBloqueos(() => 1_000);
    expect(registro.tomar('imei:1')).toBe(true);
    expect(registro.tomar('imei:1')).toBe(false);
    expect(registro.tomar('imei:2')).toBe(true);
  });

  it('olvida la clave pasado el tiempo de recuerdo', () => {
    let t = 0;
    const registro = crearRegistroDeBloqueos(() => t);
    expect(registro.tomar('imei:1')).toBe(true);
    t = RECUERDO_BLOQUEO_MS;
    expect(registro.tomar('imei:1')).toBe(false);
    t = RECUERDO_BLOQUEO_MS + 1;
    expect(registro.tomar('imei:1')).toBe(true);
  });
});
