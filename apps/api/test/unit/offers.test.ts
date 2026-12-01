import { Hono } from 'hono';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db/client.js';
import type { EmpresaRow, MembershipRow, UserRow } from '../../src/db/schema.js';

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

vi.mock('../../src/services/offer-actions.js', () => {
  return {
    acceptOffer: vi.fn(),
    rejectOffer: vi.fn(),
    OfferNotFoundError: class extends Error {
      constructor(public readonly offerId: string) {
        super(`Offer ${offerId} not found`);
        this.name = 'OfferNotFoundError';
      }
    },
    OfferNotOwnedError: class extends Error {
      constructor(
        public readonly offerId: string,
        public readonly empresaId: string,
      ) {
        super(`Offer ${offerId} not owned by ${empresaId}`);
        this.name = 'OfferNotOwnedError';
      }
    },
    OfferNotPendingError: class extends Error {
      constructor(
        public readonly offerId: string,
        public readonly status: string,
      ) {
        super(`Offer ${offerId} status=${status}`);
        this.name = 'OfferNotPendingError';
      }
    },
    OfferExpiredError: class extends Error {
      constructor(public readonly offerId: string) {
        super(`Offer ${offerId} expired`);
        this.name = 'OfferExpiredError';
      }
    },
    TripNotAcceptableError: class extends Error {
      constructor(
        public readonly tripId: string,
        public readonly tripStatus: string,
      ) {
        super(`Trip ${tripId} status=${tripStatus}`);
        this.name = 'TripNotAcceptableError';
      }
    },
    PrecioDeOfertaError: class extends Error {
      constructor(
        public readonly code: string,
        public readonly maximoNetoClp: number | null = null,
      ) {
        super(`Precio no válido: ${code}`);
        this.name = 'PrecioDeOfertaError';
      }
    },
  };
});

const rechazoDirectaMock = vi.fn(async () => false);
const reemplazoMock = vi.fn(async () => ({ ofertas: 2 }));
vi.mock('../../src/services/asignacion-directa.js', () => ({
  alRechazarInvitacion: (...a: unknown[]) => rechazoDirectaMock(...(a as [])),
}));
vi.mock('../../src/services/buscar-reemplazo.js', () => ({
  buscarReemplazo: (...a: unknown[]) => reemplazoMock(...(a as [])),
}));
vi.mock('../../src/services/eleccion-transportista.js', () => ({
  retirarPostulacion: vi.fn(),
}));

const noop = (): void => undefined;
const noopLogger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => noopLogger,
} as unknown as Parameters<
  typeof import('../../src/routes/offers.js').createOfferRoutes
>[0]['logger'];

interface UserContextOpts {
  isTransportista?: boolean;
  empresaId?: string;
  withActiveMembership?: boolean;
  role?: string;
  puedeAceptarOfertas?: boolean;
}
function buildUserContext(opts: UserContextOpts = {}) {
  const empresa = {
    id: opts.empresaId ?? 'emp-carrier-1',
    isTransportista: opts.isTransportista ?? true,
    isGeneradorCarga: false,
    status: 'activa',
  };
  return {
    user: { id: 'user-1' } as Pick<UserRow, 'id'>,
    memberships: [
      {
        membership: { role: 'dueno' } as Pick<MembershipRow, 'role'>,
        empresa: empresa as Pick<
          EmpresaRow,
          'id' | 'isTransportista' | 'isGeneradorCarga' | 'status'
        >,
      },
    ],
    activeMembership:
      opts.withActiveMembership === false
        ? null
        : {
            membership: {
              role: opts.role ?? 'dueno',
              puedeAceptarOfertas: opts.puedeAceptarOfertas ?? false,
            } as Pick<MembershipRow, 'role' | 'puedeAceptarOfertas'>,
            empresa: empresa as Pick<
              EmpresaRow,
              'id' | 'isTransportista' | 'isGeneradorCarga' | 'status'
            >,
          },
  };
}

function makeStubDbForList(rows: unknown[]): Db {
  return {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        innerJoin: vi.fn(() => ({
          leftJoin: vi.fn(() => ({
            where: vi.fn(() => ({
              orderBy: vi.fn(async () => rows),
            })),
          })),
        })),
      })),
    })),
  } as unknown as Db;
}

