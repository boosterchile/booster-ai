import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OfferExpiredError,
  OfferNotFoundError,
  OfferNotOwnedError,
  OfferNotPendingError,
  TripNotAcceptableError,
  acceptOffer,
  rejectOffer,
} from '../../src/services/offer-actions.js';

// ADR-095 §4: enlace heredado tras un desistimiento. Sin efecto acá.
vi.mock('../../src/services/enlace-de-seguimiento-heredado.js', () => ({
  soltarEnlaceDeSeguimiento: vi.fn(async () => null),
}));

// Mock calcularMetricasEstimadas porque el accept hace fire-and-forget post-commit
// que requiere su propia mock infra; no queremos que falle el test del accept.
vi.mock('../../src/services/calcular-metricas-viaje.js', () => ({
  calcularMetricasEstimadas: vi.fn(async () => ({
    tripId: 'trip-1',
    isInitialCalculation: true,
    emisiones: {
      metodoPrecision: 'por_defecto',
      emisionesKgco2eWtw: 100,
      intensidadGco2ePorTonKm: 50,
    },
  })),
}));

// ruta-parada-servicio parte 2: la ruta de dos paradas se verifica en su
// propio test unitario y contra Postgres (ruta-de-asignacion.integration).
// Acá solo importa que acceptOffer la cree dentro de su transacción.
const crearRutaMock = vi.fn(async () => ({ rutaId: 'ruta-1' }));
vi.mock('../../src/services/crear-ruta-de-asignacion.js', () => ({
  crearRutaDeAsignacion: (...args: unknown[]) => crearRutaMock(...(args as [])),
}));

// seguimiento-por-correo: el envío por correo se verifica en su propio test;
// acá solo importa que acceptOffer lo despache y que su falla no lo revierta.
const notifyEmailMock = vi.fn(async () => ({
  assignmentId: 'assign-1',
  skipped: false,
  enviados: 1,
}));
vi.mock('../../src/services/notify-tracking-link-email.js', () => ({
  notifyTrackingLinkEmailAtAssignment: (...args: unknown[]) => notifyEmailMock(...(args as [])),
}));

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
  updates?: unknown[][];
  inserts?: unknown[][];
}

function makeDb(queues: DbQueues = {}) {
  const selects = [...(queues.selects ?? [])];
  const updates = [...(queues.updates ?? [])];
  const inserts = [...(queues.inserts ?? [])];

  const forSpy = vi.fn();
  const buildSelectChain = () => {
    const chain: Record<string, unknown> = {
      from: vi.fn(() => chain),
      where: vi.fn(() => chain),
      // row lock del trip en acceptOffer (SELECT ... FOR UPDATE)
      for: vi.fn((mode: string) => {
        forSpy(mode);
        return chain;
      }),
      limit: vi.fn(async () => selects.shift() ?? []),
    };
    chain.then = (resolve: (v: unknown) => unknown) => {
      return Promise.resolve(resolve(selects.shift() ?? []));
    };
    return chain;
  };

  const buildUpdateChain = () => {
    const chain: Record<string, unknown> = {
      set: vi.fn(() => chain),
      where: vi.fn(() => chain),
      returning: vi.fn(async () => updates.shift() ?? []),
    };
    chain.then = (resolve: (v: unknown) => unknown) => {
      return Promise.resolve(resolve(updates.shift() ?? []));
    };
    return chain;
  };

  const insertedValues: unknown[] = [];
  const buildInsertChain = () => {
    const chain: Record<string, unknown> = {
      values: vi.fn((row: unknown) => {
        insertedValues.push(row);
        return chain;
      }),
      returning: vi.fn(async () => inserts.shift() ?? []),
    };
    chain.then = (resolve: (v: unknown) => unknown) => {
      return Promise.resolve(resolve(inserts.shift() ?? []));
    };
    return chain;
  };

  const tx = {
    select: vi.fn(() => buildSelectChain()),
    update: vi.fn(() => buildUpdateChain()),
    insert: vi.fn(() => buildInsertChain()),
  };

  return {
    transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    select: tx.select,
    update: tx.update,
    insert: tx.insert,
    forSpy,
    insertedValues,
  };
}

