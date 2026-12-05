import { Hono } from 'hono';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.GOOGLE_CLOUD_PROJECT = 'test';
});

// Mock confirmarEntregaViaje porque es la pieza central que ya tenemos
// cubierta por sus propios tests; aquí solo validamos el wiring del route.
vi.mock('../../src/services/confirmar-entrega-viaje.js', () => ({
  confirmarEntregaViaje: vi.fn(),
}));
// La llegada al destino lee la posición en vivo; aquí se fija su resultado.
const resolverEvidenciaMock = vi.hoisted(() => vi.fn());
vi.mock('../../src/services/resolver-evidencia-entrega.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/services/resolver-evidencia-entrega.js')>()),
  resolverEvidenciaEntrega: resolverEvidenciaMock,
}));
vi.mock('../../src/services/reportar-incidente.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/reportar-incidente.js')>();
  return {
    ...actual,
    reportarIncidente: vi.fn(),
  };
});
vi.mock('../../src/services/confirmar-recogida-viaje.js', () => ({
  confirmarRecogidaViaje: vi.fn(),
}));
// Mock asignar-conductor para validar el wire HTTP por separado del
// servicio (que ya tiene su propio test file). Importamos las clases de
// error reales para que el route las pueda detectar via instanceof.
vi.mock('../../src/services/asignar-conductor-a-assignment.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/services/asignar-conductor-a-assignment.js')>();
  return {
    ...actual,
    asignarConductorAAssignment: vi.fn(),
  };
});

// Observabilidad del endpoint de recogida (T7 del plan medicion-huella-segmento):
// el counter y el span se capturan con spies para poder asertar que el endpoint
// los emite; el meter/tracer reales son no-op en tests y no dejan rastro.
const { counterSpies } = vi.hoisted(() => ({
  counterSpies: new Map<string, { add: ReturnType<typeof vi.fn> }>(),
}));
vi.mock('../../src/observability/business-metrics.js', () => ({
  getBusinessCounter: vi.fn((name: string) => {
    let counter = counterSpies.get(name);
    if (!counter) {
      counter = { add: vi.fn() };
      counterSpies.set(name, counter);
    }
    return counter;
  }),
}));
vi.mock('../../src/observability/business-span.js', () => ({
  withBusinessSpan: vi.fn(
    async (_opts: unknown, fn: (span: { setAttributes: () => void }) => Promise<unknown>) =>
      fn({ setAttributes: vi.fn() }),
  ),
  setResultAttributes: vi.fn(),
}));
const { withBusinessSpan } = await import('../../src/observability/business-span.js');

const { confirmarEntregaViaje } = await import('../../src/services/confirmar-entrega-viaje.js');
const { reportarIncidente } = await import('../../src/services/reportar-incidente.js');
const { confirmarRecogidaViaje } = await import('../../src/services/confirmar-recogida-viaje.js');
const {
  asignarConductorAAssignment,
  AssignmentNotFoundError,
  AssignmentNotMutableError,
  AssignmentNotOwnedError,
  DriverNotInCarrierError,
  VehicleNotAssignableError,
} = await import('../../src/services/asignar-conductor-a-assignment.js');

const noop = (): void => undefined;
const noopLogger = {
  trace: noop,
  debug: noop,
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: noop,
  child: () => noopLogger,
} as never;

interface DbQueues {
  selects?: unknown[][];
}

function makeDb(queues: DbQueues = {}) {
  const selects = [...(queues.selects ?? [])];

  const buildSelectChain = () => {
    const chain: Record<string, unknown> = {
      from: vi.fn(() => chain),
      where: vi.fn(() => chain),
      innerJoin: vi.fn(() => chain),
      leftJoin: vi.fn(() => chain),
      groupBy: vi.fn(() => chain),
      orderBy: vi.fn(() => chain),
      limit: vi.fn(async () => selects.shift() ?? []),
      // Las queries de listado terminan en `.orderBy()` (sin `limit`), así que
      // la cadena tiene que ser awaitable por sí misma, no solo vía `limit`.
      then: (resolve: (v: unknown) => unknown) => resolve(selects.shift() ?? []),
    };
    return chain;
  };

  const insertValues = vi.fn(async () => undefined);
  return {
    select: vi.fn(() => buildSelectChain()),
    insert: vi.fn(() => ({ values: insertValues })),
    /** Spy sobre `.values(...)` del insert (driver-position persiste la posición). */
    insertValues,
  };
}

const ASSIGNMENT_ID = 'assign-uuid-1';
const TRIP_ID = 'trip-uuid-1';
const CARRIER_EMP = 'carrier-emp';
const USER_ID = 'user-uuid';

const ASSIGNMENT_DETAIL_ROW = {
  assignmentId: ASSIGNMENT_ID,
  assignmentStatus: 'asignado',
  agreedPriceClp: 250000,
  acceptedAt: new Date('2026-05-01T10:00:00Z'),
  pickedUpAt: null,
  deliveredAt: null,
  cancelledAt: null,
  cancelledByActor: null,
  cancellationReason: null,
  empresaIdAssign: CARRIER_EMP,
  empresaLegalName: 'Carrier SpA',
  vehicleId: 'veh-uuid',
  vehiclePlate: 'AB-CD-12',
  vehicleStatus: 'activo',
  vehicleType: 'camion_pequeno',
  vehicleCapacityKg: 5000,
  driverUserId: 'driver-uuid',
  driverName: 'Pedro Conductor',
  tripId: TRIP_ID,
  trackingCode: 'TR-1',
  tripStatus: 'asignado',
  originAddressRaw: 'Av. X 100',
  originRegionCode: 'RM',
  destinationAddressRaw: 'Pto Vpo',
  destinationRegionCode: 'V',
  cargoType: 'carga_seca',
  cargoWeightKg: 5000,
  cargoVolumeM3: null,
  pickupWindowStart: new Date('2026-05-01T08:00:00Z'),
  pickupWindowEnd: new Date('2026-05-01T12:00:00Z'),
  proposedPriceClp: 250000,
  shipperLegalName: 'Shipper SpA',
  consigneeName: 'Bodega',
  consigneeWhatsappE164: '+56911111111',
  notes: 'Andén 4',
  reference: 'PO-1',
};

async function buildApp(opts: { db: unknown; certConfig?: unknown }) {
  const { createAssignmentsRoutes } = await import('../../src/routes/assignments.js');
  const app = new Hono();
  app.use('/assignments/*', async (c, next) => {
    const ctxHeader = c.req.header('x-test-userctx');
    if (ctxHeader) {
      c.set('userContext', JSON.parse(ctxHeader));
    }
    await next();
  });
  app.route(
    '/assignments',
    createAssignmentsRoutes({
      db: opts.db as never,
      logger: noopLogger,
      certConfig: opts.certConfig as never,
      // T9: radio del geofence del origen (prod: config.GEOFENCE_RADIUS_M).
      geofenceRadiusM: 150,
    }),
  );
  return app;
}

const VALID_CTX = JSON.stringify({
  user: { id: USER_ID },
  activeMembership: {
    empresa: { id: CARRIER_EMP, isTransportista: true, status: 'activa' },
    membership: { role: 'dueno' },
  },
});

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.clearAllMocks();
});