async function buildAppWith(opts: {
  db: Db;
  userContext: ReturnType<typeof buildUserContext> | null;
}) {
  const { createOfferRoutes } = await import('../../src/routes/offers.js');
  const app = new Hono();
  app.use('/offers/*', async (c, next) => {
    if (opts.userContext) {
      c.set('userContext', opts.userContext as unknown as Parameters<typeof c.set>[1]);
    }
    await next();
  });
  app.route('/offers', createOfferRoutes({ db: opts.db, logger: noopLogger }));
  return app;
}

describe('GET /offers/mine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('500 si no hay userContext', async () => {
    const app = await buildAppWith({ db: makeStubDbForList([]), userContext: null });
    const res = await app.request('/offers/mine');
    expect(res.status).toBe(500);
  });

  it('403 si activeMembership es null', async () => {
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext({ withActiveMembership: false }),
    });
    const res = await app.request('/offers/mine');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'no_active_empresa',
      code: 'no_active_empresa',
    });
  });

  it('403 si la empresa no es transportista', async () => {
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext({ isTransportista: false }),
    });
    const res = await app.request('/offers/mine');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'not_a_carrier', code: 'not_a_carrier' });
  });

  it('200 con lista vacía', async () => {
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/mine');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ offers: [] });
  });

  it('200 con offers shape correcto + score normalizado', async () => {
    const rows = [
      {
        offer: {
          id: 'off-1',
          status: 'pendiente',
          score: 850,
          proposedPriceClp: 100000,
          suggestedVehicleId: 'veh-1',
          sentAt: new Date('2026-04-30T12:00:00Z'),
          expiresAt: new Date('2026-04-30T13:00:00Z'),
          respondedAt: null,
          rejectionReason: null,
        },
        trip: {
          id: 'trip-1',
          trackingCode: 'BOO-AAA111',
          status: 'ofertas_enviadas',
          originAddressRaw: 'Apoquindo 5550',
          originRegionCode: 'XIII',
          destinationAddressRaw: 'Concepción centro',
          destinationRegionCode: 'VIII',
          cargoType: 'carga_seca',
          cargoWeightKg: 1500,
          pickupWindowStart: new Date('2026-05-05T08:00:00Z'),
          pickupWindowEnd: new Date('2026-05-05T18:00:00Z'),
        },
        vehiculoId: 'veh-1',
        teltonikaImei: '356307042441013',
        teltonikaImeiEspejo: null,
      },
    ];
    const app = await buildAppWith({
      db: makeStubDbForList(rows),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/mine');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      offers: Array<{
        id: string;
        score: number;
        trip_request: { tracking_code: string };
        anticipo_huella: { presentacion: string } | null;
      }>;
    };
    // .specs/frente2-cierre D4 — el camión sugerido tiene Teltonika.
    expect(body.offers[0]?.anticipo_huella?.presentacion).toBe('medido_teltonika');
    expect(body.offers.length).toBe(1);
    expect(body.offers[0]?.id).toBe('off-1');
    expect(body.offers[0]?.score).toBe(0.85);
    expect(body.offers[0]?.trip_request.tracking_code).toBe('BOO-AAA111');
  });
});