const OFFER_ID = '11111111-1111-4111-8111-111111111111';
const EMPRESA_ID = 'emp-uuid-1';
const USER_ID = 'user-uuid-1';
const TRIP_ID = 'trip-uuid-1';

const VALID_OFFER = {
  id: OFFER_ID,
  tripId: TRIP_ID,
  empresaId: EMPRESA_ID,
  status: 'pendiente',
  proposedPriceClp: 250000,
  suggestedVehicleId: 'veh-uuid-1',
  expiresAt: new Date(Date.now() + 60 * 60 * 1000), // 1h en futuro
};

// Estado aceptable del trip (guard anti accept-post-cancel): el accept
// hace un segundo SELECT (FOR UPDATE) del trip tras validar la oferta.
const VALID_TRIP = { id: TRIP_ID, status: 'ofertas_enviadas' };

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.clearAllMocks();
});

describe('acceptOffer', () => {
  it('throw OfferNotFoundError si offer no existe', async () => {
    const db = makeDb({ selects: [[]] });
    await expect(
      acceptOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
      }),
    ).rejects.toThrow(OfferNotFoundError);
  });

  it('throw OfferNotOwnedError si offer.empresaId no coincide', async () => {
    const db = makeDb({
      selects: [[{ ...VALID_OFFER, empresaId: 'OTRA-empresa' }]],
    });
    await expect(
      acceptOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
      }),
    ).rejects.toThrow(OfferNotOwnedError);
  });

  it('throw OfferNotPendingError si offer ya no está pendiente', async () => {
    const db = makeDb({
      selects: [[{ ...VALID_OFFER, status: 'aceptada' }]],
    });
    await expect(
      acceptOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
      }),
    ).rejects.toThrow(OfferNotPendingError);
  });

  it('throw OfferExpiredError si expiresAt en el pasado', async () => {
    const db = makeDb({
      selects: [[{ ...VALID_OFFER, expiresAt: new Date(Date.now() - 1000) }]],
    });
    await expect(
      acceptOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
      }),
    ).rejects.toThrow(OfferExpiredError);
  });

  it('throw TripNotAcceptableError si el trip está cancelado (race accept-post-cancel)', async () => {
    const db = makeDb({
      selects: [[VALID_OFFER], [{ id: TRIP_ID, status: 'cancelado' }]],
    });
    await expect(
      acceptOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
      }),
    ).rejects.toThrow(TripNotAcceptableError);
  });

  it('throw TripNotAcceptableError si el trip ya está asignado o expirado', async () => {
    for (const status of ['asignado', 'expirado']) {
      const db = makeDb({
        selects: [[VALID_OFFER], [{ id: TRIP_ID, status }]],
      });
      await expect(
        acceptOffer({
          db: db as never,
          logger: noopLogger,
          offerId: OFFER_ID,
          empresaId: EMPRESA_ID,
          userId: USER_ID,
        }),
      ).rejects.toThrow(TripNotAcceptableError);
    }
  });

  it('throw TripNotAcceptableError(missing) si la fila del trip no existe', async () => {
    const db = makeDb({
      selects: [[VALID_OFFER], []],
    });
    const promise = acceptOffer({
      db: db as never,
      logger: noopLogger,
      offerId: OFFER_ID,
      empresaId: EMPRESA_ID,
      userId: USER_ID,
    });
    await expect(promise).rejects.toThrow(TripNotAcceptableError);
    await expect(promise).rejects.toThrow(/missing/);
  });

  it('happy path: accept con 0 supersededOffers + assignment creado', async () => {
    const db = makeDb({
      selects: [[VALID_OFFER], [VALID_TRIP], [VALID_OFFER]],
      updates: [
        [{ ...VALID_OFFER, status: 'aceptada' }], // UPDATE offer
        [], // UPDATE supersededed (vacío, era la única)
        [{ id: TRIP_ID }], // UPDATE trip status (CAS retorna la fila)
      ],
      inserts: [
        [{ id: 'assign-1', tripId: TRIP_ID, vehicleId: 'veh-uuid-1', agreedPriceClp: 250000 }], // INSERT assignment
        [], // INSERT events
      ],
    });
    const result = await acceptOffer({
      db: db as never,
      logger: noopLogger,
      offerId: OFFER_ID,
      empresaId: EMPRESA_ID,
      userId: USER_ID,
    });
    expect(result.assignment.id).toBe('assign-1');
    expect(result.supersededOfferIds).toEqual([]);
    // El guard del trip DEBE tomar el row lock: si alguien borra el
    // .for('update'), este assert rompe (la serialización es el fix).
    expect(db.forSpy).toHaveBeenCalledWith('update');
  });

  it.each([
    ['envía el link por correo con la asignación creada', null],
    ['si el correo falla, la aceptación queda igual', new Error('resend caído')],
  ])('%s', async (_caso, falla) => {
    notifyEmailMock.mockClear();
    if (falla) {
      notifyEmailMock.mockRejectedValueOnce(falla);
    }
    const db = makeDb({
      selects: [[VALID_OFFER], [VALID_TRIP], [VALID_OFFER]],
      updates: [[{ ...VALID_OFFER, status: 'aceptada' }], [], [{ id: TRIP_ID }]],
      inserts: [
        [{ id: 'assign-1', tripId: TRIP_ID, vehicleId: 'veh-uuid-1', agreedPriceClp: 250000 }],
        [],
      ],
    });
    const emailDeps = {
      db: db as never,
      logger: noopLogger,
      emailSender: { send: vi.fn() },
      webAppUrl: 'https://app.boosterchile.com',
    };
    const result = await acceptOffer({
      db: db as never,
      logger: noopLogger,
      offerId: OFFER_ID,
      empresaId: EMPRESA_ID,
      userId: USER_ID,
      notifyTrackingLinkEmail: emailDeps,
    });
    expect(result.assignment.id).toBe('assign-1');
    expect(notifyEmailMock).toHaveBeenCalledWith(emailDeps, { assignmentId: 'assign-1' });
  });

  it('happy path: accept con N supersededOffers (otras offers pendientes del mismo trip)', async () => {
    const db = makeDb({
      selects: [[VALID_OFFER], [VALID_TRIP], [VALID_OFFER]],
      updates: [
        [{ ...VALID_OFFER, status: 'aceptada' }],
        [{ id: 'o2' }, { id: 'o3' }, { id: 'o4' }], // 3 supersededOffers
        [{ id: TRIP_ID }], // CAS trip → asignado
      ],
      inserts: [[{ id: 'assign-1', tripId: TRIP_ID, vehicleId: 'veh-uuid-1' }], []],
    });
    const result = await acceptOffer({
      db: db as never,
      logger: noopLogger,
      offerId: OFFER_ID,
      empresaId: EMPRESA_ID,
      userId: USER_ID,
    });
    expect(result.supersededOfferIds).toEqual(['o2', 'o3', 'o4']);
  });

  it('UPDATE offer con CAS no aplica (dejó de estar pendiente) → OfferNotPendingError', async () => {
    const db = makeDb({
      selects: [[VALID_OFFER], [VALID_TRIP], [VALID_OFFER]],
      updates: [[]], // UPDATE retorna vacío
    });
    await expect(
      acceptOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
      }),
    ).rejects.toBeInstanceOf(OfferNotPendingError);
  });

  // editar-anular-cargas PR1: la oferta se revalida con lock después del lock
  // del viaje. La carrera completa la cubre accept-oferta-cas.integration.
  it.each([
    ['ya no pendiente', { ...VALID_OFFER, status: 'expirada' }, OfferNotPendingError],
    [
      'vencida al relerla',
      { ...VALID_OFFER, expiresAt: new Date(Date.now() - 1000) },
      OfferExpiredError,
    ],
  ])('relectura tras el lock: %s → rechaza sin escribir', async (_caso, relectura, error) => {
    const db = makeDb({ selects: [[VALID_OFFER], [VALID_TRIP], [relectura]] });
    await expect(
      acceptOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
      }),
    ).rejects.toBeInstanceOf(error);
    expect(db.update).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
    // Dos locks: el del viaje y el de la oferta.
    expect(db.forSpy).toHaveBeenCalledTimes(2);
  });

  it('INSERT assignment retorna empty → throw', async () => {
    const db = makeDb({
      selects: [[VALID_OFFER], [VALID_TRIP], [VALID_OFFER]],
      updates: [[{ ...VALID_OFFER, status: 'aceptada' }]],
      inserts: [[]], // INSERT assignment vacío
    });
    await expect(
      acceptOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
      }),
    ).rejects.toThrow(/Insert assignment returned no row/);
  });

  it('crea la ruta de la asignación dentro de la transacción del accept', async () => {
    crearRutaMock.mockClear();
    const db = makeDb({
      selects: [[VALID_OFFER], [VALID_TRIP], [VALID_OFFER]],
      updates: [[{ ...VALID_OFFER, status: 'aceptada' }], [], [{ id: TRIP_ID }]],
      inserts: [[{ id: 'assign-1', tripId: TRIP_ID, vehicleId: 'veh-uuid-1' }], []],
    });
    await acceptOffer({
      db: db as never,
      logger: noopLogger,
      offerId: OFFER_ID,
      empresaId: EMPRESA_ID,
      userId: USER_ID,
    });
    expect(crearRutaMock).toHaveBeenCalledTimes(1);
    expect(crearRutaMock).toHaveBeenCalledWith(
      expect.objectContaining({ insert: expect.any(Function) }),
      { assignment: expect.objectContaining({ id: 'assign-1', tripId: TRIP_ID }), userId: USER_ID },
    );
  });

  it('si la ruta no se puede crear, el accept falla y no sigue', async () => {
    crearRutaMock.mockClear();
    crearRutaMock.mockRejectedValueOnce(new Error('sin ruta'));
    const db = makeDb({
      selects: [[VALID_OFFER], [VALID_TRIP], [VALID_OFFER]],
      updates: [[{ ...VALID_OFFER, status: 'aceptada' }], [], [{ id: TRIP_ID }]],
      inserts: [[{ id: 'assign-1', tripId: TRIP_ID, vehicleId: 'veh-uuid-1' }], []],
    });
    await expect(
      acceptOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
      }),
    ).rejects.toThrow('sin ruta');
    // Ni el supersede de ofertas hermanas ni el viaje a `asignado`: solo el
    // UPDATE de la oferta corrió antes de la ruta.
    expect(db.update).toHaveBeenCalledTimes(1);
  });

  it('acuña tracking_token_publico UUID v4 aunque el viaje no traiga destinatario', async () => {
    // El SELECT del trip en el accept solo trae id + status. No hay
    // destinatario_nombre / destinatario_whatsapp en esta fila: el token
    // no puede depender de esos campos.
    const db = makeDb({
      selects: [[VALID_OFFER], [VALID_TRIP], [VALID_OFFER]],
      updates: [[{ ...VALID_OFFER, status: 'aceptada' }], [], [{ id: TRIP_ID }]],
      inserts: [[{ id: 'assign-1', tripId: TRIP_ID, vehicleId: 'veh-uuid-1' }], []],
    });
    await acceptOffer({
      db: db as never,
      logger: noopLogger,
      offerId: OFFER_ID,
      empresaId: EMPRESA_ID,
      userId: USER_ID,
    });
    const assignmentInsert = db.insertedValues[0];
    expect(assignmentInsert).toEqual(
      expect.objectContaining({
        tripId: TRIP_ID,
        publicTrackingToken: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        ),
      }),
    );
    expect(VALID_TRIP).not.toHaveProperty('consigneeName');
    expect(VALID_TRIP).not.toHaveProperty('consigneeWhatsappE164');
  });

  it('suggestedVehicleId null → assignment.vehicleId queda null (sin vehículo)', async () => {
    const db = makeDb({
      selects: [
        [{ ...VALID_OFFER, suggestedVehicleId: null }],
        [VALID_TRIP],
        [{ ...VALID_OFFER, suggestedVehicleId: null }],
      ],
      updates: [[{ ...VALID_OFFER, status: 'aceptada' }], [], [{ id: TRIP_ID }]],
      inserts: [[{ id: 'assign-1', tripId: TRIP_ID, vehicleId: null }], []],
    });
    const result = await acceptOffer({
      db: db as never,
      logger: noopLogger,
      offerId: OFFER_ID,
      empresaId: EMPRESA_ID,
      userId: USER_ID,
    });
    expect(result.assignment.id).toBe('assign-1');
    const assignmentInsert = db.insertedValues[0] as { vehicleId: string | null };
    expect(assignmentInsert.vehicleId).toBeNull();
    expect(crearRutaMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        assignment: expect.objectContaining({ vehicleId: null }),
      }),
    );
  });
});