describe('GET /assignments/:id', () => {
  it('sin userContext → 401 unauthorized', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`);
    expect(res.status).toBe(401);
  });

  it('sin activeMembership → 403 no_active_empresa', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: {
        'x-test-userctx': JSON.stringify({ user: { id: 'u' }, activeMembership: null }),
      },
    });
    expect(res.status).toBe(403);
    expect((await res.json()) as { code: string }).toEqual(
      expect.objectContaining({ code: 'no_active_empresa' }),
    );
  });

  it('empresa no es transportista → 403 not_a_carrier', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: {
        'x-test-userctx': JSON.stringify({
          user: { id: 'u' },
          activeMembership: {
            empresa: { id: 'e', isTransportista: false, status: 'activa' },
          },
        }),
      },
    });
    expect(res.status).toBe(403);
    expect((await res.json()) as { code: string }).toEqual(
      expect.objectContaining({ code: 'not_a_carrier' }),
    );
  });

  it('empresa no activa → 403 empresa_not_active', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: {
        'x-test-userctx': JSON.stringify({
          user: { id: 'u' },
          activeMembership: {
            empresa: { id: 'e', isTransportista: true, status: 'pendiente_verificacion' },
          },
        }),
      },
    });
    expect(res.status).toBe(403);
    expect((await res.json()) as { code: string }).toEqual(
      expect.objectContaining({ code: 'empresa_not_active' }),
    );
  });

  it('assignment no existe → 404', async () => {
    const db = makeDb({ selects: [[]] });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(404);
  });

  it('assignment de OTRA empresa → 403 forbidden_owner_mismatch', async () => {
    const db = makeDb({
      selects: [[{ ...ASSIGNMENT_DETAIL_ROW, empresaIdAssign: 'OTRA-empresa' }]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(403);
  });

  // editar-anular-cargas §6.11 / §12-P7: la oficina ve el cambio; el conductor solo que existe.
  const SOLICITUD_ROW = {
    id: '6f1c2a7e-4b2d-4c55-9a7b-1d2e3f4a5b6c',
    tripId: TRIP_ID,
    assignmentId: ASSIGNMENT_ID,
    requestedByUserId: 'gen-user',
    status: 'pendiente',
    changes: { weight_kg: 2000 },
    previousValues: { weight_kg: 1000 },
    respondedByUserId: null,
    respondedAt: null,
    responseReason: null,
    invalidationReason: null,
    lastReminderAt: null,
    remindersSent: 0,
    createdAt: new Date('2026-11-09T15:00:00Z'),
    closedAt: null,
  };

  it('expone la capacidad del vehículo asignado (y null sin vehículo)', async () => {
    const conVehiculo = makeDb({ selects: [[ASSIGNMENT_DETAIL_ROW], [], []] });
    const app1 = await buildApp({ db: conVehiculo });
    const r1 = (await (
      await app1.request(`/assignments/${ASSIGNMENT_ID}`, {
        headers: { 'x-test-userctx': VALID_CTX },
      })
    ).json()) as { assignment: { vehicle_capacity_kg: number | null } };
    expect(r1.assignment.vehicle_capacity_kg).toBe(5000);
    const sinVehiculo = makeDb({ selects: [[{ ...ASSIGNMENT_DETAIL_ROW, vehicleId: null }], []] });
    const app2 = await buildApp({ db: sinVehiculo });
    const r2 = (await (
      await app2.request(`/assignments/${ASSIGNMENT_ID}`, {
        headers: { 'x-test-userctx': VALID_CTX },
      })
    ).json()) as { assignment: { vehicle_capacity_kg: number | null } };
    expect(r2.assignment.vehicle_capacity_kg).toBeNull();
  });

  it('con cambio pendiente, la oficina ve el diff completo', async () => {
    const db = makeDb({
      selects: [[{ ...ASSIGNMENT_DETAIL_ROW, vehicleId: null }], [SOLICITUD_ROW]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    const body = (await res.json()) as { trip_request: { cambio_pendiente: unknown } };
    expect(body.trip_request.cambio_pendiente).toEqual({
      existe: true,
      id: SOLICITUD_ROW.id,
      cambios: { weight_kg: 2000 },
      valores_anteriores: { weight_kg: 1000 },
      creado_en: '2026-11-09T15:00:00.000Z',
    });
  });

  it('con cambio pendiente, el conductor solo sabe que existe, sin los datos propuestos', async () => {
    const db = makeDb({
      selects: [
        [{ ...ASSIGNMENT_DETAIL_ROW, vehicleId: null, driverUserId: USER_ID }],
        [SOLICITUD_ROW],
      ],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: {
        'x-test-userctx': JSON.stringify({
          user: { id: USER_ID },
          activeMembership: {
            empresa: { id: CARRIER_EMP, isTransportista: true, status: 'activa' },
            membership: { role: 'conductor' },
          },
        }),
      },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { trip_request: { cambio_pendiente: unknown } };
    expect(body.trip_request.cambio_pendiente).toEqual({
      existe: true,
      creado_en: '2026-11-09T15:00:00.000Z',
    });
  });

  it('cancelado por el generador: expone fecha, autor y motivo (editar-anular-cargas §9)', async () => {
    const db = makeDb({
      selects: [
        [
          {
            ...ASSIGNMENT_DETAIL_ROW,
            vehicleId: null,
            assignmentStatus: 'cancelado',
            tripStatus: 'cancelado',
            cancelledAt: new Date('2026-11-09T16:00:00Z'),
            cancelledByActor: 'generador_carga',
            cancellationReason: 'El cliente postergó el pedido',
          },
        ],
      ],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { assignment: Record<string, unknown> };
    expect(body.assignment).toMatchObject({
      cancelled_at: '2026-11-09T16:00:00.000Z',
      cancelled_by_actor: 'generador_carga',
      cancellation_reason: 'El cliente postergó el pedido',
    });
  });

  // ADR-094, frente 3 (criterio 5): el transportista no recibe el precio del viaje.
  it('carga con tasa congelada: el detalle lleva lo que recibe el transportista, no el precio del viaje', async () => {
    const db = makeDb({
      selects: [
        [
          {
            ...ASSIGNMENT_DETAIL_ROW,
            vehicleId: null,
            proposedPriceClp: 100_000,
            comisionPctAplicada: '5.00',
            agreedPriceClp: 95_000,
          },
        ],
      ],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(200);
    const texto = await res.text();
    const body = JSON.parse(texto) as {
      trip_request: { proposed_price_clp: number };
      assignment: { agreed_price_clp: number };
    };
    expect(body.trip_request.proposed_price_clp).toBe(95_000);
    expect(body.assignment.agreed_price_clp).toBe(95_000);
    expect(texto).not.toContain('100000');
  });

  it('carga sin tasa congelada: el precio publicado pasa sin cambio', async () => {
    const db = makeDb({
      selects: [[{ ...ASSIGNMENT_DETAIL_ROW, vehicleId: null, comisionPctAplicada: null }]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    const body = (await res.json()) as { trip_request: { proposed_price_clp: number } };
    expect(body.trip_request.proposed_price_clp).toBe(250_000);
  });

  it('happy path: retorna trip_request + assignment + ubicacion_actual null si no hay vehículo', async () => {
    const db = makeDb({
      selects: [[{ ...ASSIGNMENT_DETAIL_ROW, vehicleId: null }]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      trip_request: { tracking_code: string };
      assignment: { ubicacion_actual: unknown };
    };
    expect(body.trip_request.tracking_code).toBe('TR-1');
    // editar-anular-cargas §12-P4: la transportista ve contacto, notas y referencia.
    expect(body.trip_request).toMatchObject({
      consignee: { name: 'Bodega', phone_e164: '+56911111111' },
      notes: 'Andén 4',
      reference: 'PO-1',
    });
    expect(body.assignment.ubicacion_actual).toBeNull();
    const assignment = (
      body as { assignment: { driver_user_id: string | null; vehicle_id: string | null } }
    ).assignment;
    expect(assignment.driver_user_id).toBe('driver-uuid');
    expect(assignment.vehicle_id).toBeNull();
    expect((body.assignment as { empresa_id?: string }).empresa_id).toBe(CARRIER_EMP);
    expect((body.assignment as { vehicle_status?: string | null }).vehicle_status).toBeNull();
  });

  it('happy path con telemetría: retorna ubicacion_actual con last point', async () => {
    const db = makeDb({
      selects: [
        [ASSIGNMENT_DETAIL_ROW],
        // Viaje asignado: lectura de la solicitud de cambio pendiente (ninguna).
        [],
        [
          {
            timestampDevice: new Date('2026-05-10T10:30:00Z'),
            latitude: '-33.45',
            longitude: '-70.65',
            speedKmh: 85,
            angleDeg: 180,
          },
        ],
      ],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    const body = (await res.json()) as {
      assignment: { ubicacion_actual: { latitude: number; longitude: number; speed_kmh: number } };
    };
    expect(body.assignment.ubicacion_actual?.latitude).toBeCloseTo(-33.45);
    expect(body.assignment.ubicacion_actual?.speed_kmh).toBe(85);
    expect((body.assignment as { vehicle_status?: string | null }).vehicle_status).toBe('activo');
  });

  // .specs/posicion-detalle-asignacion-por-estado
  const PUNTO = {
    timestampDevice: new Date('2026-05-10T10:30:00Z'),
    latitude: '-33.45',
    longitude: '-70.65',
    speedKmh: 85,
    angleDeg: 180,
  };

  it.each(['entregado', 'cancelado'])(
    'viaje %s: ubicacion_actual es null y la telemetría no se consulta',
    async (tripStatus) => {
      // Si el handler leyera la telemetría, tomaría PUNTO del segundo select.
      const db = makeDb({ selects: [[{ ...ASSIGNMENT_DETAIL_ROW, tripStatus }], [PUNTO]] });
      const app = await buildApp({ db });
      const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
        headers: { 'x-test-userctx': VALID_CTX },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        trip_request: { status: string };
        assignment: { ubicacion_actual: unknown; vehicle_plate: string | null };
      };
      expect(body.trip_request.status).toBe(tripStatus);
      expect(body.assignment.ubicacion_actual).toBeNull();
      expect(db.select).toHaveBeenCalledTimes(1);
    },
  );

  it('viaje en_proceso: ubicacion_actual trae el último punto', async () => {
    const db = makeDb({
      selects: [[{ ...ASSIGNMENT_DETAIL_ROW, tripStatus: 'en_proceso' }], [PUNTO]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}`, {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    const body = (await res.json()) as {
      assignment: { ubicacion_actual: { latitude: number } | null };
    };
    expect(body.assignment.ubicacion_actual?.latitude).toBeCloseTo(-33.45);
  });
});

