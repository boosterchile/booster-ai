import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.GOOGLE_CLOUD_PROJECT = 'test';
});

const posicionMock = vi.hoisted(() => vi.fn());
vi.mock('./posicion-en-vivo.js', () => ({ resolverPosicionEnVivo: posicionMock }));

const { evidenciaEntregaPublica, resolverEvidenciaEntrega } = await import(
  './resolver-evidencia-entrega.js'
);

const AHORA = new Date('2026-11-30T15:00:00.000Z');
const DESTINO = { destLat: '-33.2010000', destLng: '-70.6750000' };

function dbCon(row: Record<string, unknown> | null) {
  return {
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: () => ({ limit: async () => (row ? [row] : []) }),
        }),
      }),
    }),
  } as never;
}

const fila = (over: Record<string, unknown> = {}) => ({
  assignmentId: 'a1',
  vehicleId: 'v1',
  tripStatus: 'en_proceso',
  ...DESTINO,
  ...over,
});

const ping = (lat: number, lng: number, segundosAtras: number, speedKmh: number | null = 0) => ({
  timestamp: new Date(AHORA.getTime() - segundosAtras * 1000),
  latitude: lat,
  longitude: lng,
  speedKmh,
  angleDeg: null,
});

describe('resolverEvidenciaEntrega', () => {
  it('camión con Teltonika en el destino y detenido', async () => {
    posicionMock.mockResolvedValueOnce({
      source: 'teltonika',
      pings: [ping(-33.201, -70.675, 20)],
    });
    const r = await resolverEvidenciaEntrega({ db: dbCon(fila()), tripId: 't1', ahora: AHORA });
    expect(r.evidencia).toMatchObject({ estado: 'en_destino', distanciaM: 0, fuente: 'teltonika' });
    expect(r.detenido).toBe(true);
  });

  it('teléfono del conductor lejos del destino y en marcha', async () => {
    posicionMock.mockResolvedValueOnce({
      source: 'mobile',
      pings: [ping(-33.4372, -70.6506, 20, 45)],
    });
    const r = await resolverEvidenciaEntrega({ db: dbCon(fila()), tripId: 't1', ahora: AHORA });
    expect(r.evidencia.estado).toBe('lejos');
    expect(r.evidencia.fuente).toBe('movil');
    expect(r.evidencia.distanciaM).toBeGreaterThan(20_000);
    expect(r.detenido).toBe(false);
  });

  it('sin posición del servidor usa la que manda el teléfono al confirmar', async () => {
    posicionMock.mockResolvedValueOnce({ source: null, pings: [] });
    const r = await resolverEvidenciaEntrega({
      db: dbCon(fila()),
      tripId: 't1',
      ahora: AHORA,
      posicionCliente: {
        lat: -33.201,
        lng: -70.675,
        timestamp: new Date(AHORA.getTime() - 5_000),
        speedKmh: null,
      },
    });
    expect(r.evidencia).toMatchObject({ estado: 'en_destino', fuente: 'movil' });
    expect(r.detenido).toBe(true);
  });

  it('la del teléfono al confirmar gana a un reporte anterior del mismo teléfono', async () => {
    posicionMock.mockResolvedValueOnce({
      source: 'mobile',
      pings: [ping(-33.4372, -70.6506, 40)],
    });
    const r = await resolverEvidenciaEntrega({
      db: dbCon(fila()),
      tripId: 't1',
      ahora: AHORA,
      posicionCliente: {
        lat: -33.201,
        lng: -70.675,
        timestamp: new Date(AHORA.getTime() - 3_000),
        speedKmh: 0,
      },
    });
    expect(r.evidencia).toMatchObject({ estado: 'en_destino', fuente: 'movil' });
  });

  it('un reporte del teléfono más nuevo que lo que manda la pantalla se conserva', async () => {
    posicionMock.mockResolvedValueOnce({
      source: 'mobile',
      pings: [ping(-33.201, -70.675, 5)],
    });
    const r = await resolverEvidenciaEntrega({
      db: dbCon(fila()),
      tripId: 't1',
      ahora: AHORA,
      posicionCliente: {
        lat: -33.4372,
        lng: -70.6506,
        timestamp: new Date(AHORA.getTime() - 60_000),
        speedKmh: 0,
      },
    });
    expect(r.evidencia.estado).toBe('en_destino');
  });

  it('la posición del equipo del camión gana siempre a la del teléfono', async () => {
    posicionMock.mockResolvedValueOnce({
      source: 'teltonika',
      pings: [ping(-33.4372, -70.6506, 30)],
    });
    const r = await resolverEvidenciaEntrega({
      db: dbCon(fila()),
      tripId: 't1',
      ahora: AHORA,
      posicionCliente: { lat: -33.201, lng: -70.675, timestamp: AHORA, speedKmh: 0 },
    });
    expect(r.evidencia).toMatchObject({ estado: 'lejos', fuente: 'teltonika' });
  });

  it('una posición del servidor de hace más de 5 minutos no vale; sin respaldo queda sin posición', async () => {
    posicionMock.mockResolvedValueOnce({
      source: 'teltonika',
      pings: [ping(-33.201, -70.675, 400)],
    });
    const r = await resolverEvidenciaEntrega({ db: dbCon(fila()), tripId: 't1', ahora: AHORA });
    expect(r.evidencia.estado).toBe('sin_posicion');
    expect(r.detenido).toBe(false);
  });

  it('viaje sin vehículo: no consulta posición', async () => {
    posicionMock.mockClear();
    const r = await resolverEvidenciaEntrega({
      db: dbCon(fila({ vehicleId: null })),
      tripId: 't1',
      ahora: AHORA,
    });
    expect(posicionMock).not.toHaveBeenCalled();
    expect(r.evidencia.estado).toBe('sin_posicion');
  });

  it('destino sin geocodificar: sin_destino, con la posición conservada', async () => {
    posicionMock.mockResolvedValueOnce({ source: 'mobile', pings: [ping(-33.201, -70.675, 20)] });
    const r = await resolverEvidenciaEntrega({
      db: dbCon(fila({ destLat: null, destLng: null })),
      tripId: 't1',
      ahora: AHORA,
    });
    expect(r.evidencia).toMatchObject({
      estado: 'sin_destino',
      distanciaM: null,
      posicion: { lat: -33.201, lng: -70.675 },
    });
  });

  it('viaje sin asignación: sin posición', async () => {
    const r = await resolverEvidenciaEntrega({ db: dbCon(null), tripId: 't1', ahora: AHORA });
    expect(r.evidencia.estado).toBe('sin_posicion');
  });
});

