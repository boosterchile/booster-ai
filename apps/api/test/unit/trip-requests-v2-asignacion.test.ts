import { CONFIGURACION_COMERCIAL_INICIAL } from '@booster-ai/shared-schemas';
import { Hono } from 'hono';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db/client.js';

/**
 * Rutas del generador para «Elijo yo» (`.specs/asignacion-el-generador-elige`,
 * frente 3): publicar con forma, formas disponibles, postulantes y elegir.
 * Los servicios se prueban contra Postgres real en
 * `test/integration/eleccion-transportista.integration.test.ts`; acá, el
 * cableado y los códigos de respuesta.
 */
beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.SERVICE_NAME = 'booster-ai-api';
  process.env.SERVICE_VERSION = '0.0.0-test';
  process.env.LOG_LEVEL = 'error';
  process.env.GOOGLE_CLOUD_PROJECT = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.REDIS_HOST = 'localhost';
  process.env.CORS_ALLOWED_ORIGINS = 'http://localhost:5173';
  process.env.FIREBASE_PROJECT_ID = 'test';
  process.env.API_AUDIENCE = 'https://api.boosterchile.com';
  process.env.ALLOWED_CALLER_SA = 'caller@booster-ai.iam.gserviceaccount.com';
});

vi.mock('../../src/services/matching.js', () => ({
  runMatching: vi.fn(async () => ({ candidatesEvaluated: 2, offersCreated: 2, offers: [] })),
  TripRequestNotFoundError: class extends Error {},
  TripRequestNotMatchableError: class extends Error {},
}));
vi.mock('../../src/services/geocodificar-origen.js', () => ({ geocodificarOrigen: vi.fn() }));
const invitadoMock = vi.fn();
const conocidosMock = vi.fn();
vi.mock('../../src/services/asignacion-directa.js', () => ({
  invitadoDirecta: (...a: unknown[]) => invitadoMock(...a),
  transportistasConocidos: (...a: unknown[]) => conocidosMock(...a),
}));
vi.mock('../../src/services/eleccion-transportista.js', () => ({
  listarPostulantes: vi.fn(),
  elegirPostulante: vi.fn(),
}));

const noop = (): undefined => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => logger,
} as never;

const { config } = await import('../../src/config.js');
const eleccion = await import('../../src/services/eleccion-transportista.js');

/** Configuración comercial vigente: la inicial del repo. */
const lectorComercial = {
  obtener: vi.fn(async () => ({
    id: '00000000-0000-4000-8000-0000000000c1',
    version: 1,
    config: CONFIGURACION_COMERCIAL_INICIAL,
  })),
};

function contexto(role = 'dueno', generador = true) {
  const empresa = {
    id: 'emp-gen',
    isGeneradorCarga: generador,
    isTransportista: !generador,
    status: 'activa',
  };
  const membership = { role };
  return {
    user: { id: 'user-1' },
    memberships: [{ membership, empresa }],
    activeMembership: { membership, empresa },
  };
}

async function app(opts: { valores?: ReturnType<typeof vi.fn>; role?: string } = {}) {
  const { createTripRequestsV2Routes } = await import('../../src/routes/trip-requests-v2.js');
  const valores =
    opts.valores ??
    vi.fn(() => ({
      returning: vi.fn(async () => [
        { id: 'trip-1', trackingCode: 'BOO-AAA111', generadorCargaEmpresaId: 'emp-gen' },
      ]),
    }));
  const db = { insert: vi.fn(() => ({ values: valores })) } as unknown as Db;
  const hono = new Hono();
  hono.use('/trip-requests-v2/*', async (c, next) => {
    c.set('userContext', contexto(opts.role) as never);
    await next();
  });
  hono.route(
    '/trip-requests-v2',
    createTripRequestsV2Routes({ db, logger, lectorComercial: lectorComercial as never }),
  );
  return { hono, valores };
}

function cuerpo(asignacion?: unknown) {
  const inicio = Date.now() + 72 * 3_600_000;
  return {
    origin: { address_raw: 'Av. Apoquindo 5550', region_code: 'XIII' },
    destination: { address_raw: 'Concepción centro', region_code: 'VIII' },
    cargo: { cargo_type: 'carga_seca', weight_kg: 1500 },
    pickup_window: {
      start_at: new Date(inicio).toISOString(),
      end_at: new Date(inicio + 4 * 3_600_000).toISOString(),
    },
    proposed_price_clp: 250000,
    ...(asignacion ? { asignacion } : {}),
  };
}