describe('PATCH /assignments/:id/confirmar-entrega', () => {
  it('sin auth → 401', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-entrega`, {
      method: 'PATCH',
    });
    expect(res.status).toBe(401);
  });

  it('assignment no existe → 404', async () => {
    const db = makeDb({ selects: [[]] });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-entrega`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(404);
  });

  it('assignment de otra empresa → 403 forbidden_owner_mismatch', async () => {
    const db = makeDb({
      selects: [[{ tripId: TRIP_ID, empresaId: 'OTRA' }]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-entrega`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'forbidden_owner_mismatch',
      code: 'forbidden_owner_mismatch',
    });
    expect(confirmarEntregaViaje).not.toHaveBeenCalled();
  });

  it('happy path: confirmarEntregaViaje retorna ok=true → 200 con delivered_at', async () => {
    const deliveredAt = new Date('2026-05-10T15:30:00Z');
    (confirmarEntregaViaje as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      alreadyDelivered: false,
      deliveredAt,
    });
    const db = makeDb({
      selects: [[{ tripId: TRIP_ID, empresaId: CARRIER_EMP, driverUserId: USER_ID }]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-entrega`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { delivered_at: string };
    expect(body.delivered_at).toBe(deliveredAt.toISOString());
  });

  it('pasa la posición del teléfono y quién recibió al servicio', async () => {
    (confirmarEntregaViaje as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      alreadyDelivered: false,
      deliveredAt: new Date('2026-11-30T15:30:00Z'),
    });
    const db = makeDb({
      selects: [[{ tripId: TRIP_ID, empresaId: CARRIER_EMP, driverUserId: USER_ID }]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-entrega`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': VALID_CTX, 'content-type': 'application/json' },
      body: JSON.stringify({
        posicion: {
          latitude: -33.201,
          longitude: -70.675,
          timestamp_device: '2026-11-30T15:29:50.000Z',
          speed_kmh: 0,
        },
        receptor_nombre: 'Marta Rojas',
      }),
    });
    expect(res.status).toBe(200);
    expect(confirmarEntregaViaje).toHaveBeenLastCalledWith(
      expect.objectContaining({
        posicionCliente: {
          lat: -33.201,
          lng: -70.675,
          timestamp: new Date('2026-11-30T15:29:50.000Z'),
          speedKmh: 0,
        },
        receptorNombre: 'Marta Rojas',
      }),
    );
  });

  it('sin cuerpo confirma igual, sin posición del teléfono', async () => {
    (confirmarEntregaViaje as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      alreadyDelivered: false,
      deliveredAt: new Date('2026-11-30T15:30:00Z'),
    });
    const db = makeDb({
      selects: [[{ tripId: TRIP_ID, empresaId: CARRIER_EMP, driverUserId: USER_ID }]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-entrega`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': VALID_CTX, 'content-type': 'application/json' },
    });
    expect(res.status).toBe(200);
    expect(confirmarEntregaViaje).toHaveBeenLastCalledWith(
      expect.objectContaining({ posicionCliente: null, receptorNombre: null }),
    );
  });

  it.each([
    ['no es JSON', '{mal'],
    ['coordenada fuera de rango', JSON.stringify({ posicion: { latitude: 200, longitude: 0 } })],
  ])('cuerpo inválido (%s) → 400 sin tocar el servicio', async (_caso, body) => {
    (confirmarEntregaViaje as ReturnType<typeof vi.fn>).mockClear();
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-entrega`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': VALID_CTX, 'content-type': 'application/json' },
      body,
    });
    expect(res.status).toBe(400);
    expect(confirmarEntregaViaje).not.toHaveBeenCalled();
  });

  it('service retorna invalid_status → 409 con current_status', async () => {
    (confirmarEntregaViaje as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      code: 'invalid_status',
      currentStatus: 'cancelado',
    });
    const db = makeDb({
      selects: [[{ tripId: TRIP_ID, empresaId: CARRIER_EMP, driverUserId: USER_ID }]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-entrega`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { current_status: string };
    expect(body.current_status).toBe('cancelado');
  });

  it('service retorna trip_not_found → 404', async () => {
    (confirmarEntregaViaje as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      code: 'trip_not_found',
    });
    const db = makeDb({
      selects: [[{ tripId: TRIP_ID, empresaId: CARRIER_EMP, driverUserId: USER_ID }]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-entrega`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(404);
  });
});

describe('entrega e incidente: solo el conductor asignado', () => {
  const RUT_SINTETICO = '11.111.111-1';
  const PATENTE_SINTETICA = 'TEST01';
  const CONDUCTOR_ID = '11111111-1111-4111-8111-111111111111';
  const DUENO_ID = '22222222-2222-4222-8222-222222222222';
  const ADMIN_ID = '33333333-3333-4333-8333-333333333333';

  function ctxSintetico(userId: string, role: 'conductor' | 'dueno' | 'admin', email: string) {
    return JSON.stringify({
      user: {
        id: userId,
        email,
        rut: RUT_SINTETICO,
        fullName: 'Usuario Sintetico',
      },
      activeMembership: {
        empresa: { id: CARRIER_EMP, isTransportista: true, status: 'activa' },
        membership: { role },
      },
    });
  }

  function fila(driverUserId: string | null) {
    return {
      tripId: TRIP_ID,
      empresaId: CARRIER_EMP,
      driverUserId,
      vehiclePlate: PATENTE_SINTETICA,
    };
  }

  async function pedir(
    path: 'confirmar-entrega' | 'incidents',
    userId: string,
    role: 'conductor' | 'dueno' | 'admin',
    email: string,
    driverUserId: string | null,
  ) {
    (confirmarEntregaViaje as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      alreadyDelivered: false,
      deliveredAt: new Date('2026-10-20T12:00:00Z'),
    });
    (reportarIncidente as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      tripEventId: 'evt-sintetico',
      recordedAt: new Date('2026-10-20T12:00:00Z'),
    });
    const db = makeDb({ selects: [[fila(driverUserId)]] });
    const app = await buildApp({ db });
    const esIncidente = path === 'incidents';
    return app.request(`/assignments/${ASSIGNMENT_ID}/${path}`, {
      method: esIncidente ? 'POST' : 'PATCH',
      headers: {
        'x-test-userctx': ctxSintetico(userId, role, email),
        ...(esIncidente ? { 'content-type': 'application/json' } : {}),
      },
      ...(esIncidente ? { body: JSON.stringify({ incident_type: 'demora' }) } : {}),
    });
  }

  it('el conductor asignado confirma la entrega', async () => {
    const res = await pedir(
      'confirmar-entrega',
      CONDUCTOR_ID,
      'conductor',
      'conductor@example.com',
      CONDUCTOR_ID,
    );
    expect(res.status).toBe(200);
    expect(confirmarEntregaViaje).toHaveBeenCalledOnce();
  });

  it('el dueño asignado a sí mismo confirma la entrega', async () => {
    const res = await pedir('confirmar-entrega', DUENO_ID, 'dueno', 'dueno@example.com', DUENO_ID);
    expect(res.status).toBe(200);
    expect(confirmarEntregaViaje).toHaveBeenCalledOnce();
  });

  it.each([
    ['admin', ADMIN_ID, 'admin@example.com'],
    ['dueno', DUENO_ID, 'dueno@example.com'],
  ] as const)(
    'el %s que no es el conductor no confirma la entrega',
    async (role, userId, email) => {
      const res = await pedir('confirmar-entrega', userId, role, email, CONDUCTOR_ID);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        error: 'not_assigned_driver',
        code: 'not_assigned_driver',
      });
      expect(confirmarEntregaViaje).not.toHaveBeenCalled();
    },
  );

  it('sin conductor asignado no se confirma la entrega', async () => {
    const res = await pedir('confirmar-entrega', DUENO_ID, 'dueno', 'dueno@example.com', null);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'not_assigned_driver',
      code: 'not_assigned_driver',
    });
    expect(confirmarEntregaViaje).not.toHaveBeenCalled();
  });

  it('el conductor asignado reporta un incidente', async () => {
    const res = await pedir(
      'incidents',
      CONDUCTOR_ID,
      'conductor',
      'conductor@example.com',
      CONDUCTOR_ID,
    );
    expect(res.status).toBe(201);
    expect(reportarIncidente).toHaveBeenCalledOnce();
  });

  it('el dueño asignado a sí mismo reporta un incidente', async () => {
    const res = await pedir('incidents', DUENO_ID, 'dueno', 'dueno@example.com', DUENO_ID);
    expect(res.status).toBe(201);
    expect(reportarIncidente).toHaveBeenCalledOnce();
  });

  it.each([
    ['admin', ADMIN_ID, 'admin@example.com'],
    ['dueno', DUENO_ID, 'dueno@example.com'],
  ] as const)(
    'el %s que no es el conductor no reporta el incidente',
    async (role, userId, email) => {
      const res = await pedir('incidents', userId, role, email, CONDUCTOR_ID);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        error: 'not_assigned_driver',
        code: 'not_assigned_driver',
      });
      expect(reportarIncidente).not.toHaveBeenCalled();
    },
  );

  it('sin conductor asignado no se reporta el incidente', async () => {
    const res = await pedir('incidents', ADMIN_ID, 'admin', 'admin@example.com', null);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'not_assigned_driver',
      code: 'not_assigned_driver',
    });
    expect(reportarIncidente).not.toHaveBeenCalled();
  });

  it('un incidente de una asignación inexistente responde 404', async () => {
    const db = makeDb({ selects: [[]] });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/incidents`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-userctx': ctxSintetico(CONDUCTOR_ID, 'conductor', 'conductor@example.com'),
      },
      body: JSON.stringify({ incident_type: 'demora' }),
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: 'assignment_not_found',
      code: 'assignment_not_found',
    });
    expect(reportarIncidente).not.toHaveBeenCalled();
  });

  it('un incidente de otra empresa sigue en forbidden_owner_mismatch', async () => {
    (reportarIncidente as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      tripEventId: 'evt-sintetico',
      recordedAt: new Date('2026-10-20T12:00:00Z'),
    });
    const db = makeDb({
      selects: [[{ empresaId: 'OTRA', driverUserId: null, vehiclePlate: PATENTE_SINTETICA }]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/incidents`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-userctx': ctxSintetico(ADMIN_ID, 'admin', 'admin@example.com'),
      },
      body: JSON.stringify({ incident_type: 'demora' }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'forbidden_owner_mismatch',
      code: 'forbidden_owner_mismatch',
    });
    expect(reportarIncidente).not.toHaveBeenCalled();
  });
});

describe('POST /assignments/:id/asignar-conductor', () => {
  const VALID_BODY = { driver_user_id: '00000000-0000-4000-8000-000000000a05' };

  // El test header VALID_CTX no incluía 'membership' (subobjeto), pero
  // el endpoint nuevo lee `auth.activeMembership.membership.role`. Para
  // estos tests usamos un contexto extendido con rol explícito.
  const CTX_DUENO = JSON.stringify({
    user: { id: USER_ID },
    activeMembership: {
      empresa: { id: CARRIER_EMP, isTransportista: true, status: 'activa' },
      membership: { role: 'dueno' },
    },
  });

  function makeReq(body: unknown = VALID_BODY, headers: Record<string, string> = {}) {
    return {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    };
  }

  it('sin auth → 401', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/asignar-conductor`, makeReq());
    expect(res.status).toBe(401);
  });

  it('rol no permitido (operador) → 403 forbidden_role', async () => {
    const app = await buildApp({ db: makeDb() });
    const ctx = JSON.stringify({
      user: { id: USER_ID },
      activeMembership: {
        empresa: { id: CARRIER_EMP, isTransportista: true, status: 'activa' },
        membership: { role: 'operador' },
      },
    });
    const res = await app.request(
      `/assignments/${ASSIGNMENT_ID}/asignar-conductor`,
      makeReq(VALID_BODY, { 'x-test-userctx': ctx }),
    );
    expect(res.status).toBe(403);
    expect((await res.json()) as { code: string }).toEqual(
      expect.objectContaining({ code: 'forbidden_role' }),
    );
  });

  it('body inválido (driver_user_id no es UUID) → 400', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(
      `/assignments/${ASSIGNMENT_ID}/asignar-conductor`,
      makeReq({ driver_user_id: 'not-a-uuid' }, { 'x-test-userctx': CTX_DUENO }),
    );
    expect(res.status).toBe(400);
  });

  it('happy path: rol dueno → 200 + payload', async () => {
    (asignarConductorAAssignment as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      assignmentId: ASSIGNMENT_ID,
      previousDriverUserId: null,
      newDriverUserId: VALID_BODY.driver_user_id,
      driverName: 'Pedro González',
    });
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(
      `/assignments/${ASSIGNMENT_ID}/asignar-conductor`,
      makeReq(VALID_BODY, { 'x-test-userctx': CTX_DUENO }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; driver_name: string };
    expect(body.ok).toBe(true);
    expect(body.driver_name).toBe('Pedro González');
  });

  it('service AssignmentNotFoundError → 404', async () => {
    (asignarConductorAAssignment as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AssignmentNotFoundError(ASSIGNMENT_ID),
    );
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(
      `/assignments/${ASSIGNMENT_ID}/asignar-conductor`,
      makeReq(VALID_BODY, { 'x-test-userctx': CTX_DUENO }),
    );
    expect(res.status).toBe(404);
  });

  it('service AssignmentNotOwnedError → 403', async () => {
    (asignarConductorAAssignment as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AssignmentNotOwnedError(ASSIGNMENT_ID, 'otra'),
    );
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(
      `/assignments/${ASSIGNMENT_ID}/asignar-conductor`,
      makeReq(VALID_BODY, { 'x-test-userctx': CTX_DUENO }),
    );
    expect(res.status).toBe(403);
  });

  it('service AssignmentNotMutableError → 409 con status incluido', async () => {
    (asignarConductorAAssignment as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AssignmentNotMutableError(ASSIGNMENT_ID, 'entregado'),
    );
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(
      `/assignments/${ASSIGNMENT_ID}/asignar-conductor`,
      makeReq(VALID_BODY, { 'x-test-userctx': CTX_DUENO }),
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code: string; status: string };
    expect(body.code).toBe('assignment_not_mutable');
    expect(body.status).toBe('entregado');
  });

  it('body con vehiculo_id uuid lo reenvía al servicio', async () => {
    const vehiculoId = '00000000-0000-4000-8000-000000000a07';
    (asignarConductorAAssignment as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      assignmentId: ASSIGNMENT_ID,
      previousDriverUserId: null,
      newDriverUserId: VALID_BODY.driver_user_id,
      driverName: 'Conductor pendiente',
      driverPending: true,
      previousVehicleId: '00000000-0000-4000-8000-000000000a08',
      newVehicleId: vehiculoId,
    });
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(
      `/assignments/${ASSIGNMENT_ID}/asignar-conductor`,
      makeReq({ ...VALID_BODY, vehiculo_id: vehiculoId }, { 'x-test-userctx': CTX_DUENO }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { driver_pending: boolean; new_vehicle_id: string };
    expect(body.driver_pending).toBe(true);
    expect(body.new_vehicle_id).toBe(vehiculoId);
    expect(asignarConductorAAssignment).toHaveBeenCalledWith(
      expect.objectContaining({
        driverUserId: VALID_BODY.driver_user_id,
        vehiculoId,
      }),
    );
  });

  it('vehiculo_id que no es uuid → 400 y no llama al servicio', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(
      `/assignments/${ASSIGNMENT_ID}/asignar-conductor`,
      makeReq({ ...VALID_BODY, vehiculo_id: 'patente-no-uuid' }, { 'x-test-userctx': CTX_DUENO }),
    );
    expect(res.status).toBe(400);
    expect(asignarConductorAAssignment).not.toHaveBeenCalled();
  });

  it('service DriverNotInCarrierError → 400', async () => {
    (asignarConductorAAssignment as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new DriverNotInCarrierError(VALID_BODY.driver_user_id, CARRIER_EMP),
    );
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(
      `/assignments/${ASSIGNMENT_ID}/asignar-conductor`,
      makeReq(VALID_BODY, { 'x-test-userctx': CTX_DUENO }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()) as { code: string }).toEqual(
      expect.objectContaining({ code: 'driver_not_in_carrier' }),
    );
  });

  it('service VehicleNotAssignableError → 400 vehicle_not_assignable', async () => {
    const vehiculoId = '00000000-0000-4000-8000-000000000a07';
    (asignarConductorAAssignment as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new VehicleNotAssignableError(vehiculoId, 'not_motriz'),
    );
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(
      `/assignments/${ASSIGNMENT_ID}/asignar-conductor`,
      makeReq({ ...VALID_BODY, vehiculo_id: vehiculoId }, { 'x-test-userctx': CTX_DUENO }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()) as { code: string; reason: string }).toEqual({
      error: 'vehicle_not_assignable',
      code: 'vehicle_not_assignable',
      reason: 'not_motriz',
    });
  });
});

// ---------------------------------------------------------------------------
// GET /assignments — listado de la empresa activa.
//
// Existe porque no había forma de LLEGAR a asignar un conductor: la pantalla
// que lo hace (`/app/asignaciones/:id`) no estaba en el menú y solo se
// alcanzaba desde Cobra Hoy y Liquidaciones. Medido en prod 2026-08-03: 0 de
// 6 conductores activados y 0 asignaciones con conductor, con 1 activa.
// ---------------------------------------------------------------------------

const LISTA_ROW = {
  assignmentId: ASSIGNMENT_ID,
  assignmentStatus: 'asignado',
  acceptedAt: new Date('2026-08-01T10:00:00Z'),
  pickedUpAt: null,
  agreedPriceClp: 850000,
  driverUserId: null,
  driverName: null,
  vehicleId: 'veh-uuid',
  vehiclePlate: 'UICO01',
  tripId: TRIP_ID,
  trackingCode: 'BOO-4F2A',
  tripStatus: 'asignado',
  originAddressRaw: 'Av. Presidente Riesco 5335',
  originRegionCode: '13',
  destinationAddressRaw: 'Ruta 5 Sur km 1020',
  destinationRegionCode: '10',
  cargoType: 'carga_seca',
  cargoWeightKg: 12000,
  pickupWindowStart: null,
  pickupWindowEnd: null,
};

describe('GET /assignments/huella-mes (.specs/frente2-cierre §3.1)', () => {
  it('suma la huella del mes de la transportista por presentación', async () => {
    const db = makeDb({
      selects: [
        [
          {
            certificationLevel: 'secundario_modeled',
            routeDataSource: 'teltonika_gps',
            coveragePct: '91.00',
            certificados: '2',
            kgco2e: '120.500',
            ahorro: null,
          },
        ],
      ],
    });
    const app = await buildApp({ db });
    const res = await app.request('/assignments/huella-mes', {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      resumen: { certificados: number; por_presentacion: Record<string, { kgco2e: number }> };
    };
    expect(body.resumen.certificados).toBe(2);
    expect(body.resumen.por_presentacion.medido_teltonika?.kgco2e).toBe(120.5);
    expect(counterSpies.get('huella_mes_transportista_consultas_total')?.add).toHaveBeenCalledWith(
      1,
    );
  });

  it('un generador no la pide: 403', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request('/assignments/huella-mes', {
      headers: {
        'x-test-userctx': JSON.stringify({
          user: { id: USER_ID },
          activeMembership: { empresa: { id: 'g', isTransportista: false, status: 'activa' } },
        }),
      },
    });
    expect(res.status).toBe(403);
  });
});

describe('GET /assignments/retornos-mes (.specs/retornos-vacios)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Camión que entrega en Puerto Montt (X) un viaje salido de Santiago (XIII). */
  const filaRetorno = (extra: Record<string, unknown> = {}) => ({
    tripId: 'viaje-1',
    vehicleId: 'camion-1',
    origenAlta: 'marketplace',
    originLatitude: null,
    originLongitude: null,
    originRegionCode: 'XIII',
    destinationLatitude: null,
    destinationLongitude: null,
    destinationRegionCode: 'X',
    pickedUpAt: new Date('2026-11-09T12:00:00Z'),
    pickupWindowStart: null,
    deliveredAt: new Date('2026-11-10T15:00:00Z'),
    ...extra,
  });

  it('resume los retornos del mes de la transportista', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T15:00:00Z'));
    const db = makeDb({
      selects: [
        [
          // Vuelve vacío: nadie retira con ese camión en las 48 horas siguientes.
          filaRetorno(),
          // Otro camión: al día siguiente retira en Puerto Montt un viaje propio.
          filaRetorno({ tripId: 'viaje-2', vehicleId: 'camion-2' }),
          filaRetorno({
            tripId: 'viaje-3',
            vehicleId: 'camion-2',
            origenAlta: 'propio_transportista',
            originRegionCode: 'X',
            destinationRegionCode: 'XIII',
            pickedUpAt: null,
            pickupWindowStart: new Date('2026-11-11T12:00:00Z'),
            deliveredAt: null,
          }),
          // Sin camión: no es un retorno ni el viaje siguiente de nadie.
          filaRetorno({ tripId: 'viaje-4', vehicleId: null }),
        ],
      ],
    });
    const app = await buildApp({ db });
    const res = await app.request('/assignments/retornos-mes', {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(200);
    // Santiago–Puerto Montt en línea recta son 914,2 km; por 1,3, 1.188 km.
    expect(await res.json()).toEqual({
      mes: '2026-11',
      viajes_entregados: 2,
      sin_ubicacion: 0,
      retornos: { con_carga: 1, vacios: 1, por_resolver: 0 },
      km_vacios: 1188,
      km_evitados: 1188,
      km_evitados_spot: 0,
      ventana_horas: 48,
    });
    expect(
      counterSpies.get('retornos_mes_transportista_consultas_total')?.add,
    ).toHaveBeenCalledWith(1);
  });

  it('sin viajes entregados responde ceros, no un error', async () => {
    const app = await buildApp({ db: makeDb({ selects: [[]] }) });
    const res = await app.request('/assignments/retornos-mes', {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { viajes_entregados: number; km_vacios: number };
    expect(body.viajes_entregados).toBe(0);
    expect(body.km_vacios).toBe(0);
  });

  it('sin sesión: 401', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request('/assignments/retornos-mes');
    expect(res.status).toBe(401);
  });

  it('un generador no la pide: 403', async () => {
    const db = makeDb();
    const app = await buildApp({ db });
    const res = await app.request('/assignments/retornos-mes', {
      headers: {
        'x-test-userctx': JSON.stringify({
          user: { id: USER_ID },
          activeMembership: { empresa: { id: 'g', isTransportista: false, status: 'activa' } },
        }),
      },
    });
    expect(res.status).toBe(403);
    expect(db.select).not.toHaveBeenCalled();
  });
});

describe('GET /assignments', () => {
  it('sin userContext → 401', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request('/assignments');
    expect(res.status).toBe(401);
  });

  it('sin activeMembership → 403 no_active_empresa', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request('/assignments', {
      headers: {
        'x-test-userctx': JSON.stringify({ user: { id: 'u' }, activeMembership: null }),
      },
    });
    expect(res.status).toBe(403);
  });

  it('empresa no transportista → 403 not_a_carrier', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request('/assignments', {
      headers: {
        'x-test-userctx': JSON.stringify({
          user: { id: USER_ID },
          activeMembership: { empresa: { id: 'e', isTransportista: false, status: 'activa' } },
        }),
      },
    });
    expect(res.status).toBe(403);
    expect((await res.json()) as { code: string }).toEqual(
      expect.objectContaining({ code: 'not_a_carrier' }),
    );
  });

  it('devuelve los servicios de la empresa con el conductor explícito', async () => {
    const app = await buildApp({ db: makeDb({ selects: [[LISTA_ROW]] }) });
    const res = await app.request('/assignments', {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      assignments: Array<{
        id: string;
        driver: { user_id: string; full_name: string } | null;
        vehicle: { plate: string } | null;
        trip: { tracking_code: string; origin: { address_raw: string } };
      }>;
    };
    expect(body.assignments).toHaveLength(1);
    const a = body.assignments[0];
    expect(a?.id).toBe(ASSIGNMENT_ID);
    // `driver: null` es EL dato de esta pantalla: es lo que la marca como
    // "sin conductor" y dispara la acción. Si viniera omitido, la UI no
    // podría distinguir "sin conductor" de "no me lo mandaron".
    expect(a?.driver).toBeNull();
    expect(a?.vehicle?.plate).toBe('UICO01');
    expect(a?.trip.tracking_code).toBe('BOO-4F2A');
    expect(a?.trip.origin.address_raw).toBe('Av. Presidente Riesco 5335');
  });

  // frente5-fusion-pantallas §3: la vista Entregados y la columna de origen.
  it('sin `estado` no cambia: en curso, con el origen del viaje y sin huella', async () => {
    const db = makeDb({ selects: [[{ ...LISTA_ROW, origenAlta: 'propio_transportista' }]] });
    const app = await buildApp({ db });
    const res = await app.request('/assignments', { headers: { 'x-test-userctx': VALID_CTX } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      assignments: Array<{
        delivered_at: string | null;
        huella: unknown;
        trip: { origen_alta: string };
      }>;
    };
    expect(body.assignments[0]?.trip.origen_alta).toBe('propio_transportista');
    expect(body.assignments[0]?.delivered_at).toBeNull();
    expect(body.assignments[0]?.huella).toBeNull();
  });

  it('`estado=entregados` trae los entregados con su fecha y la huella con su sello', async () => {
    const db = makeDb({
      selects: [
        [
          {
            ...LISTA_ROW,
            assignmentStatus: 'entregado',
            tripStatus: 'entregado',
            origenAlta: 'marketplace',
            deliveredAt: new Date('2026-11-19T18:30:00Z'),
            metricsTripId: TRIP_ID,
            kgco2eEstimated: '300.000',
            kgco2eActual: '312.600',
            certificationLevel: 'primario_verificable',
            routeDataSource: 'teltonika_gps',
            coveragePct: '98.00',
          },
          {
            ...LISTA_ROW,
            assignmentId: 'sin-huella',
            assignmentStatus: 'entregado',
            deliveredAt: new Date('2026-11-18T12:00:00Z'),
            metricsTripId: null,
          },
        ],
      ],
    });
    const app = await buildApp({ db });
    const res = await app.request('/assignments?estado=entregados', {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      assignments: Array<{
        status: string;
        delivered_at: string | null;
        huella: { kg_co2e: string; presentacion: string } | null;
      }>;
    };
    expect(body.assignments.map((a) => a.status)).toEqual(['entregado', 'entregado']);
    expect(body.assignments[0]?.delivered_at).toBe('2026-11-19T18:30:00.000Z');
    // La cifra real gana a la estimada, y el sello sale del mismo cálculo que el PDF.
    expect(body.assignments[0]?.huella).toEqual({ kg_co2e: '312.600', presentacion: 'primario' });
    expect(body.assignments[1]?.huella).toBeNull();
  });

  it('un `estado` desconocido se rechaza con 400', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request('/assignments?estado=todos', {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(400);
  });

  // editar-anular-cargas §6.11: el listado marca el servicio con un cambio sin responder.
  it('marca el cambio pendiente y trae contacto, notas y referencia', async () => {
    const app = await buildApp({
      db: makeDb({
        selects: [
          [
            {
              ...LISTA_ROW,
              consigneeName: 'Bodega',
              consigneeWhatsappE164: '+56911111111',
              notes: 'Andén 4',
              reference: 'PO-1',
              cambioPendienteEn: new Date('2026-11-09T15:00:00Z'),
            },
            { ...LISTA_ROW, assignmentId: 'otro', cambioPendienteEn: null },
          ],
        ],
      }),
    });
    const res = await app.request('/assignments', { headers: { 'x-test-userctx': VALID_CTX } });
    const body = (await res.json()) as { assignments: Array<{ trip: Record<string, unknown> }> };
    expect(body.assignments[0]?.trip).toMatchObject({
      consignee: { name: 'Bodega', phone_e164: '+56911111111' },
      notes: 'Andén 4',
      reference: 'PO-1',
      cambio_pendiente: { existe: true, creado_en: '2026-11-09T15:00:00.000Z' },
    });
    expect(body.assignments[1]?.trip.cambio_pendiente).toBeNull();
  });

  it('con conductor asignado lo devuelve con nombre', async () => {
    const app = await buildApp({
      db: makeDb({
        selects: [[{ ...LISTA_ROW, driverUserId: 'drv-1', driverName: 'Pedro Conductor' }]],
      }),
    });
    const res = await app.request('/assignments', {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    const body = (await res.json()) as {
      assignments: Array<{ driver: { user_id: string; full_name: string } | null }>;
    };
    expect(body.assignments[0]?.driver).toEqual({
      user_id: 'drv-1',
      full_name: 'Pedro Conductor',
    });
  });

  it('sin servicios → lista vacía, no error', async () => {
    const app = await buildApp({ db: makeDb({ selects: [[]] }) });
    const res = await app.request('/assignments', {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(200);
    expect((await res.json()) as { assignments: unknown[] }).toEqual({ assignments: [] });
  });

  // editar-anular-cargas §9 + §6.11: la oficina se entera de la cancelación del generador.
  it('una cancelada por el generador trae `cancelacion`; una activa trae null', async () => {
    const app = await buildApp({
      db: makeDb({
        selects: [
          [
            {
              ...LISTA_ROW,
              assignmentStatus: 'cancelado',
              tripStatus: 'cancelado',
              cancelledByActor: 'generador_carga',
              cancellationReason: 'Se cayó la venta',
              cancelledAt: new Date('2026-11-09T12:00:00Z'),
            },
            { ...LISTA_ROW, assignmentId: 'otro' },
          ],
        ],
      }),
    });
    const res = await app.request('/assignments', { headers: { 'x-test-userctx': VALID_CTX } });
    const body = (await res.json()) as {
      assignments: Array<{ status: string; cancelacion: unknown; trip: { cancelacion: unknown } }>;
    };
    const esperada = {
      por_actor: 'generador_carga',
      razon: 'Se cayó la venta',
      en: '2026-11-09T12:00:00.000Z',
    };
    expect(body.assignments[0]?.status).toBe('cancelado');
    expect(body.assignments[0]?.cancelacion).toEqual(esperada);
    expect(body.assignments[0]?.trip.cancelacion).toEqual(esperada);
    expect(body.assignments[1]?.cancelacion).toBeNull();
    expect(body.assignments[1]?.trip.cancelacion).toBeNull();
  });

  it('el filtro incluye las canceladas por el generador de las últimas 72 horas', async () => {
    const { PgDialect } = await import('drizzle-orm/pg-core');
    const db = makeDb({ selects: [[]] });
    const wheres: unknown[] = [];
    const select = db.select;
    db.select = vi.fn(() => {
      const chain = select() as Record<string, unknown> & { where: (w: unknown) => unknown };
      const where = chain.where;
      chain.where = vi.fn((w: unknown) => {
        wheres.push(w);
        return where(w);
      });
      return chain;
    }) as typeof db.select;
    const antes = Date.now();
    const app = await buildApp({ db });
    await app.request('/assignments', { headers: { 'x-test-userctx': VALID_CTX } });
    expect(wheres).toHaveLength(1);
    const q = new PgDialect().sqlToQuery(wheres[0] as never);
    expect(q.sql).toContain('"cancelado_por_actor"');
    expect(q.sql).toContain('"cancelado_en"');
    expect(q.params).toEqual(expect.arrayContaining([CARRIER_EMP, 'cancelado', 'generador_carga']));
    const desde = q.params.find((p) => typeof p === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(p));
    expect(desde).toBeDefined();
    const ms = antes - new Date(desde as string).getTime();
    expect(ms).toBeGreaterThanOrEqual(72 * 3600_000 - 5_000);
    expect(ms).toBeLessThanOrEqual(72 * 3600_000 + 5_000);
  });

  it('una fecha inválida no rompe la respuesta entera', async () => {
    // Mismo blindaje que `/me/assignments`: un Date con time NaN hace que
    // `toISOString()` tire RangeError y se lleve puesto el 200 completo.
    const app = await buildApp({
      db: makeDb({ selects: [[{ ...LISTA_ROW, acceptedAt: new Date('no-es-fecha') }]] }),
    });
    const res = await app.request('/assignments', {
      headers: { 'x-test-userctx': VALID_CTX },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { assignments: Array<{ accepted_at: string | null }> };
    expect(body.assignments[0]?.accepted_at).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// PATCH /assignments/:id/confirmar-recogida
//
// Cierra el paso muerto de la máquina de estados: `asignaciones: asignado →
// recogido` y `viajes: asignado → en_proceso` estaban modelados desde 2026-06
// sin nadie que los escribiera.
// ---------------------------------------------------------------------------

describe('PATCH /assignments/:id/confirmar-recogida', () => {
  function ctxConRol(role: string, empresaId = CARRIER_EMP) {
    return JSON.stringify({
      user: { id: USER_ID },
      activeMembership: {
        membership: { role },
        empresa: { id: empresaId, isTransportista: true, status: 'activa' },
      },
    });
  }

  it('sin userContext → 401', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
      method: 'PATCH',
    });
    expect(res.status).toBe(401);
  });

  it('conductor asignado → 200 y el service lo recibe como conductor', async () => {
    vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
      ok: true,
      alreadyPickedUp: false,
      pickedUpAt: new Date('2026-08-03T06:00:00Z'),
      tripId: TRIP_ID,
    });
    const app = await buildApp({ db: makeDb({ selects: [[{ driverUserId: USER_ID }]] }) });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': ctxConRol('conductor') },
    });
    expect(res.status).toBe(200);
    expect((await res.json()) as { ok: boolean }).toEqual(
      expect.objectContaining({ ok: true, already_picked_up: false }),
    );
    expect(vi.mocked(confirmarRecogidaViaje).mock.calls[0]?.[0].actor).toEqual(
      expect.objectContaining({ esConductorAsignado: true, esCarrierConEscritura: false }),
    );
  });

  it('despachador (no conductor) → llega como carrier con escritura', async () => {
    vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
      ok: true,
      alreadyPickedUp: false,
      pickedUpAt: new Date(),
      tripId: TRIP_ID,
    });
    const app = await buildApp({ db: makeDb({ selects: [[{ driverUserId: 'otro' }]] }) });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': ctxConRol('despachador') },
    });
    expect(res.status).toBe(200);
    expect(vi.mocked(confirmarRecogidaViaje).mock.calls[0]?.[0].actor).toEqual(
      expect.objectContaining({ esConductorAsignado: false, esCarrierConEscritura: true }),
    );
  });

  it('visualizador que no es el conductor → llega sin ningún privilegio', async () => {
    vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({ ok: false, code: 'forbidden' });
    const app = await buildApp({ db: makeDb({ selects: [[{ driverUserId: 'otro' }]] }) });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': ctxConRol('visualizador') },
    });
    expect(res.status).toBe(403);
    expect(vi.mocked(confirmarRecogidaViaje).mock.calls[0]?.[0].actor).toEqual(
      expect.objectContaining({ esConductorAsignado: false, esCarrierConEscritura: false }),
    );
  });

  it('idempotente → 200 con already_picked_up', async () => {
    vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
      ok: true,
      alreadyPickedUp: true,
      pickedUpAt: new Date('2026-08-03T05:00:00Z'),
      tripId: TRIP_ID,
    });
    const app = await buildApp({ db: makeDb({ selects: [[{ driverUserId: USER_ID }]] }) });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': ctxConRol('conductor') },
    });
    expect(res.status).toBe(200);
    expect((await res.json()) as { already_picked_up: boolean }).toEqual(
      expect.objectContaining({ already_picked_up: true }),
    );
  });

  it('assignment inexistente → 404', async () => {
    vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
      ok: false,
      code: 'assignment_not_found',
    });
    const app = await buildApp({ db: makeDb({ selects: [[]] }) });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': ctxConRol('despachador') },
    });
    expect(res.status).toBe(404);
  });

  it('ya entregado → 409 invalid_status con el estado actual', async () => {
    vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
      ok: false,
      code: 'invalid_status',
      currentStatus: 'entregado',
    });
    const app = await buildApp({ db: makeDb({ selects: [[{ driverUserId: USER_ID }]] }) });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': ctxConRol('conductor') },
    });
    expect(res.status).toBe(409);
    expect((await res.json()) as { current_status: string }).toEqual(
      expect.objectContaining({ code: 'invalid_status', current_status: 'entregado' }),
    );
  });

  it('ruta sin vehículo → 409 ruta_sin_vehiculo', async () => {
    vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
      ok: false,
      code: 'ruta_sin_vehiculo',
    });
    const app = await buildApp({ db: makeDb({ selects: [[{ driverUserId: USER_ID }]] }) });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': ctxConRol('conductor') },
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(
      expect.objectContaining({ error: 'ruta_sin_vehiculo', code: 'ruta_sin_vehiculo' }),
    );
  });

  it('ruta sin conductor → 409 ruta_sin_conductor', async () => {
    vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
      ok: false,
      code: 'ruta_sin_conductor',
    });
    const app = await buildApp({ db: makeDb({ selects: [[{ driverUserId: null }]] }) });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
      method: 'PATCH',
      headers: { 'x-test-userctx': ctxConRol('dueno') },
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(
      expect.objectContaining({ error: 'ruta_sin_conductor', code: 'ruta_sin_conductor' }),
    );
  });

  // T9 (medicion-huella-segmento): body opcional `{ picked_up_at }` = instante
  // del cruce del geofence. Zod valida la forma acá; las cotas (ni futuro ni
  // anterior a la aceptación) las aplica el service.
  describe('body opcional picked_up_at (T9)', () => {
    it('picked_up_at ISO válido → el service lo recibe como Date', async () => {
      const cruce = '2026-08-02T09:30:00.000Z';
      vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
        ok: true,
        alreadyPickedUp: false,
        pickedUpAt: new Date(cruce),
        tripId: TRIP_ID,
      });
      const app = await buildApp({ db: makeDb({ selects: [[{ driverUserId: USER_ID }]] }) });
      const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
        method: 'PATCH',
        headers: { 'x-test-userctx': ctxConRol('conductor'), 'content-type': 'application/json' },
        body: JSON.stringify({ picked_up_at: cruce }),
      });
      expect(res.status).toBe(200);
      expect(vi.mocked(confirmarRecogidaViaje).mock.calls[0]?.[0].pickedUpAt).toEqual(
        new Date(cruce),
      );
      expect((await res.json()) as { picked_up_at: string }).toEqual(
        expect.objectContaining({ picked_up_at: cruce }),
      );
    });

    it('sin body → el service NO recibe pickedUpAt (tap manual = now en el servidor)', async () => {
      vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
        ok: true,
        alreadyPickedUp: false,
        pickedUpAt: new Date(),
        tripId: TRIP_ID,
      });
      const app = await buildApp({ db: makeDb({ selects: [[{ driverUserId: USER_ID }]] }) });
      const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
        method: 'PATCH',
        headers: { 'x-test-userctx': ctxConRol('conductor') },
      });
      expect(res.status).toBe(200);
      expect(vi.mocked(confirmarRecogidaViaje).mock.calls[0]?.[0].pickedUpAt).toBeUndefined();
    });

    it('picked_up_at que no es ISO datetime → 400 y el service no se llama', async () => {
      const app = await buildApp({ db: makeDb({ selects: [[{ driverUserId: USER_ID }]] }) });
      const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
        method: 'PATCH',
        headers: { 'x-test-userctx': ctxConRol('conductor'), 'content-type': 'application/json' },
        body: JSON.stringify({ picked_up_at: 'ayer a las nueve' }),
      });
      expect(res.status).toBe(400);
      expect(confirmarRecogidaViaje).not.toHaveBeenCalled();
    });

    it('service rechaza el instante (fuera de cotas) → 400 invalid_picked_up_at', async () => {
      vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
        ok: false,
        code: 'invalid_picked_up_at',
      });
      const app = await buildApp({ db: makeDb({ selects: [[{ driverUserId: USER_ID }]] }) });
      const res = await app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
        method: 'PATCH',
        headers: { 'x-test-userctx': ctxConRol('conductor'), 'content-type': 'application/json' },
        body: JSON.stringify({ picked_up_at: '2099-01-01T00:00:00.000Z' }),
      });
      expect(res.status).toBe(400);
      expect((await res.json()) as { code: string }).toEqual(
        expect.objectContaining({ code: 'invalid_picked_up_at' }),
      );
    });
  });
});

