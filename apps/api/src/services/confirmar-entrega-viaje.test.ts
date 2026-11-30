import { getTableName } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';

// La ruta sigue a la asignación (ADR-088): aquí solo se comprueba que se pide.
const sincronizarRutaMock = vi.hoisted(() =>
  vi.fn(async () => ({ tipo: 'sin_cambios' as const, rutaId: 'ruta-1' })),
);
vi.mock('./sincronizar-ruta-de-asignacion.js', () => ({
  sincronizarRutaDeAsignacion: sincronizarRutaMock,
}));

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.GOOGLE_CLOUD_PROJECT = 'test';
});

// Mockeamos los side-effects post-commit (cert, scoring, coaching, liquidación,
// factor matching) — sus propios tests los cubren. Acá solo validamos la
// precondición de cierre flexible documental (F4-4a) dentro de la tx.
vi.mock('../services/emitir-certificado-viaje.js', () => ({
  emitirCertificadoViaje: vi.fn(async () => ({ skipped: true, reason: 'test' })),
}));
vi.mock('./emitir-certificado-viaje.js', () => ({
  emitirCertificadoViaje: vi.fn(async () => ({ skipped: true, reason: 'test' })),
}));
vi.mock('./calcular-metricas-viaje.js', () => ({
  recalcularNivelPostEntrega: vi.fn(async () => undefined),
}));
vi.mock('./actualizar-factor-matching.js', () => ({
  actualizarFactorMatchingViaje: vi.fn(async () => undefined),
}));
vi.mock('./calcular-score-conduccion-viaje.js', () => ({
  calcularScoreConduccionViaje: vi.fn(async () => undefined),
}));
vi.mock('./generar-coaching-viaje.js', () => ({
  generarCoachingViaje: vi.fn(async () => undefined),
}));
vi.mock('./liquidar-trip.js', () => ({ liquidarTrip: vi.fn(async () => ({ status: 'skipped' })) }));
// Por defecto la carga viaja sola en su ruta; los tests de ruta compartida lo cambian.
const rutaCompartidaMock = vi.hoisted(() =>
  vi.fn(async (): Promise<{ rutaId: string; cerrada: boolean } | null> => null),
);
vi.mock('./ruta-compartida.js', () => ({ rutaCompartidaDelViaje: rutaCompartidaMock }));
// La evidencia de posición lee la posición en vivo; aquí se fija su resultado.
const evidenciaMock = vi.hoisted(() =>
  vi.fn(async () => ({
    evidencia: {
      estado: 'lejos' as const,
      distanciaM: 12_400,
      posicion: { lat: -33.4372, lng: -70.6506 },
      fuente: 'movil' as const,
    },
    detenido: true,
  })),
);
vi.mock('./resolver-evidencia-entrega.js', () => ({ resolverEvidenciaEntrega: evidenciaMock }));
const cerrarRutaMock = vi.hoisted(() => vi.fn(async () => ({ cierre: null, certificados: 0 })));
vi.mock('./cerrar-huella-de-ruta.js', () => ({ cerrarRutaYCertificar: cerrarRutaMock }));

const { confirmarEntregaViaje } = await import('./confirmar-entrega-viaje.js');
const { liquidarTrip } = await import('./liquidar-trip.js');
const { emitirCertificadoViaje } = await import('./emitir-certificado-viaje.js');
const { recalcularNivelPostEntrega } = await import('./calcular-metricas-viaje.js');

const noop = (): void => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: noop,
  child: () => logger,
} as never;

const TRIP_ID = 'b3b8c1d2-0000-4000-8000-000000000010';
const SHIPPER_EMP = 'b3b8c1d2-0000-4000-8000-000000000020';
const USER_ID = 'b3b8c1d2-0000-4000-8000-000000000030';
const ASSIGN_ID = 'b3b8c1d2-0000-4000-8000-000000000040';

const corte = new Date('2026-06-18T00:00:00.000Z');