const publicar = async (hono: Hono, body: unknown) =>
  hono.request('/trip-requests-v2', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  config.ASIGNACION_FORMAS_ACTIVAS = [];
  config.PRICING_V3_ACTIVATED = false;
});

describe('POST /trip-requests-v2 con forma de asignar', () => {
  it('sin el bloque, la carga se guarda automática', async () => {
    const { hono, valores } = await app();
    const res = await publicar(hono, cuerpo());
    expect(res.status).toBe(201);
    expect(valores).toHaveBeenCalledWith(
      expect.objectContaining({
        formaAsignacion: 'automatica',
        plazoEleccionHasta: null,
        invitadosMax: null,
      }),
    );
  });

  it('«Elijo yo» apagada → 422 forma_no_activa y no se guarda nada', async () => {
    const { hono, valores } = await app();
    const res = await publicar(hono, cuerpo({ forma: 'elijo_yo' }));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'forma_no_activa' });
    expect(valores).not.toHaveBeenCalled();
  });

  it('«Elijo yo» encendida: guarda la forma, el plazo y los invitados', async () => {
    config.ASIGNACION_FORMAS_ACTIVAS = ['elijo_yo'];
    const { hono, valores } = await app();
    const res = await publicar(hono, cuerpo({ forma: 'elijo_yo', invitados: 8 }));
    expect(res.status).toBe(201);
    expect(valores).toHaveBeenCalledWith(
      expect.objectContaining({
        formaAsignacion: 'elijo_yo',
        plazoEleccionHasta: expect.any(Date),
        invitadosMax: 8,
      }),
    );
  });

  it('un bloque mal formado → 400', async () => {
    config.ASIGNACION_FORMAS_ACTIVAS = ['elijo_yo'];
    const { hono } = await app();
    expect((await publicar(hono, cuerpo({ forma: 'subasta' }))).status).toBe(400);
    expect((await publicar(hono, cuerpo({ forma: 'elijo_yo', invitados: 0 }))).status).toBe(400);
    expect((await publicar(hono, cuerpo({ forma: 'elijo_yo', plazo_minutos: 5 }))).status).toBe(
      400,
    );
  });
});

describe('POST /trip-requests-v2 con la forma «Directa»', () => {
  const INVITADO = '0b5f4c1e-2a3d-4e6f-8a9b-1c2d3e4f5a6b';
  const directa = (extra: Record<string, unknown> = {}) =>
    cuerpo({ forma: 'directa', transportista_empresa_id: INVITADO, ...extra });

  it('apagada → 422 forma_no_activa', async () => {
    invitadoMock.mockResolvedValue({ conocido: true, disponible: true });
    const { hono, valores } = await app();
    const res = await publicar(hono, directa());
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'forma_no_activa' });
    expect(valores).not.toHaveBeenCalled();
  });

  it('encendida, con un transportista conocido: guarda al invitado, el plazo y la forma siguiente', async () => {
    config.ASIGNACION_FORMAS_ACTIVAS = ['elijo_yo', 'directa'];
    invitadoMock.mockResolvedValue({ conocido: true, disponible: true });
    const { hono, valores } = await app();
    const res = await publicar(hono, directa({ si_no_acepta: 'automatica' }));
    expect(res.status).toBe(201);
    expect(invitadoMock).toHaveBeenCalledWith(expect.anything(), {
      generadorEmpresaId: 'emp-gen',
      transportistaEmpresaId: INVITADO,
    });
    expect(valores).toHaveBeenCalledWith(
      expect.objectContaining({
        formaAsignacion: 'directa',
        transportistaInvitadoEmpresaId: INVITADO,
        formaSiNoAcepta: 'automatica',
        plazoEleccionHasta: expect.any(Date),
        invitadosMax: null,
      }),
    );
  });

  it('un transportista que no es conocido del generador → 422 y no se guarda nada (criterio 8)', async () => {
    config.ASIGNACION_FORMAS_ACTIVAS = ['directa'];
    invitadoMock.mockResolvedValue({ conocido: false, disponible: false });
    const { hono, valores } = await app();
    const res = await publicar(hono, directa());
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'transportista_no_conocido' });
    expect(valores).not.toHaveBeenCalled();
  });

  it('un conocido que hoy no puede recibir cargas → 422 transportista_no_disponible', async () => {
    config.ASIGNACION_FORMAS_ACTIVAS = ['directa'];
    invitadoMock.mockResolvedValue({ conocido: true, disponible: false });
    const { hono } = await app();
    const res = await publicar(hono, directa());
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'transportista_no_disponible' });
  });

  it('sin invitado → 422; con invitado en otra forma, o con un id mal formado → 400', async () => {
    config.ASIGNACION_FORMAS_ACTIVAS = ['elijo_yo', 'directa'];
    const { hono } = await app();
    const sinInvitado = await publicar(hono, cuerpo({ forma: 'directa' }));
    expect(sinInvitado.status).toBe(422);
    expect(await sinInvitado.json()).toMatchObject({ code: 'falta_transportista_invitado' });
    expect(invitadoMock).not.toHaveBeenCalled();
    expect(
      (await publicar(hono, cuerpo({ forma: 'elijo_yo', transportista_empresa_id: INVITADO })))
        .status,
    ).toBe(400);
    expect((await publicar(hono, directa({ transportista_empresa_id: 'no-es-uuid' }))).status).toBe(
      400,
    );
  });
});

