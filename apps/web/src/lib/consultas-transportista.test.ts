import * as Sentry from '@sentry/react';
import { createTransport } from '@sentry/react';
import type { ErrorEvent } from '@sentry/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const getMock = vi.fn();
vi.mock('./api-client.js', () => ({
  ApiError: class ApiError extends Error {},
  api: { get: getMock },
}));
vi.mock('./env.js', () => ({ env: {} }));

const {
  RespuestaInvalidaError,
  fetchAsignaciones,
  fetchConductores,
  fetchCumplimiento,
  fetchFlota,
  fetchOfertasPendientes,
} = await import('./consultas-transportista.js');
const { buildSentryOptions, reportError } = await import('./error-reporting.js');

const INIT: RequestInit = {};
const HTML = '<!doctype html><html><body><h1>502 Bad Gateway</h1></body></html>';
const DIRECCION = 'Av. Siempre Viva 742, Santiago';

async function capturar(
  promesa: Promise<unknown>,
): Promise<InstanceType<typeof RespuestaInvalidaError>> {
  const error: unknown = await promesa.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof RespuestaInvalidaError)) {
    throw new Error(`se esperaba RespuestaInvalidaError y llegó: ${String(error)}`);
  }
  return error;
}

beforeEach(() => {
  getMock.mockReset();
});

describe('fetchOfertasPendientes: diagnóstico de una respuesta inválida', () => {
  it('con HTML como texto dice que el payload es string y no copia el cuerpo', async () => {
    getMock.mockResolvedValue(HTML);

    const error = await capturar(fetchOfertasPendientes(INIT));

    expect(error.diagnostico).toEqual({
      tipoPayload: 'string',
      ruta: '(raíz)',
      detalle: expect.stringContaining('expected object'),
    });
    // ADR-101: el message es fijo; el diagnóstico va aparte.
    expect(error.message).toBe('respuesta de ofertas inválida');
    expect(JSON.stringify(error.diagnostico)).not.toContain('Bad Gateway');
    expect(JSON.stringify(error.diagnostico)).not.toContain('<');
  });

  it('con null dice que el payload es null', async () => {
    getMock.mockResolvedValue(null);

    const error = await capturar(fetchOfertasPendientes(INIT));

    expect(error.diagnostico.tipoPayload).toBe('null');
    expect(error.diagnostico.ruta).toBe('(raíz)');
    expect(error.message).toBe('respuesta de ofertas inválida');
  });

  it('con un campo faltante da la ruta del campo y no arrastra datos de la oferta', async () => {
    getMock.mockResolvedValue({
      offers: [
        { expires_at: '2026-12-20T10:00:00Z' },
        { proposed_price_clp: 1_234_567, trip_request: { origin_address_raw: DIRECCION } },
      ],
    });

    const error = await capturar(fetchOfertasPendientes(INIT));

    expect(error.diagnostico).toEqual({
      tipoPayload: 'object',
      ruta: 'offers.1.expires_at',
      detalle: expect.stringContaining('expected string'),
    });
    expect(error.message).toBe('respuesta de ofertas inválida');
    expect(JSON.stringify(error.diagnostico)).not.toContain(DIRECCION);
    expect(JSON.stringify(error.diagnostico)).not.toContain('1234567');
  });

  it('distingue un arreglo de un objeto', async () => {
    getMock.mockResolvedValue([]);

    const error = await capturar(fetchOfertasPendientes(INIT));

    expect(error.diagnostico.tipoPayload).toBe('array');
  });

  it('una respuesta válida se devuelve igual que antes', async () => {
    const valida = { offers: [{ expires_at: '2026-12-20T10:00:00Z', extra: 1 }] };
    getMock.mockResolvedValue(valida);

    await expect(fetchOfertasPendientes(INIT)).resolves.toEqual(valida);
  });
});