describe('POST /offers/:id/accept', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('happy path 201 con offer + assignment + supersedes', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockResolvedValueOnce({
      offer: {
        id: 'off-1',
        status: 'aceptada',
        respondedAt: new Date('2026-04-30T12:30:00Z'),
      } as Awaited<ReturnType<typeof actions.acceptOffer>>['offer'],
      assignment: {
        id: 'asg-1',
        tripId: 'trip-1',
        status: 'asignado',
        agreedPriceClp: 100000,
        acceptedAt: new Date('2026-04-30T12:30:00Z'),
        vehicleId: 'veh-1',
      } as Awaited<ReturnType<typeof actions.acceptOffer>>['assignment'],
      supersededOfferIds: ['off-2', 'off-3'],
    });

    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/off-1/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      offer: { status: string };
      assignment: { id: string; status: string };
      superseded_offer_ids: string[];
    };
    expect(body.offer.status).toBe('aceptada');
    expect(body.assignment.id).toBe('asg-1');
    expect(body.superseded_offer_ids).toEqual(['off-2', 'off-3']);
  });

  it('404 OfferNotFoundError', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockRejectedValueOnce(new actions.OfferNotFoundError('off-x'));
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/off-x/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(404);
  });

  it('403 OfferNotOwnedError', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockRejectedValueOnce(
      new actions.OfferNotOwnedError('off-y', 'emp-other'),
    );
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/off-y/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(403);
  });

  it('409 OfferNotPendingError', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockRejectedValueOnce(
      new actions.OfferNotPendingError('off-z', 'rechazada'),
    );
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/off-z/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(409);
  });

  it('409 OfferExpiredError', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockRejectedValueOnce(new actions.OfferExpiredError('off-w'));
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/off-w/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(409);
  });

  it('409 trip_already_assigned si el guard ve el trip ya asignado (contrato web preservado)', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockRejectedValueOnce(
      new actions.TripNotAcceptableError('trip-a', 'asignado'),
    );
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/off-a/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('trip_already_assigned');
  });

  it('409 trip_not_acceptable si el trip está cancelado (TripNotAcceptableError)', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockRejectedValueOnce(
      new actions.TripNotAcceptableError('trip-c', 'cancelado'),
    );
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/off-c/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code: string; trip_status: string };
    expect(body.code).toBe('trip_not_acceptable');
    expect(body.trip_status).toBe('cancelado');
  });

  it('409 trip_already_assigned por race condition (UNIQUE)', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockRejectedValueOnce(
      new Error('duplicate key value violates unique constraint'),
    );
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/off-r/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'trip_already_assigned',
      code: 'trip_already_assigned',
    });
  });
});

describe('ADR-095: postular y retirar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  const post = async (ruta: string, role = 'dueno') => {
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext({ role }),
    });
    return app.request(ruta, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
  };

  it('aceptar en una carga «Elijo yo» responde 200 postulada, sin asignación', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockResolvedValueOnce({
      postulada: true,
      tripId: 'trip-1',
      offer: {
        id: 'off-1',
        status: 'postulada',
        respondedAt: new Date('2026-12-01T12:30:00Z'),
      } as Awaited<ReturnType<typeof actions.acceptOffer>>['offer'],
    });
    const res = await post('/offers/off-1/accept');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      postulada: true,
      offer: { id: 'off-1', status: 'postulada' },
      assignment: null,
      superseded_offer_ids: [],
    });
  });

  it('retirar: 200 cuando se retira, con la empresa y el usuario de la sesión', async () => {
    const eleccion = await import('../../src/services/eleccion-transportista.js');
    vi.mocked(eleccion.retirarPostulacion).mockResolvedValueOnce({ ok: true });
    const res = await post('/offers/off-1/retirar');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ offer: { id: 'off-1', status: 'retirada' } });
    expect(eleccion.retirarPostulacion).toHaveBeenCalledWith(
      expect.objectContaining({ offerId: 'off-1', empresaId: 'emp-carrier-1', userId: 'user-1' }),
    );
  });

  it.each([
    [{ ok: false, code: 'offer_not_found' }, 404],
    [{ ok: false, code: 'offer_forbidden' }, 403],
    [{ ok: false, code: 'no_postulada', status: 'elegida' }, 409],
  ] as const)('retirar: %j → %i', async (resultado, status) => {
    const eleccion = await import('../../src/services/eleccion-transportista.js');
    vi.mocked(eleccion.retirarPostulacion).mockResolvedValueOnce(resultado);
    const res = await post('/offers/off-1/retirar');
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ code: resultado.code });
  });

  it('un conductor no puede retirar (ADR-095 §5)', async () => {
    const eleccion = await import('../../src/services/eleccion-transportista.js');
    const res = await post('/offers/off-1/retirar', 'conductor');
    expect(res.status).toBe(403);
    expect(eleccion.retirarPostulacion).not.toHaveBeenCalled();
  });
});