describe('GET /trip-requests-v2/transportistas-conocidos', () => {
  it('lista a quién puede invitar el generador de la sesión', async () => {
    conocidosMock.mockResolvedValue([
      {
        empresaId: 'emp-t',
        nombre: 'Transportes Uno',
        viajesEntregados: 3,
        ultimoEntregadoEn: new Date('2026-11-20T15:00:00.000Z'),
      },
    ]);
    const { hono } = await app();
    const res = await hono.request('/trip-requests-v2/transportistas-conocidos');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      transportistas: [
        {
          empresa_id: 'emp-t',
          nombre: 'Transportes Uno',
          viajes_entregados: 3,
          ultimo_entregado_en: '2026-11-20T15:00:00.000Z',
        },
      ],
    });
    expect(conocidosMock).toHaveBeenCalledWith(expect.anything(), {
      generadorEmpresaId: 'emp-gen',
    });
  });
});

describe('GET /trip-requests-v2/formas-asignacion', () => {
  const inicio = () => new Date(Date.now() + 72 * 3_600_000).toISOString();

  it('con todo apagado ofrece solo la automática', async () => {
    const { hono } = await app();
    const res = await hono.request(
      `/trip-requests-v2/formas-asignacion?inicio=${encodeURIComponent(inicio())}`,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ formas: ['automatica'], por_defecto: 'automatica' });
  });

  it('con «Elijo yo» encendida la propone para una carga programada', async () => {
    config.ASIGNACION_FORMAS_ACTIVAS = ['elijo_yo'];
    const { hono } = await app();
    const res = await hono.request(
      `/trip-requests-v2/formas-asignacion?inicio=${encodeURIComponent(inicio())}`,
    );
    expect(await res.json()).toMatchObject({
      modalidad: 'programada',
      formas: ['automatica', 'elijo_yo'],
      por_defecto: 'elijo_yo',
      invitados_por_defecto: 5,
    });
  });

  it('sin fecha válida → 400', async () => {
    const { hono } = await app();
    expect((await hono.request('/trip-requests-v2/formas-asignacion?inicio=mañana')).status).toBe(
      400,
    );
  });
});