describe('evidenciaEntregaPublica', () => {
  it('sin estado guardado no hay evidencia que mostrar', () => {
    expect(
      evidenciaEntregaPublica({
        deliveryPositionStatus: null,
        deliveryDistanceM: null,
        deliveryReceiverName: 'Marta',
      }),
    ).toBeNull();
  });

  it('solo en_destino es evidencia de posición', () => {
    expect(
      evidenciaEntregaPublica({
        deliveryPositionStatus: 'en_destino',
        deliveryDistanceM: 40,
        deliveryReceiverName: 'Marta Rojas',
      }),
    ).toEqual({
      estado: 'en_destino',
      distancia_m: 40,
      con_evidencia_posicion: true,
      receptor_nombre: 'Marta Rojas',
      tiene_foto: false,
    });
    expect(
      evidenciaEntregaPublica({
        deliveryPositionStatus: 'en_destino',
        deliveryDistanceM: 40,
        deliveryReceiverName: null,
        deliveryEvidenceUrl: 'gs://b/entregas/a/x.jpg',
      })?.tiene_foto,
    ).toBe(true);
    expect(
      evidenciaEntregaPublica({
        deliveryPositionStatus: 'lejos',
        deliveryDistanceM: 12400,
        deliveryReceiverName: null,
      })?.con_evidencia_posicion,
    ).toBe(false);
  });
});