describe('las demás lecturas conservan el mismo diagnóstico', () => {
  const lecturas = [
    {
      nombre: 'servicios',
      leer: fetchAsignaciones,
      incompleto: { assignments: [{ driver: null, trip: { pickup_window_start: null } }] },
      ruta: 'assignments.0.status',
    },
    {
      nombre: 'cumplimiento',
      leer: fetchCumplimiento,
      incompleto: {
        resumen: { vencidos: 0, por_vencer_30d: 0 },
        vehiculos: [],
        conductores: [],
      },
      ruta: 'resumen.total_pendientes',
    },
    {
      nombre: 'flota',
      leer: fetchFlota,
      incompleto: { fleet: [{ id: 'v1' }] },
      ruta: 'fleet.0.plate',
    },
    {
      nombre: 'conductores',
      leer: fetchConductores,
      incompleto: { conductores: [{ full_name: 'Nombre De Prueba' }] },
      ruta: 'conductores.0.id',
    },
  ] as const;

  it.each(lecturas)('$nombre: HTML como texto', async ({ nombre, leer }) => {
    getMock.mockResolvedValue(HTML);

    const error = await capturar(leer(INIT));

    expect(error.message).toBe(`respuesta de ${nombre} inválida`);
    expect(error.diagnostico.tipoPayload).toBe('string');
    expect(JSON.stringify(error.diagnostico)).not.toContain('Bad Gateway');
  });

  it.each(lecturas)('$nombre: null', async ({ leer }) => {
    getMock.mockResolvedValue(null);

    const error = await capturar(leer(INIT));

    expect(error.diagnostico.tipoPayload).toBe('null');
  });

  it.each(lecturas)('$nombre: campo faltante', async ({ leer, incompleto, ruta }) => {
    getMock.mockResolvedValue(incompleto);

    const error = await capturar(leer(INIT));

    expect(error.diagnostico.tipoPayload).toBe('object');
    expect(error.diagnostico.ruta).toBe(ruta);
    expect(JSON.stringify(error.diagnostico)).not.toContain('Nombre De Prueba');
  });
});

describe('ADR-101: el diagnóstico llega a Sentry como contexto', () => {
  const envelopes: string[] = [];

  function eventosEnviados(): ErrorEvent[] {
    const eventos: ErrorEvent[] = [];
    for (const body of envelopes) {
      for (const linea of body.split('\n')) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(linea);
        } catch {
          // Línea del envelope que no es JSON: no es un evento.
          continue;
        }
        if (parsed !== null && typeof parsed === 'object' && 'exception' in parsed) {
          eventos.push(parsed as ErrorEvent);
        }
      }
    }
    return eventos;
  }

  beforeAll(() => {
    Sentry.init({
      ...buildSentryOptions('https://pub@o0.ingest.sentry.io/0'),
      transport: (options) =>
        createTransport(options, (request) => {
          envelopes.push(String(request.body));
          return Promise.resolve({});
        }),
    });
  });

  beforeEach(() => {
    envelopes.length = 0;
  });

  afterAll(async () => {
    await Sentry.getClient()?.close(0);
  });

  it('reportError con un RespuestaInvalidaError envía contexts.diagnostico y el message fijo', async () => {
    getMock.mockResolvedValue({
      offers: [{ trip_request: { origin_address_raw: DIRECCION } }],
    });
    const error = await capturar(fetchOfertasPendientes(INIT));

    reportError(error);
    await Sentry.flush(2000);

    const eventos = eventosEnviados();
    expect(eventos).toHaveLength(1);
    expect(eventos[0]?.contexts?.diagnostico).toEqual({
      tipo_payload: 'object',
      ruta: 'offers.0.expires_at',
      detalle: expect.stringContaining('expected string'),
    });
    expect(eventos[0]?.exception?.values?.[0]?.value).toBe('respuesta de ofertas inválida');
    expect(eventos[0]?.exception?.values?.[0]?.type).toBe('RespuestaInvalidaError');
    expect(JSON.stringify(eventos[0])).not.toContain(DIRECCION);
  });
});