describe('rejectOffer', () => {
  it('throw OfferNotFoundError si offer no existe', async () => {
    const db = makeDb({ selects: [[]] });
    await expect(
      rejectOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
        reason: undefined,
      }),
    ).rejects.toThrow(OfferNotFoundError);
  });

  it('throw OfferNotOwnedError si empresaId no coincide', async () => {
    const db = makeDb({
      selects: [[{ ...VALID_OFFER, empresaId: 'OTRA' }]],
    });
    await expect(
      rejectOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
        reason: 'no me sirve',
      }),
    ).rejects.toThrow(OfferNotOwnedError);
  });

  it('throw OfferNotPendingError si offer ya no es pendiente', async () => {
    const db = makeDb({
      selects: [[{ ...VALID_OFFER, status: 'rechazada' }]],
    });
    await expect(
      rejectOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
        reason: undefined,
      }),
    ).rejects.toThrow(OfferNotPendingError);
  });

  it('happy path con reason: marca rechazada con rejectionReason', async () => {
    const db = makeDb({
      selects: [[VALID_OFFER]],
      updates: [[{ ...VALID_OFFER, status: 'rechazada', rejectionReason: 'fuera de zona' }]],
      inserts: [[]],
    });
    const result = await rejectOffer({
      db: db as never,
      logger: noopLogger,
      offerId: OFFER_ID,
      empresaId: EMPRESA_ID,
      userId: USER_ID,
      reason: 'fuera de zona',
    });
    expect(result.status).toBe('rechazada');
  });

  it('happy path SIN reason: marca rechazada sin rejectionReason', async () => {
    const db = makeDb({
      selects: [[VALID_OFFER]],
      updates: [[{ ...VALID_OFFER, status: 'rechazada' }]],
      inserts: [[]],
    });
    const result = await rejectOffer({
      db: db as never,
      logger: noopLogger,
      offerId: OFFER_ID,
      empresaId: EMPRESA_ID,
      userId: USER_ID,
      reason: undefined,
    });
    expect(result.status).toBe('rechazada');
  });

  it('UPDATE retorna empty → throw "Update offer returned no row"', async () => {
    const db = makeDb({
      selects: [[VALID_OFFER]],
      updates: [[]],
    });
    await expect(
      rejectOffer({
        db: db as never,
        logger: noopLogger,
        offerId: OFFER_ID,
        empresaId: EMPRESA_ID,
        userId: USER_ID,
        reason: undefined,
      }),
    ).rejects.toThrow(/Update offer returned no row/);
  });
});