/**
 * Fake tx que responde a la secuencia de selects del service:
 *   1. trips (id/status/createdAt/generadorCargaEmpresaId)  [.limit con .for('update')]
 *   2. assignments (id/empresaId/deliveredAt)               [.limit]
 *   3. documentos_transporte (extractionStatus)             [sin .limit — devuelve array directo]
 * y captura los UPDATE/INSERT.
 */
function makeDb(opts: {
  tripStatus: string;
  tripCreatedAt: Date;
  documentos: Array<{ extractionStatus: string }>;
}) {
  const updates: unknown[] = [];

  const tx = {
    select: vi.fn((_cols?: unknown) => {
      const chain: Record<string, unknown> = {};
      let table: 'trips' | 'assignments' | 'docs' | 'unknown' = 'unknown';
      chain.from = vi.fn((t: unknown) => {
        let name: string | undefined;
        try {
          name = getTableName(t as Parameters<typeof getTableName>[0]);
        } catch {
          name = undefined;
        }
        if (name === 'viajes') {
          table = 'trips';
        } else if (name === 'asignaciones') {
          table = 'assignments';
        } else if (name === 'documentos_transporte') {
          table = 'docs';
        }
        return chain;
      });
      const rowsFor = (): unknown[] => {
        if (table === 'trips') {
          return [
            {
              id: TRIP_ID,
              status: opts.tripStatus,
              createdAt: opts.tripCreatedAt,
              generadorCargaEmpresaId: SHIPPER_EMP,
            },
          ];
        }
        if (table === 'assignments') {
          return [{ id: ASSIGN_ID, empresaId: SHIPPER_EMP, deliveredAt: null }];
        }
        if (table === 'docs') {
          return opts.documentos;
        }
        return [];
      };
      chain.where = vi.fn(() => chain);
      // El chain es thenable: `await select().from().where()` (docs query, sin
      // .limit) resuelve aquí; las demás encadenan .limit()/.for('update').
      chain.then = (resolve: (rows: unknown[]) => void) => resolve(rowsFor());
      // .limit() devuelve un sub-chain thenable que además expone .for('update')
      // (trips usa .where().limit(1).for('update'); assignments usa .where().limit(1)).
      chain.limit = vi.fn(() => {
        const limited: Record<string, unknown> = {
          then: (resolve: (rows: unknown[]) => void) => resolve(rowsFor()),
          for: vi.fn(() => ({
            then: (resolve: (rows: unknown[]) => void) => resolve(rowsFor()),
          })),
        };
        return limited;
      });
      return chain;
    }),
    update: vi.fn(() => {
      const chain: Record<string, unknown> = {};
      chain.set = vi.fn((v: unknown) => {
        updates.push(v);
        return chain;
      });
      chain.where = vi.fn(() => chain);
      chain.returning = vi.fn(async () => [{ id: TRIP_ID }]);
      return chain;
    }),
    insert: vi.fn(() => ({ values: vi.fn(async () => undefined) })),
  };

  const db = {
    transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    // post-commit select de assignment para liquidación
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({ limit: vi.fn(async () => [{ id: ASSIGN_ID }]) })),
      })),
    })),
  };

  return { db: db as never, updates };
}

const baseArgs = {
  logger,
  tripId: TRIP_ID,
  source: 'shipper' as const,
  actor: { empresaId: SHIPPER_EMP, userId: USER_ID },
  config: {},
};