// ---------------------------------------------------------------------------
// POST /assignments/:id/driver-position — T9 (medicion-huella-segmento): la
// respuesta trae el veredicto del geofence del origen evaluado en servidor
// (`evaluarGeofenceOrigen`, T8) para que la PWA sugiera la recogida.
// ---------------------------------------------------------------------------

describe('POST /assignments/:id/driver-position — geofence del origen', () => {
  const DRIVER_CTX = JSON.stringify({ user: { id: USER_ID } });
  /** Origen geocodificado (Av. Apoquindo, Las Condes) tal como lo persiste T4: numeric → string. */
  const ORIGEN = { originLatitude: '-33.4188917', originLongitude: '-70.6045211' };

  function assignmentRow(origen: {
    originLatitude: string | null;
    originLongitude: string | null;
  }) {
    return {
      id: ASSIGNMENT_ID,
      driverUserId: USER_ID,
      vehicleId: 'veh-uuid',
      status: 'asignado',
      ...origen,
    };
  }

  function bodyAt(lat: number, lng: number) {
    return JSON.stringify({
      timestamp_device: '2026-08-02T09:30:00.000Z',
      latitude: lat,
      longitude: lng,
      accuracy_m: 8,
    });
  }

  it('posición dentro del radio → 200 con geofence.estado=dentro y distancia_m', async () => {
    const db = makeDb({ selects: [[assignmentRow(ORIGEN)]] });
    const app = await buildApp({ db });
    // ~50 m al norte del origen.
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/driver-position`, {
      method: 'POST',
      headers: { 'x-test-userctx': DRIVER_CTX, 'content-type': 'application/json' },
      body: bodyAt(-33.4188917 + 50 / 111_195, -70.6045211),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      geofence: { estado: string; distancia_m: number | null };
    };
    expect(json.ok).toBe(true);
    expect(json.geofence.estado).toBe('dentro');
    expect(json.geofence.distancia_m).toBeCloseTo(50, 0);
    // La posición se sigue persistiendo igual que antes.
    expect(db.insertValues).toHaveBeenCalledTimes(1);
  });

  it('posición a ~500 m → geofence.estado=fuera', async () => {
    const app = await buildApp({ db: makeDb({ selects: [[assignmentRow(ORIGEN)]] }) });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/driver-position`, {
      method: 'POST',
      headers: { 'x-test-userctx': DRIVER_CTX, 'content-type': 'application/json' },
      body: bodyAt(-33.4188917 + 500 / 111_195, -70.6045211),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { geofence: { estado: string; distancia_m: number | null } };
    expect(json.geofence.estado).toBe('fuera');
    expect(json.geofence.distancia_m).toBeCloseTo(500, -1);
  });

  it('speed -3.6 y heading -1 no responden 400: se persisten null y la coordenada queda', async () => {
    const db = makeDb({ selects: [[assignmentRow(ORIGEN)]] });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/driver-position`, {
      method: 'POST',
      headers: { 'x-test-userctx': DRIVER_CTX, 'content-type': 'application/json' },
      body: JSON.stringify({
        timestamp_device: '2026-08-02T09:30:00.000Z',
        latitude: -33.397288,
        longitude: -70.79487,
        accuracy_m: 8,
        speed_kmh: -3.6,
        heading_deg: -1,
      }),
    });
    expect(res.status).toBe(200);
    expect(db.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        latitude: '-33.397288',
        longitude: '-70.79487',
        speedKmh: null,
        headingDeg: null,
      }),
    );
  });

  it('viaje sin origen geocodificado (NULL) → 200 con geofence.estado=sin_origen, nunca error', async () => {
    const db = makeDb({
      selects: [[assignmentRow({ originLatitude: null, originLongitude: null })]],
    });
    const app = await buildApp({ db });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/driver-position`, {
      method: 'POST',
      headers: { 'x-test-userctx': DRIVER_CTX, 'content-type': 'application/json' },
      body: bodyAt(-33.4188917, -70.6045211),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      geofence: { estado: string; distancia_m: number | null };
    };
    expect(json.ok).toBe(true);
    expect(json.geofence).toEqual({ estado: 'sin_origen', distancia_m: null });
    expect(db.insertValues).toHaveBeenCalledTimes(1);
  });
});

describe('PATCH /assignments/:id/confirmar-recogida — observabilidad (T7: span + métrica)', () => {
  const ctxConductor = JSON.stringify({
    user: { id: USER_ID },
    activeMembership: {
      membership: { role: 'conductor' },
      empresa: { id: CARRIER_EMP, isTransportista: true, status: 'activa' },
    },
  });
  const recogidas = () => counterSpies.get('recogidas_confirmadas_total');

  beforeEach(() => {
    vi.mocked(withBusinessSpan).mockClear();
    for (const c of counterSpies.values()) {
      c.add.mockClear();
    }
  });

  async function patchRecogida(body?: Record<string, string>) {
    const app = await buildApp({ db: makeDb({ selects: [[{ driverUserId: USER_ID }]] }) });
    return app.request(`/assignments/${ASSIGNMENT_ID}/confirmar-recogida`, {
      method: 'PATCH',
      headers: body
        ? { 'x-test-userctx': ctxConductor, 'content-type': 'application/json' }
        : { 'x-test-userctx': ctxConductor },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  it('abre el span assignments.confirmar_recogida con el assignment_id y la fuente del instante', async () => {
    vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
      ok: true,
      alreadyPickedUp: false,
      pickedUpAt: new Date('2026-08-03T06:00:00Z'),
      tripId: TRIP_ID,
    });
    const res = await patchRecogida();
    expect(res.status).toBe(200);
    expect(withBusinessSpan).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'assignments.confirmar_recogida',
        attributes: expect.objectContaining({
          'booster.assignment_id': ASSIGNMENT_ID,
          'booster.recogida.picked_up_at_source': 'servidor',
        }),
      }),
      expect.any(Function),
    );
  });

  it('recogida nueva por el conductor → recogidas_confirmadas_total +1 {via, fuente, already_picked_up:false}', async () => {
    vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
      ok: true,
      alreadyPickedUp: false,
      pickedUpAt: new Date('2026-08-03T06:00:00Z'),
      tripId: TRIP_ID,
    });
    await patchRecogida({ picked_up_at: '2026-08-03T06:00:00Z' });
    expect(recogidas()?.add).toHaveBeenCalledTimes(1);
    expect(recogidas()?.add).toHaveBeenCalledWith(1, {
      via: 'conductor',
      picked_up_at_source: 'cliente',
      already_picked_up: false,
    });
  });

  it('repetición idempotente → cuenta con already_picked_up:true (distinguible en el dashboard)', async () => {
    vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
      ok: true,
      alreadyPickedUp: true,
      pickedUpAt: new Date('2026-08-03T06:00:00Z'),
      tripId: TRIP_ID,
    });
    await patchRecogida();
    expect(recogidas()?.add).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ already_picked_up: true, picked_up_at_source: 'servidor' }),
    );
  });

  it('rechazo del service (409 invalid_status) → NO incrementa la métrica', async () => {
    vi.mocked(confirmarRecogidaViaje).mockResolvedValueOnce({
      ok: false,
      code: 'invalid_status',
      currentStatus: 'entregado',
    });
    const res = await patchRecogida();
    expect(res.status).toBe(409);
    expect(recogidas()?.add ?? vi.fn()).not.toHaveBeenCalled();
  });
});

