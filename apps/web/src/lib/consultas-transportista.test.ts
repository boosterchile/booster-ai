import type { ErrorEvent } from '@sentry/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
const { scrubEvent } = await import('./error-reporting.js');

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
    expect(error.message).toMatch(/^respuesta de ofertas inválida/);
    expect(error.message).toContain('payload string');
    expect(error.message).toContain('(raíz)');
    expect(error.message).not.toContain('Bad Gateway');
    expect(error.message).not.toContain('<');
  });

  it('con null dice que el payload es null', async () => {
    getMock.mockResolvedValue(null);

    const error = await capturar(fetchOfertasPendientes(INIT));

    expect(error.diagnostico.tipoPayload).toBe('null');
    expect(error.diagnostico.ruta).toBe('(raíz)');
    expect(error.message).toContain('payload null');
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
    expect(error.message).toContain('offers.1.expires_at');
    expect(error.message).not.toContain(DIRECCION);
    expect(error.message).not.toContain('1234567');
  });

  it('distingue un arreglo de un objeto', async () => {
    getMock.mockResolvedValue([]);

    const error = await capturar(fetchOfertasPendientes(INIT));

    expect(error.diagnostico.tipoPayload).toBe('array');
  });

  it('el mensaje pasa completo por el scrub que va a Sentry', async () => {
    getMock.mockResolvedValue({ offers: [{ trip_request: { origin_address_raw: DIRECCION } }] });
    const error = await capturar(fetchOfertasPendientes(INIT));

    const evento: ErrorEvent = {
      type: undefined,
      exception: { values: [{ type: error.name, value: error.message }] },
    };
    const enviado = scrubEvent(evento);

    expect(enviado.exception?.values?.[0]?.value).toBe(error.message);
    expect(enviado.exception?.values?.[0]?.type).toBe('RespuestaInvalidaError');
    expect(enviado.tags).toBeUndefined();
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

    expect(error.message).toMatch(new RegExp(`^respuesta de ${nombre} inválida`));
    expect(error.diagnostico.tipoPayload).toBe('string');
    expect(error.message).not.toContain('Bad Gateway');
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
    expect(error.message).toContain(ruta);
    expect(error.message).not.toContain('Nombre De Prueba');
  });
});