describe('confirmarEntregaViaje — cierre flexible documental (F4-4a)', () => {
  it('sin documentClosePolicy: cierra sin precondición (backward-compat)', async () => {
    const { db } = makeDb({ tripStatus: 'asignado', tripCreatedAt: corte, documentos: [] });
    const r = await confirmarEntregaViaje({ ...baseArgs, db });
    expect(r.ok).toBe(true);
    expect(sincronizarRutaMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ origen: 'entrega_confirmada' }),
    );
  });

  it('post-commit: liquida con los flags de pricing v2 y v3 (ADR-079 §6)', async () => {
    const { db } = makeDb({ tripStatus: 'asignado', tripCreatedAt: corte, documentos: [] });
    await confirmarEntregaViaje({ ...baseArgs, db });
    await vi.waitFor(() =>
      expect(liquidarTrip).toHaveBeenCalledWith(
        expect.objectContaining({
          assignmentId: ASSIGN_ID,
          pricingV2Activated: expect.any(Boolean),
          pricingV3Activated: false,
        }),
      ),
    );
  });

  it('flag ON + orden nueva + 0 docs → rechaza con documento_requerido', async () => {
    const { db } = makeDb({
      tripStatus: 'asignado',
      tripCreatedAt: new Date('2026-06-20T00:00:00.000Z'),
      documentos: [],
    });
    const r = await confirmarEntregaViaje({
      ...baseArgs,
      db,
      documentClosePolicy: {
        requireDocumentToClose: true,
        requireTedDecode: false,
        requireDocumentSince: corte,
      },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('documento_requerido');
    }
  });

  it('flag ON + orden nueva + 1 doc pendiente → cierra (TED no requerido)', async () => {
    const { db } = makeDb({
      tripStatus: 'asignado',
      tripCreatedAt: new Date('2026-06-20T00:00:00.000Z'),
      documentos: [{ extractionStatus: 'pendiente' }],
    });
    const r = await confirmarEntregaViaje({
      ...baseArgs,
      db,
      documentClosePolicy: {
        requireDocumentToClose: true,
        requireTedDecode: false,
        requireDocumentSince: corte,
      },
    });
    expect(r.ok).toBe(true);
  });

  it('flag ON + orden legacy (antes del corte) + 0 docs → cierra (exenta)', async () => {
    const { db } = makeDb({
      tripStatus: 'asignado',
      tripCreatedAt: new Date('2026-06-01T00:00:00.000Z'),
      documentos: [],
    });
    const r = await confirmarEntregaViaje({
      ...baseArgs,
      db,
      documentClosePolicy: {
        requireDocumentToClose: true,
        requireTedDecode: false,
        requireDocumentSince: corte,
      },
    });
    expect(r.ok).toBe(true);
  });
});

/**
 * huella-consolidada parte 4 (ADR-089): una carga que viaja con otras recibe
 * su certificado cuando la ruta se cierra, no cuando se entrega.
 */
describe('confirmarEntregaViaje — carga en una ruta compartida', () => {
  const limpiar = () => {
    vi.mocked(emitirCertificadoViaje).mockClear();
    vi.mocked(recalcularNivelPostEntrega).mockClear();
    cerrarRutaMock.mockClear();
  };

  it('viaja sola: mide su huella y emite su certificado al entregar, como siempre', async () => {
    limpiar();
    const { db } = makeDb({ tripStatus: 'asignado', tripCreatedAt: corte, documentos: [] });
    await confirmarEntregaViaje({ ...baseArgs, db });
    expect(recalcularNivelPostEntrega).toHaveBeenCalledTimes(1);
    expect(emitirCertificadoViaje).toHaveBeenCalledTimes(1);
    expect(cerrarRutaMock).not.toHaveBeenCalled();
  });

  it('la ruta sigue abierta: no mide por viaje ni emite certificado (criterio 6)', async () => {
    limpiar();
    rutaCompartidaMock.mockResolvedValueOnce({ rutaId: 'ruta-1', cerrada: false });
    const { db } = makeDb({ tripStatus: 'asignado', tripCreatedAt: corte, documentos: [] });
    const r = await confirmarEntregaViaje({ ...baseArgs, db });
    expect(r.ok).toBe(true);
    expect(recalcularNivelPostEntrega).not.toHaveBeenCalled();
    expect(emitirCertificadoViaje).not.toHaveBeenCalled();
    expect(cerrarRutaMock).not.toHaveBeenCalled();
    // La liquidación es por viaje y no espera a la ruta.
    await vi.waitFor(() => expect(liquidarTrip).toHaveBeenCalled());
  });

  it('era la última parada: cierra la huella de la ruta y certifica desde ahí', async () => {
    limpiar();
    rutaCompartidaMock.mockResolvedValueOnce({ rutaId: 'ruta-1', cerrada: true });
    const { db } = makeDb({ tripStatus: 'asignado', tripCreatedAt: corte, documentos: [] });
    await confirmarEntregaViaje({ ...baseArgs, db });
    expect(cerrarRutaMock).toHaveBeenCalledWith(expect.objectContaining({ rutaId: 'ruta-1' }));
    expect(recalcularNivelPostEntrega).not.toHaveBeenCalled();
    expect(emitirCertificadoViaje).not.toHaveBeenCalled();
  });

  it('si el cierre de la ruta falla, la entrega queda confirmada igual', async () => {
    limpiar();
    rutaCompartidaMock.mockResolvedValueOnce({ rutaId: 'ruta-1', cerrada: true });
    cerrarRutaMock.mockRejectedValueOnce(new Error('sin base'));
    const { db } = makeDb({ tripStatus: 'asignado', tripCreatedAt: corte, documentos: [] });
    const r = await confirmarEntregaViaje({ ...baseArgs, db });
    expect(r.ok).toBe(true);
  });

  it('si no se puede leer la ruta, se trata como viaje solo', async () => {
    limpiar();
    rutaCompartidaMock.mockRejectedValueOnce(new Error('sin base'));
    const { db } = makeDb({ tripStatus: 'asignado', tripCreatedAt: corte, documentos: [] });
    await confirmarEntregaViaje({ ...baseArgs, db });
    expect(recalcularNivelPostEntrega).toHaveBeenCalledTimes(1);
    expect(emitirCertificadoViaje).toHaveBeenCalledTimes(1);
  });
});