describe('POST /assignments/:id/llegada (viaje-por-fases §3.3)', () => {
  const pedir = async (driverUserId: string | null, evidencia?: unknown, cuerpo: unknown = {}) => {
    if (evidencia) {
      resolverEvidenciaMock.mockResolvedValueOnce(evidencia);
    }
    const db = makeDb({ selects: [[{ tripId: TRIP_ID, driverUserId }]] });
    const app = await buildApp({ db });
    return app.request(`/assignments/${ASSIGNMENT_ID}/llegada`, {
      method: 'POST',
      headers: { 'x-test-userctx': VALID_CTX, 'content-type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
  };
  const ev = (estado: string, distanciaM: number | null, detenido: boolean) => ({
    evidencia: { estado, distanciaM, posicion: null, fuente: null },
    detenido,
  });

  it('sin auth → 401', async () => {
    const app = await buildApp({ db: makeDb() });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/llegada`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(401);
  });

  it('asignación inexistente → 404', async () => {
    const app = await buildApp({ db: makeDb({ selects: [[]] }) });
    const res = await app.request(`/assignments/${ASSIGNMENT_ID}/llegada`, {
      method: 'POST',
      headers: { 'x-test-userctx': VALID_CTX, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(404);
  });

  it('quien no conduce el viaje → 403', async () => {
    const res = await pedir('otro-usuario');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'not_assigned_driver' });
  });

  it('lejos del destino: no puede confirmar', async () => {
    const res = await pedir(USER_ID, ev('lejos', 12_400, true));
    expect(await res.json()).toEqual({
      estado: 'lejos',
      distancia_m: 12_400,
      detenido: true,
      puede_confirmar: false,
    });
  });

  it('pasa la última posición del teléfono al resolvedor', async () => {
    resolverEvidenciaMock.mockClear();
    await pedir(USER_ID, ev('en_destino', 40, true), {
      posicion: {
        latitude: -33.201,
        longitude: -70.675,
        timestamp_device: '2026-11-30T15:29:50.000Z',
      },
    });
    expect(resolverEvidenciaMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        posicionCliente: {
          lat: -33.201,
          lng: -70.675,
          timestamp: new Date('2026-11-30T15:29:50.000Z'),
          speedKmh: null,
        },
      }),
    );
  });

  it('posición fuera de rango → 400', async () => {
    const res = await pedir(USER_ID, undefined, { posicion: { latitude: 200, longitude: 0 } });
    expect(res.status).toBe(400);
  });

  it('en el destino pero en marcha: no puede confirmar', async () => {
    const res = await pedir(USER_ID, ev('en_destino', 80, false));
    expect(await res.json()).toMatchObject({ estado: 'en_destino', puede_confirmar: false });
  });

  it('en el destino y detenido: puede confirmar', async () => {
    const res = await pedir(USER_ID, ev('en_destino', 40, true));
    expect(await res.json()).toEqual({
      estado: 'en_destino',
      distancia_m: 40,
      detenido: true,
      puede_confirmar: true,
    });
  });

  it.each(['sin_posicion', 'sin_destino'])(
    '%s: no hay con qué comprobar, el botón queda activo',
    async (estado) => {
      const res = await pedir(USER_ID, ev(estado, null, false));
      expect(await res.json()).toMatchObject({ estado, puede_confirmar: true });
    },
  );
});