describe('POST /offers/:id/accept — permisos por rol', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  const aceptar = async (role: string, puedeAceptarOfertas = false) => {
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext({ role, puedeAceptarOfertas }),
    });
    return app.request('/offers/off-1/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
  };

  it.each([
    ['visualizador', false],
    ['conductor', false],
    ['despachador', false],
  ] as const)('%s (permiso de ofertas=%s) → 403 capability_denied', async (role, permiso) => {
    const actions = await import('../../src/services/offer-actions.js');
    const res = await aceptar(role, permiso);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'forbidden',
      code: 'capability_denied',
      capability: 'puedeAceptarOferta',
    });
    expect(actions.acceptOffer).not.toHaveBeenCalled();
  });

  it.each([
    ['dueno', false],
    ['admin', false],
    ['despachador', true],
  ] as const)('%s (permiso de ofertas=%s) → llega a aceptar la oferta', async (role, permiso) => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockRejectedValueOnce(new actions.OfferNotFoundError('off-1'));
    const res = await aceptar(role, permiso);
    expect(res.status).toBe(404);
    expect(actions.acceptOffer).toHaveBeenCalledTimes(1);
  });
});

describe('POST /offers/:id/reject — permisos por rol', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  const rechazar = async (role: string, puedeAceptarOfertas = false) => {
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext({ role, puedeAceptarOfertas }),
    });
    return app.request('/offers/off-1/reject', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
  };

  it.each([
    ['visualizador', false],
    ['conductor', false],
    ['despachador', false],
  ] as const)('%s (permiso de ofertas=%s) → 403 capability_denied', async (role, permiso) => {
    const actions = await import('../../src/services/offer-actions.js');
    const res = await rechazar(role, permiso);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'forbidden',
      code: 'capability_denied',
      capability: 'puedeAceptarOferta',
    });
    expect(actions.rejectOffer).not.toHaveBeenCalled();
  });

  it.each([
    ['dueno', false],
    ['admin', false],
    ['despachador', true],
  ] as const)('%s (permiso de ofertas=%s) → puede rechazar la oferta', async (role, permiso) => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.rejectOffer).mockResolvedValueOnce({
      id: 'off-1',
      status: 'rechazada',
      respondedAt: new Date(),
      rejectionReason: null,
    } as Awaited<ReturnType<typeof actions.rejectOffer>>);
    const res = await rechazar(role, permiso);
    expect(res.status).toBe(200);
    expect(actions.rejectOffer).toHaveBeenCalledTimes(1);
  });

  it('rechazar la invitación de una carga «Directa» la manda a buscar transportista', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.rejectOffer).mockResolvedValueOnce({
      id: 'off-1',
      tripId: 'trip-directa',
      status: 'rechazada',
      respondedAt: new Date(),
      rejectionReason: null,
    } as Awaited<ReturnType<typeof actions.rejectOffer>>);
    rechazoDirectaMock.mockResolvedValueOnce(true);
    const res = await rechazar('dueno', false);
    expect(res.status).toBe(200);
    expect(rechazoDirectaMock).toHaveBeenCalledWith(expect.anything(), {
      tripId: 'trip-directa',
      empresaId: expect.any(String),
    });
    expect(reemplazoMock).toHaveBeenCalledWith(expect.objectContaining({ tripId: 'trip-directa' }));
  });

  it('rechazar una oferta común no relanza el matching', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.rejectOffer).mockResolvedValueOnce({
      id: 'off-1',
      tripId: 'trip-1',
      status: 'rechazada',
      respondedAt: new Date(),
      rejectionReason: null,
    } as Awaited<ReturnType<typeof actions.rejectOffer>>);
    const res = await rechazar('dueno', false);
    expect(res.status).toBe(200);
    expect(reemplazoMock).not.toHaveBeenCalled();
  });
});