describe('confirmarEntregaViaje — evidencia de posición (viaje-por-fases §3.1)', () => {
  it('entregada lejos del destino: queda confirmada y guarda «lejos» con su distancia', async () => {
    const { db, updates } = makeDb({
      tripStatus: 'en_proceso',
      tripCreatedAt: corte,
      documentos: [],
    });
    const r = await confirmarEntregaViaje({ ...baseArgs, db, receptorNombre: '  Marta Rojas ' });
    expect(r.ok).toBe(true);
    expect(updates).toContainEqual(
      expect.objectContaining({
        status: 'entregado',
        deliveryPositionStatus: 'lejos',
        deliveryDistanceM: 12_400,
        deliveryLatitude: '-33.4372000',
        deliveryLongitude: '-70.6506000',
        deliveryPositionSource: 'movil',
        deliveryReceiverName: 'Marta Rojas',
      }),
    );
  });

  it('en el destino: guarda «en_destino»', async () => {
    evidenciaMock.mockResolvedValueOnce({
      evidencia: {
        estado: 'en_destino' as never,
        distanciaM: 40,
        posicion: { lat: -33.5112, lng: -70.7526 },
        fuente: 'teltonika' as never,
      },
      detenido: true,
    });
    const { db, updates } = makeDb({
      tripStatus: 'en_proceso',
      tripCreatedAt: corte,
      documentos: [],
    });
    await confirmarEntregaViaje({ ...baseArgs, db });
    expect(updates).toContainEqual(
      expect.objectContaining({
        deliveryPositionStatus: 'en_destino',
        deliveryDistanceM: 40,
        deliveryReceiverName: null,
      }),
    );
  });

  it('si la posición no se puede leer, la entrega sigue y queda sin posición', async () => {
    evidenciaMock.mockRejectedValueOnce(new Error('db caída'));
    const { db, updates } = makeDb({
      tripStatus: 'en_proceso',
      tripCreatedAt: corte,
      documentos: [],
    });
    const r = await confirmarEntregaViaje({ ...baseArgs, db });
    expect(r.ok).toBe(true);
    expect(updates).toContainEqual(
      expect.objectContaining({
        deliveryPositionStatus: 'sin_posicion',
        deliveryDistanceM: null,
        deliveryLatitude: null,
      }),
    );
  });
});