describe('GET /trip-requests-v2/:id/postulantes', () => {
  it('devuelve a los postulantes en orden, sin precio ni puntaje', async () => {
    vi.mocked(eleccion.listarPostulantes).mockResolvedValueOnce({
      ok: true,
      viaje: {
        estado: 'esperando_eleccion',
        forma: 'elijo_yo',
        plazoHasta: new Date('2026-12-05T15:00:00Z'),
      },
      postulantes: [
        {
          ofertaId: 'off-a',
          empresaId: 'emp-a',
          empresaNombre: 'Transportes A',
          viajesEnBooster: 12,
          desistimientosTardios: 1,
          retornoConCarga: true,
          camionConTeltonika: true,
          puntaje: 900,
          postuladoEn: new Date('2026-12-04T10:00:00Z'),
        },
      ],
    });
    const { hono } = await app();
    const res = await hono.request('/trip-requests-v2/trip-1/postulantes');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { postulantes: Array<Record<string, unknown>> };
    expect(body).toMatchObject({ estado: 'esperando_eleccion', forma_asignacion: 'elijo_yo' });
    expect(body.postulantes[0]).toMatchObject({
      oferta_id: 'off-a',
      empresa_nombre: 'Transportes A',
      orden: 1,
      viajes_en_booster: 12,
      desistimientos_tardios: 1,
      retorno_con_carga: true,
    });
    expect(body.postulantes[0]).toHaveProperty('anticipo_huella');
    expect(JSON.stringify(body)).not.toMatch(/puntaje|score|precio|price/);
    expect(eleccion.listarPostulantes).toHaveBeenCalledWith(
      expect.objectContaining({ tripId: 'trip-1', generadorEmpresaId: 'emp-gen' }),
    );
  });

  it('carga de otra empresa o inexistente → 404', async () => {
    vi.mocked(eleccion.listarPostulantes).mockResolvedValueOnce({
      ok: false,
      code: 'trip_not_found',
    });
    const { hono } = await app();
    expect((await hono.request('/trip-requests-v2/trip-x/postulantes')).status).toBe(404);
  });
});

describe('POST /trip-requests-v2/:id/elegir', () => {
  const OFERTA = '11111111-1111-4111-8111-111111111111';
  const elegir = async (hono: Hono, body: unknown = { oferta_id: OFERTA }) =>
    hono.request('/trip-requests-v2/trip-1/elegir', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('201 con la asignación, eligiendo como la empresa y el usuario de la sesión', async () => {
    vi.mocked(eleccion.elegirPostulante).mockResolvedValueOnce({
      ok: true,
      assignment: {
        id: 'asg-1',
        tripId: 'trip-1',
        empresaId: 'emp-a',
        status: 'asignado',
        acceptedAt: new Date('2026-12-04T12:00:00Z'),
      } as never,
      reemplazadas: ['off-b'],
    });
    const { hono } = await app();
    const res = await elegir(hono);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      assignment: { id: 'asg-1', empresa_id: 'emp-a', status: 'asignado' },
      postulaciones_sin_efecto: 1,
    });
    expect(eleccion.elegirPostulante).toHaveBeenCalledWith(
      expect.objectContaining({
        tripId: 'trip-1',
        generadorEmpresaId: 'emp-gen',
        offerId: OFERTA,
        userId: 'user-1',
        origen: 'generador',
      }),
    );
  });

  it.each([
    [{ ok: false, code: 'trip_not_found' }, 404],
    [{ ok: false, code: 'trip_no_elegible', estado: 'asignado' }, 409],
    [{ ok: false, code: 'postulacion_no_encontrada' }, 409],
  ] as const)('%j → %i', async (resultado, status) => {
    vi.mocked(eleccion.elegirPostulante).mockResolvedValueOnce(resultado);
    const { hono } = await app();
    const res = await elegir(hono);
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ code: resultado.code });
  });

  it('sin oferta válida en el cuerpo → 400', async () => {
    const { hono } = await app();
    expect((await elegir(hono, { oferta_id: 'no-es-uuid' })).status).toBe(400);
    expect(eleccion.elegirPostulante).not.toHaveBeenCalled();
  });

  it('un visualizador no puede elegir (ADR-095 §5)', async () => {
    const { hono } = await app({ role: 'visualizador' });
    expect((await elegir(hono)).status).toBe(403);
    expect(eleccion.elegirPostulante).not.toHaveBeenCalled();
  });
});