describe('POST /offers/:id/reject', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('200 con razón', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.rejectOffer).mockResolvedValueOnce({
      id: 'off-1',
      status: 'rechazada',
      respondedAt: new Date(),
      rejectionReason: 'Sin chofer disponible',
    } as Awaited<ReturnType<typeof actions.rejectOffer>>);

    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/off-1/reject', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'Sin chofer disponible' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      offer: { status: string; rejection_reason: string | null };
    };
    expect(body.offer.status).toBe('rechazada');
    expect(body.offer.rejection_reason).toBe('Sin chofer disponible');
  });

  it('200 sin razón (body vacío válido)', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.rejectOffer).mockResolvedValueOnce({
      id: 'off-2',
      status: 'rechazada',
      respondedAt: new Date(),
      rejectionReason: null,
    } as Awaited<ReturnType<typeof actions.rejectOffer>>);

    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/off-2/reject', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
  });

  it('409 OfferNotPendingError', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.rejectOffer).mockRejectedValueOnce(
      new actions.OfferNotPendingError('off-x', 'aceptada'),
    );
    const app = await buildAppWith({
      db: makeStubDbForList([]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/off-x/reject', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(409);
  });
});

describe('«Pido ofertas» en /offers (ADR-095 §3)', () => {
  const aceptar = async (cuerpo: unknown) => {
    const app = await buildAppWith({ db: makeStubDbForList([]), userContext: buildUserContext() });
    return await app.request('/offers/off-1/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
  };

  it('el precio que pide el transportista llega al servicio', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockResolvedValueOnce({
      postulada: true,
      tripId: 'trip-1',
      offer: { id: 'off-1', status: 'postulada', respondedAt: new Date() },
    } as never);
    const res = await aceptar({ precio_neto_clp: 95_000 });
    expect(res.status).toBe(200);
    expect(vi.mocked(actions.acceptOffer).mock.lastCall?.[0]).toMatchObject({
      offerId: 'off-1',
      precioNetoClp: 95_000,
    });
  });

  it('422 falta_precio cuando la carga pide ofertas y no viene precio', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockRejectedValueOnce(
      new actions.PrecioDeOfertaError('falta_precio'),
    );
    const res = await aceptar({});
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'falta_precio', code: 'falta_precio' });
  });

  it('422 oferta_sobre_el_maximo, con el tope que ve el transportista', async () => {
    const actions = await import('../../src/services/offer-actions.js');
    vi.mocked(actions.acceptOffer).mockRejectedValueOnce(
      new actions.PrecioDeOfertaError('oferta_sobre_el_maximo', 95_000),
    );
    const res = await aceptar({ precio_neto_clp: 99_000 });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: 'oferta_sobre_el_maximo',
      code: 'oferta_sobre_el_maximo',
      maximo_a_recibir_clp: 95_000,
    });
  });

  it.each([0, -5, 1.5, '95000'])('400 con un precio de %s', async (precio) => {
    expect((await aceptar({ precio_neto_clp: precio })).status).toBe(400);
  });

  it('la lista trae la invitación sin precio y el tope convertido a lo que recibe', async () => {
    const app = await buildAppWith({
      db: makeStubDbForList([
        {
          offer: {
            id: 'off-9',
            status: 'pendiente',
            score: 500,
            proposedPriceClp: null,
            suggestedVehicleId: null,
            sentAt: new Date('2026-12-01T12:00:00Z'),
            expiresAt: new Date('2026-12-02T12:00:00Z'),
            respondedAt: null,
            rejectionReason: null,
          },
          trip: {
            id: 'trip-9',
            trackingCode: 'BOO-PID001',
            status: 'ofertas_enviadas',
            formaAsignacion: 'pido_ofertas',
            plazoEleccionHasta: new Date('2026-12-02T12:00:00Z'),
            comisionPctAplicada: '5.00',
            precioMaximoClp: 100_000,
          },
          vehiculoId: null,
          teltonikaImei: null,
          teltonikaImeiEspejo: null,
        },
      ]),
      userContext: buildUserContext(),
    });
    const res = await app.request('/offers/mine');
    const texto = await res.text();
    const body = JSON.parse(texto) as {
      offers: Array<{
        proposed_price_clp: number | null;
        trip_request: { forma_asignacion: string; maximo_a_recibir_clp: number | null };
      }>;
    };
    expect(body.offers[0]?.proposed_price_clp).toBeNull();
    expect(body.offers[0]?.trip_request).toMatchObject({
      forma_asignacion: 'pido_ofertas',
      maximo_a_recibir_clp: 95_000,
    });
    // El máximo del generador (precio del viaje) no sale hacia el transportista.
    expect(texto).not.toContain('100000');
  });
});