describe('«Pido ofertas» en las rutas del generador (frente 6, ADR-095 §3)', () => {
  const pide = (extra: Record<string, unknown> = {}, precio: number | null = null) => ({
    ...cuerpo({ forma: 'pido_ofertas', ...extra }),
    proposed_price_clp: precio,
  });

  it('con los precios nuevos apagados → 422 precios_nuevos_no_activos y no se guarda nada', async () => {
    config.ASIGNACION_FORMAS_ACTIVAS = ['pido_ofertas'];
    const { hono, valores } = await app();
    const res = await publicar(hono, pide());
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'precios_nuevos_no_activos' });
    expect(valores).not.toHaveBeenCalled();
  });

  it('con los precios nuevos y la forma apagada → 422 forma_no_activa', async () => {
    config.PRICING_V3_ACTIVATED = true;
    const { hono, valores } = await app();
    const res = await publicar(hono, pide());
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'forma_no_activa' });
    expect(valores).not.toHaveBeenCalled();
  });

  it('encendida: guarda la forma, el máximo y la tasa congelada, sin precio', async () => {
    config.ASIGNACION_FORMAS_ACTIVAS = ['pido_ofertas'];
    config.PRICING_V3_ACTIVATED = true;
    const { hono, valores } = await app();
    const res = await publicar(hono, pide({ precio_maximo_clp: 100_000, invitados: 3 }));
    expect(res.status).toBe(201);
    expect(valores).toHaveBeenCalledWith(
      expect.objectContaining({
        formaAsignacion: 'pido_ofertas',
        plazoEleccionHasta: expect.any(Date),
        invitadosMax: 3,
        precioMaximoClp: 100_000,
        proposedPriceClp: null,
        comisionPctAplicada: expect.stringMatching(/^\d+\.\d{2}$/),
      }),
    );
  });

  it('con precio publicado → 422: en esta forma el precio lo ponen las ofertas', async () => {
    config.ASIGNACION_FORMAS_ACTIVAS = ['pido_ofertas'];
    config.PRICING_V3_ACTIVATED = true;
    const { hono, valores } = await app();
    const res = await publicar(hono, pide({}, 250_000));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'precio_no_va_en_pido_ofertas' });
    expect(valores).not.toHaveBeenCalled();
  });

  it('el precio máximo solo va en esta forma, y es un entero mayor que 0 → 400', async () => {
    config.ASIGNACION_FORMAS_ACTIVAS = ['elijo_yo', 'pido_ofertas'];
    config.PRICING_V3_ACTIVATED = true;
    const { hono } = await app();
    expect(
      (await publicar(hono, cuerpo({ forma: 'elijo_yo', precio_maximo_clp: 100_000 }))).status,
    ).toBe(400);
    expect((await publicar(hono, pide({ precio_maximo_clp: 0 }))).status).toBe(400);
    expect((await publicar(hono, pide({ precio_maximo_clp: 1000.5 }))).status).toBe(400);
  });

  it('GET /formas-asignacion la ofrece solo con los precios nuevos encendidos', async () => {
    config.ASIGNACION_FORMAS_ACTIVAS = ['elijo_yo', 'pido_ofertas'];
    const inicio = new Date(Date.now() + 72 * 3_600_000).toISOString();
    const formas = async () => {
      const { hono } = await app();
      const res = await hono.request(
        `/trip-requests-v2/formas-asignacion?inicio=${encodeURIComponent(inicio)}`,
      );
      return ((await res.json()) as { formas: string[] }).formas;
    };
    expect(await formas()).toEqual(['automatica', 'elijo_yo']);
    config.PRICING_V3_ACTIVATED = true;
    expect(await formas()).toEqual(['automatica', 'elijo_yo', 'pido_ofertas']);
  });

  it('GET /:id/postulantes trae el precio del viaje de cada oferta', async () => {
    vi.mocked(eleccion.listarPostulantes).mockResolvedValueOnce({
      ok: true,
      viaje: { estado: 'esperando_eleccion', forma: 'pido_ofertas', plazoHasta: null },
      postulantes: [
        {
          ofertaId: 'off-a',
          empresaId: 'emp-a',
          empresaNombre: 'Transportes A',
          viajesEnBooster: 0,
          desistimientosTardios: 0,
          retornoConCarga: null,
          camionConTeltonika: null,
          puntaje: 900,
          postuladoEn: null,
          precioViajeClp: 100_000,
        },
      ],
    });
    const { hono } = await app();
    const res = await hono.request('/trip-requests-v2/trip-1/postulantes');
    const body = (await res.json()) as { postulantes: Array<Record<string, unknown>> };
    expect(body.postulantes[0]).toMatchObject({ oferta_id: 'off-a', precio_viaje_clp: 100_000 });
  });
});
