import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isUuidLike, maskPlate } from '../../src/services/get-public-tracking.js';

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
  typeof import('../../src/services/get-public-tracking.js').getPublicTracking
>[0]['logger'];

const VALID_TOKEN = '550e8400-e29b-41d4-a716-446655440000';

describe('isUuidLike', () => {
  it('UUID v4 válido → true', () => {
    expect(isUuidLike(VALID_TOKEN)).toBe(true);
  });

  it('UUID v1 también pasa (el regex acepta cualquier hex 8-4-4-4-12)', () => {
    expect(isUuidLike('00000000-0000-1000-8000-000000000000')).toBe(true);
  });

  it('case-insensitive', () => {
    expect(isUuidLike('550E8400-E29B-41D4-A716-446655440000')).toBe(true);
  });

  it('sin guiones → false', () => {
    expect(isUuidLike('550e8400e29b41d4a716446655440000')).toBe(false);
  });

  it('chars no-hex → false', () => {
    expect(isUuidLike('zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz')).toBe(false);
  });

  it('strings random → false', () => {
    expect(isUuidLike('not-a-token')).toBe(false);
    expect(isUuidLike('')).toBe(false);
    expect(isUuidLike('hello world')).toBe(false);
  });

  it('SQL injection attempt → false (no pasa el regex)', () => {
    expect(isUuidLike("' OR 1=1 --")).toBe(false);
  });
});

describe('maskPlate', () => {
  it('plate típica chilena XXNN-NN → enmascara prefijo', () => {
    expect(maskPlate('GR-AS12')).toBe('***AS12');
  });

  it('plate sin guion ni espacios', () => {
    expect(maskPlate('GRAS12')).toBe('**AS12');
  });

  it('plate corta (≤4 chars) NO enmascara — fallback', () => {
    expect(maskPlate('AB12')).toBe('AB12');
    expect(maskPlate('AB')).toBe('AB');
  });

  it('case insensitive normaliza a uppercase', () => {
    expect(maskPlate('gras12')).toBe('**AS12');
  });

  it('strip de espacios internos', () => {
    expect(maskPlate('GR AS 12')).toBe('**AS12');
  });
});

describe('getPublicTracking', () => {
  /**
   * Stub del DB con dos selects en cadena: assignment+trip+vehicle, luego
   * telemetry points. Ambos usan select().from().*.where().limit().
   * El segundo además tiene innerJoin / orderBy.
   */
  function makeDbStub(opts: {
    assignmentRow?: {
      assignmentId: string;
      tripStatus: string;
      trackingCode: string;
      originAddr: string;
      destAddr: string;
      destRegionCode?: string | null;
      originRegionCode?: string | null;
      originComunaCode?: string | null;
      destComunaCode?: string | null;
      cargoType: string;
      /** Null = asignación aceptada sin vehículo (matching-desde-la-carga §3.7). */
      vehicleId: string | null;
      vehicleType: string | null;
      vehiclePlate: string | null;
      /** Nuevos (fix privacidad): default aceptado=ahora, resto null → no expira. */
      acceptedAt?: Date;
      deliveredAt?: Date | null;
      cancelledAt?: Date | null;
      tokenExpiresAt?: Date | null;
      /** viaje-por-fases §3.5: evidencia de la entrega y métricas de huella. */
      deliveryPositionStatus?: string | null;
      emisionesReales?: string | null;
      emisionesEstimadas?: string | null;
      certificationLevel?: string | null;
      routeDataSource?: string | null;
      coveragePct?: string | null;
    } | null;
    pings?: Array<{
      timestamp: Date;
      latitude: string | null;
      longitude: string | null;
      speedKmh: number | null;
    }>;
    /**
     * Pings de `posiciones_movil_conductor` (3er select). Solo se consulta si
     * Teltonika no trae nada fresco; `velocidad_kmh` es numeric → string.
     */
    mobilePings?: Array<{
      timestamp: Date;
      latitude: string;
      longitude: string;
      speedKmh: string | null;
      angleDeg?: number | null;
    }>;
  }) {
    const row = opts.assignmentRow
      ? {
          acceptedAt: new Date(),
          deliveredAt: null,
          cancelledAt: null,
          tokenExpiresAt: null,
          destRegionCode: null,
          originRegionCode: null,
          originComunaCode: null,
          destComunaCode: null,
          ...opts.assignmentRow,
        }
      : null;
    const responses: Array<unknown[]> = [
      row ? [row] : [],
      // En `asignado` el resolutor pregunta primero si el vehículo tiene otra
      // asignación en curso (seguimiento-publico-minimizacion §3.2): ninguna.
      ...(row?.tripStatus === 'asignado' ? [[]] : []),
      opts.pings ?? [],
      opts.mobilePings ?? [],
    ];
    let callIdx = 0;

    const limitFn = vi.fn(() => Promise.resolve(responses[callIdx++] ?? []));
    const orderByFn = vi.fn(() => ({ limit: limitFn }));
    const whereFn = vi.fn(() => ({ limit: limitFn, orderBy: orderByFn }));
    // Lookup: assignments ⋈ trips (INNER) ⟕ vehicles (LEFT) — sin vehículo
    // la fila del token sigue existiendo.
    // El segundo LEFT JOIN trae las métricas (huella del viaje entregado).
    const leftJoinFn = vi.fn(() => ({ where: whereFn, leftJoin: () => ({ where: whereFn }) }));
    const innerJoin2 = vi.fn(() => ({ where: whereFn, innerJoin: () => ({ where: whereFn }) }));
    const innerJoin1 = vi.fn(() => ({
      innerJoin: innerJoin2,
      leftJoin: leftJoinFn,
      where: whereFn,
    }));
    const fromFn = vi.fn(() => ({ innerJoin: innerJoin1, leftJoin: leftJoinFn, where: whereFn }));
    const selectFn = vi.fn(() => ({ from: fromFn }));

    return { db: { select: selectFn } as never, selectFn, leftJoinFn, innerJoin1 };
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('token con formato inválido → not_found sin pegar DB', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const { db } = makeDbStub({});
    const result = await getPublicTracking({ db, logger: noopLogger, token: 'not-a-token' });
    expect(result.status).toBe('not_found');
  });

  it('SQL injection attempt → not_found (regex defensa)', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const { db } = makeDbStub({});
    const result = await getPublicTracking({
      db,
      logger: noopLogger,
      token: "' OR 1=1 --",
    });
    expect(result.status).toBe('not_found');
  });

  it('token válido pero no existe en DB → not_found', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const { db } = makeDbStub({ assignmentRow: null });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('not_found');
  });

  it('token válido sin vehículo → found con vehículo por asignar (LEFT JOIN)', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const { db, leftJoinFn, innerJoin1 } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a-sin-veh',
        tripStatus: 'asignado',
        trackingCode: 'BOO-PEND01',
        originAddr: 'origen',
        destAddr: 'destino',
        cargoType: 'carga_seca',
        vehicleId: null,
        vehicleType: null,
        vehiclePlate: null,
      },
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.trip.tracking_code).toBe('BOO-PEND01');
      expect(result.vehicle).toEqual({ type: 'por_asignar', plate_partial: null });
      expect(result.position).toBeNull();
      expect(result.position_source).toBeNull();
      expect(result.eta_minutes).toBeNull();
    }
    expect(innerJoin1).toHaveBeenCalled();
    expect(leftJoinFn).toHaveBeenCalled();
  });

  it('found sin pings → position null + progress null', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const { db } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a1',
        tripStatus: 'en_proceso',
        trackingCode: 'BOO-XYZ987',
        originAddr: 'Av. Apoquindo 123, Las Condes',
        destAddr: 'Calle Coquimbo 45, La Serena',
        cargoType: 'carga_seca',
        vehicleId: 'v1',
        vehicleType: 'camion_3_4',
        vehiclePlate: 'GR-AS12',
      },
      pings: [],
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.trip.tracking_code).toBe('BOO-XYZ987');
      expect(result.trip.status).toBe('en_proceso');
      expect(result.vehicle.plate_partial).toBe('***AS12');
      expect(result.position).toBeNull();
      expect(result.progress.avg_speed_kmh_last_15min).toBeNull();
      expect(result.progress.last_position_age_seconds).toBeNull();
      expect(result.eta_minutes).toBeNull();
    }
  });

  it('found con pings recientes → position numérica + progress poblado', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    // Timestamps relativos a "ahora" — el service usa Date.now() para el
    // cutoff de la ventana 15min; si fijamos timestamps en un date
    // estático del pasado, caen fuera de la ventana en vez de la entrada.
    const now = Date.now();
    const ts = new Date(now - 60_000); // 1 min atrás → IN window
    const { db } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a1',
        tripStatus: 'en_proceso',
        trackingCode: 'BOO-XYZ987',
        originAddr: 'origen',
        destAddr: 'destino',
        cargoType: 'carga_seca',
        vehicleId: 'v1',
        vehicleType: 'camion_3_4',
        vehiclePlate: 'GR-AS12',
      },
      pings: [
        // DESC: el primero es el más reciente.
        { timestamp: ts, latitude: '-33.4172', longitude: '-70.6063', speedKmh: 65 },
        {
          timestamp: new Date(now - 5 * 60_000), // 5 min atrás → IN
          latitude: '-33.4',
          longitude: '-70.6',
          speedKmh: 60,
        },
        {
          timestamp: new Date(now - 10 * 60_000), // 10 min atrás → IN
          latitude: '-33.39',
          longitude: '-70.59',
          speedKmh: 70,
        },
      ],
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found' && result.position) {
      expect(result.position.latitude).toBeCloseTo(-33.4172, 4);
      expect(result.position.longitude).toBeCloseTo(-70.6063, 4);
      expect(result.position.speed_kmh).toBe(65);
      expect(result.position.timestamp).toBe(ts.toISOString());
      // progress: avg de [65, 60, 70] = 65.0
      expect(result.progress.avg_speed_kmh_last_15min).toBeCloseTo(65, 1);
      // last_position_age_seconds debería ser ~60 ± slack del runtime.
      expect(result.progress.last_position_age_seconds).toBeGreaterThanOrEqual(59);
      expect(result.progress.last_position_age_seconds).toBeLessThanOrEqual(62);
    }
  });

  it('NO expone vehiclePlate completa — solo enmascarada', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const { db } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a1',
        tripStatus: 'asignado',
        trackingCode: 'BOO-1',
        originAddr: 'A',
        destAddr: 'B',
        cargoType: 'carga_seca',
        vehicleId: 'v1',
        vehicleType: 'camion_3_4',
        vehiclePlate: 'TOPSECRET99',
      },
      pings: [],
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      // 11 chars TOPSECRET99 → 7 estrellas + ET99 (últimos 4)
      expect(result.vehicle.plate_partial).toBe('*******ET99');
      expect(result.vehicle.plate_partial).not.toContain('TOPSECRET');
    }
  });

  // ---- `.specs/seguimiento-publico-minimizacion/` §3.4 ----

  it('origen y destino salen como «Comuna, Región», nunca la dirección de la carga', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const { db } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a1',
        tripStatus: 'entregado',
        trackingCode: 'BOO-ZONA01',
        originAddr: 'Av. Apoquindo 123, depto 45',
        destAddr: 'Calle Coquimbo 45, bodega 3',
        originRegionCode: 'XIII',
        originComunaCode: '13114',
        destRegionCode: 'IV',
        destComunaCode: '04101',
        cargoType: 'carga_seca',
        vehicleId: 'v1',
        vehicleType: 'camion_3_4',
        vehiclePlate: 'GR-AS12',
        deliveredAt: new Date(),
      },
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.trip.origin_address).toBe('Las Condes, Metropolitana');
      expect(result.trip.destination_address).toBe('La Serena, Coquimbo');
      const cuerpo = JSON.stringify(result);
      expect(cuerpo).not.toContain('Apoquindo');
      expect(cuerpo).not.toContain('bodega 3');
    }
  });

  it('carga sin comuna → solo la región', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const { db } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a1',
        tripStatus: 'entregado',
        trackingCode: 'BOO-ZONA02',
        originAddr: 'Av. Apoquindo 123',
        destAddr: 'Calle Coquimbo 45',
        originRegionCode: 'XIII',
        destRegionCode: 'IV',
        destComunaCode: 'no-existe',
        cargoType: 'carga_seca',
        vehicleId: 'v1',
        vehicleType: 'camion_3_4',
        vehiclePlate: 'GR-AS12',
        deliveredAt: new Date(),
      },
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.trip.origin_address).toBe('Metropolitana');
      expect(result.trip.destination_address).toBe('Coquimbo');
    }
  });

  // ---- Tracking en vivo unificado (.specs/tracking-live-unificado/) ----

  const ACTIVE_ROW = {
    assignmentId: 'a1',
    tripStatus: 'en_proceso',
    trackingCode: 'BOO-XDIPN3',
    originAddr: 'origen',
    destAddr: 'destino',
    destRegionCode: 'IV',
    cargoType: 'carga_seca',
    vehicleId: 'v1',
    vehicleType: 'camion_3_4',
    vehiclePlate: 'GR-AS12',
  };

  it('solo GPS del móvil (sin Teltonika) → position no null + position_source mobile + ETA', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const now = Date.now();
    const ts = new Date(now - 30_000);
    const { db } = makeDbStub({
      assignmentRow: ACTIVE_ROW,
      pings: [],
      mobilePings: [
        { timestamp: ts, latitude: '-33.4172000', longitude: '-70.6063000', speedKmh: '62.00' },
        {
          timestamp: new Date(now - 4 * 60_000),
          latitude: '-33.4300000',
          longitude: '-70.6200000',
          speedKmh: '58.00',
        },
      ],
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.position_source).toBe('mobile');
      expect(result.position).toEqual({
        timestamp: ts.toISOString(),
        latitude: -33.4172,
        longitude: -70.6063,
        speed_kmh: 62,
      });
      expect(result.progress.avg_speed_kmh_last_15min).toBeCloseTo(60, 1);
      expect(result.progress.last_position_age_seconds).toBeGreaterThanOrEqual(29);
      // Sin routesProjectId → ETA de centroide (Santiago → La Serena a 60 km/h).
      expect(result.eta_minutes).toBeGreaterThan(60);
    }
  });

  it('móvil sin velocidad reportada → posición sí, ETA null (degradación explícita)', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const now = Date.now();
    const { db } = makeDbStub({
      assignmentRow: ACTIVE_ROW,
      pings: [],
      mobilePings: [
        {
          timestamp: new Date(now - 20_000),
          latitude: '-33.4172000',
          longitude: '-70.6063000',
          speedKmh: null,
        },
        {
          timestamp: new Date(now - 60_000),
          latitude: '-33.4180000',
          longitude: '-70.6070000',
          speedKmh: null,
        },
      ],
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.position_source).toBe('mobile');
      expect(result.position?.speed_kmh).toBeNull();
      expect(result.progress.avg_speed_kmh_last_15min).toBeNull();
      expect(result.eta_minutes).toBeNull();
    }
  });

  it('Teltonika fresco → position_source teltonika y el móvil no se consulta', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const now = Date.now();
    const { db, selectFn } = makeDbStub({
      assignmentRow: ACTIVE_ROW,
      pings: [
        {
          timestamp: new Date(now - 60_000),
          latitude: '-33.4500000',
          longitude: '-70.6600000',
          speedKmh: 70,
        },
      ],
      mobilePings: [
        {
          timestamp: new Date(now - 5_000),
          latitude: '-33.0000000',
          longitude: '-70.0000000',
          speedKmh: '10.00',
        },
      ],
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.position_source).toBe('teltonika');
      expect(result.position?.latitude).toBeCloseTo(-33.45, 4);
    }
    // assignment + telemetría; nunca el 3er select (móvil).
    expect(selectFn).toHaveBeenCalledTimes(2);
  });

  it('sin Teltonika ni móvil → position null, position_source null, eta null', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const { db } = makeDbStub({ assignmentRow: ACTIVE_ROW, pings: [], mobilePings: [] });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.position).toBeNull();
      expect(result.position_source).toBeNull();
      expect(result.eta_minutes).toBeNull();
    }
  });

  it('estado entregado con móvil reciente → position_source null y sin consultas de posición', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const now = Date.now();
    const { db, selectFn } = makeDbStub({
      assignmentRow: {
        ...ACTIVE_ROW,
        tripStatus: 'entregado',
        deliveredAt: new Date(now - 3_600_000),
      },
      pings: [],
      mobilePings: [
        {
          timestamp: new Date(now - 5_000),
          latitude: '-33.4172000',
          longitude: '-70.6063000',
          speedKmh: '30.00',
        },
      ],
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.position).toBeNull();
      expect(result.position_source).toBeNull();
      expect(result.eta_minutes).toBeNull();
    }
    expect(selectFn).toHaveBeenCalledTimes(1);
  });

  // ---- Fix privacidad: corte de posición por estado + TTL/revocación ----

  it('estado terminal (entregado) → corta position/progress/eta; trip + vehículo visibles', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const now = Date.now();
    const { db } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a1',
        tripStatus: 'entregado',
        trackingCode: 'BOO-DELIV1',
        originAddr: 'Origen X',
        destAddr: 'Destino Y',
        cargoType: 'carga_seca',
        vehicleId: 'v1',
        vehicleType: 'camion_3_4',
        vehiclePlate: 'GR-AS12',
        acceptedAt: new Date(now - 60 * 60_000),
        deliveredAt: new Date(now - 60 * 60_000), // entregado hace 1h → NO expirado
      },
      // Pings RECIENTES: el vehículo sigue reportando (ya en otra carga) → fuga si no se corta.
      pings: [
        { timestamp: new Date(now - 60_000), latitude: '-33.0', longitude: '-71.0', speedKmh: 80 },
      ],
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      // Corte de privacidad: nada de posición viva en estado terminal.
      expect(result.position).toBeNull();
      expect(result.progress.avg_speed_kmh_last_15min).toBeNull();
      expect(result.progress.last_position_age_seconds).toBeNull();
      expect(result.eta_minutes).toBeNull();
      // Pero el destinatario SÍ ve que se entregó + ruta + vehículo.
      expect(result.trip.status).toBe('entregado');
      expect(result.trip.tracking_code).toBe('BOO-DELIV1');
      // Sin comuna ni región en la carga: no hay zona que mostrar.
      expect(result.trip.origin_address).toBe('—');
      expect(result.trip.destination_address).toBe('—');
      expect(result.vehicle.plate_partial).toBe('***AS12');
      // Entrega anterior a la regla de evidencia: ni se afirma ni se niega.
      expect(result.entrega?.con_evidencia_posicion).toBeNull();
      expect(result.huella).toBeNull();
    }
  });

  it('entregado lejos del destino → sin evidencia de posición, con huella y su sello', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const now = Date.now();
    const entregadoEn = new Date(now - 60 * 60_000);
    const { db } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a1',
        tripStatus: 'entregado',
        trackingCode: 'BOO-LEJOS1',
        originAddr: 'Origen X',
        destAddr: 'Destino Y',
        cargoType: 'carga_seca',
        vehicleId: 'v1',
        vehicleType: 'camion_3_4',
        vehiclePlate: 'GR-AS12',
        acceptedAt: new Date(now - 2 * 60 * 60_000),
        deliveredAt: entregadoEn,
        deliveryPositionStatus: 'lejos',
        emisionesReales: null,
        emisionesEstimadas: '12.400',
        certificationLevel: 'secundario_modeled',
        routeDataSource: 'maps_directions',
        coveragePct: '0',
      },
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.entrega).toEqual({
        entregado_en: entregadoEn.toISOString(),
        con_evidencia_posicion: false,
      });
      expect(result.huella).toEqual({ kg_co2e: 12.4, presentacion: 'estimado' });
      // Minimización: ni distancia ni coordenadas ni quién recibió.
      expect(JSON.stringify(result)).not.toMatch(/distancia|receptor|latitud/);
    }
  });

  it('entregado en el destino → con evidencia de posición', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const now = Date.now();
    const { db } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a1',
        tripStatus: 'entregado',
        trackingCode: 'BOO-DEST01',
        originAddr: 'Origen X',
        destAddr: 'Destino Y',
        cargoType: 'carga_seca',
        vehicleId: 'v1',
        vehicleType: 'camion_3_4',
        vehiclePlate: 'GR-AS12',
        acceptedAt: new Date(now - 2 * 60 * 60_000),
        deliveredAt: new Date(now - 60 * 60_000),
        deliveryPositionStatus: 'en_destino',
      },
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status === 'found' && result.entrega?.con_evidencia_posicion).toBe(true);
  });

  it('en camino no expone entrega ni huella', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const { db } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a1',
        tripStatus: 'en_proceso',
        trackingCode: 'BOO-RUTA01',
        originAddr: 'Origen X',
        destAddr: 'Destino Y',
        cargoType: 'carga_seca',
        vehicleId: 'v1',
        vehicleType: 'camion_3_4',
        vehiclePlate: 'GR-AS12',
        emisionesEstimadas: '12.400',
      },
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.entrega).toBeNull();
      expect(result.huella).toBeNull();
    }
  });

  it('estado cancelado → mismo corte de posición', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const now = Date.now();
    const { db } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a1',
        tripStatus: 'cancelado',
        trackingCode: 'BOO-CANC1',
        originAddr: 'A',
        destAddr: 'B',
        cargoType: 'carga_seca',
        vehicleId: 'v1',
        vehicleType: 'camion_3_4',
        vehiclePlate: 'GR-AS12',
        acceptedAt: new Date(now - 60 * 60_000),
        cancelledAt: new Date(now - 60 * 60_000),
      },
      pings: [
        { timestamp: new Date(now - 60_000), latitude: '-33.0', longitude: '-71.0', speedKmh: 80 },
      ],
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.position).toBeNull();
      expect(result.trip.status).toBe('cancelado');
    }
  });

  it('token expirado (entregado hace 8 días) → not_found neutro', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const now = Date.now();
    const eightDays = 8 * 86_400_000;
    const { db } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a1',
        tripStatus: 'entregado',
        trackingCode: 'BOO-OLD1',
        originAddr: 'A',
        destAddr: 'B',
        cargoType: 'carga_seca',
        vehicleId: 'v1',
        vehicleType: 'camion_3_4',
        vehiclePlate: 'GR-AS12',
        acceptedAt: new Date(now - eightDays),
        deliveredAt: new Date(now - eightDays), // entregado+7d < now → expirado
      },
      pings: [],
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('not_found');
  });

  it('revocación: override tracking_token_expira_en en el pasado → not_found', async () => {
    const { getPublicTracking } = await import('../../src/services/get-public-tracking.js');
    const now = Date.now();
    const { db } = makeDbStub({
      assignmentRow: {
        assignmentId: 'a1',
        tripStatus: 'en_proceso', // activo, pero revocado explícitamente
        trackingCode: 'BOO-REV1',
        originAddr: 'A',
        destAddr: 'B',
        cargoType: 'carga_seca',
        vehicleId: 'v1',
        vehicleType: 'camion_3_4',
        vehiclePlate: 'GR-AS12',
        acceptedAt: new Date(now - 60_000),
        tokenExpiresAt: new Date(now - 60_000), // revocado
      },
      pings: [
        { timestamp: new Date(now - 30_000), latitude: '-33.0', longitude: '-71.0', speedKmh: 80 },
      ],
    });
    const result = await getPublicTracking({ db, logger: noopLogger, token: VALID_TOKEN });
    expect(result.status).toBe('not_found');
  });
});

describe('computeTokenExpiry', () => {
  const DAY = 86_400_000;
  const NOW = new Date('2026-05-10T15:00:00Z').getTime();

  it('activo (sin terminal, sin override) → aceptado + 30d (cap absoluto)', async () => {
    const { computeTokenExpiry } = await import('../../src/services/get-public-tracking.js');
    expect(
      computeTokenExpiry({
        acceptedAtMs: NOW,
        deliveredAtMs: null,
        cancelledAtMs: null,
        overrideMs: null,
      }),
    ).toBe(NOW + 30 * DAY);
  });

  it('entregado reciente → entregado + 7d', async () => {
    const { computeTokenExpiry } = await import('../../src/services/get-public-tracking.js');
    expect(
      computeTokenExpiry({
        acceptedAtMs: NOW - 2 * DAY,
        deliveredAtMs: NOW,
        cancelledAtMs: null,
        overrideMs: null,
      }),
    ).toBe(NOW + 7 * DAY);
  });

  it('cancelado reciente → cancelado + 7d', async () => {
    const { computeTokenExpiry } = await import('../../src/services/get-public-tracking.js');
    expect(
      computeTokenExpiry({
        acceptedAtMs: NOW - 2 * DAY,
        deliveredAtMs: null,
        cancelledAtMs: NOW,
        overrideMs: null,
      }),
    ).toBe(NOW + 7 * DAY);
  });

  it('override gana, incluso en el pasado (revocación)', async () => {
    const { computeTokenExpiry } = await import('../../src/services/get-public-tracking.js');
    expect(
      computeTokenExpiry({
        acceptedAtMs: NOW,
        deliveredAtMs: null,
        cancelledAtMs: null,
        overrideMs: NOW - 1000,
      }),
    ).toBe(NOW - 1000);
  });

  it('cap absoluto: entregado muy tardío no supera aceptado + 30d', async () => {
    const { computeTokenExpiry } = await import('../../src/services/get-public-tracking.js');
    expect(
      computeTokenExpiry({
        acceptedAtMs: NOW,
        deliveredAtMs: NOW + 29 * DAY, // entregado+7d = NOW+36d > aceptado+30d
        cancelledAtMs: null,
        overrideMs: null,
      }),
    ).toBe(NOW + 30 * DAY);
  });
});

describe('computeProgress', () => {
  const NOW_MS = new Date('2026-05-10T15:00:00Z').getTime();

  it('sin pings → todo null', async () => {
    const { computeProgress } = await import('../../src/services/get-public-tracking.js');
    expect(computeProgress({ pings: [], nowMs: NOW_MS })).toEqual({
      avg_speed_kmh_last_15min: null,
      last_position_age_seconds: null,
    });
  });

  it('1 ping → last_position_age computed, avg_speed null (necesita ≥2)', async () => {
    const { computeProgress } = await import('../../src/services/get-public-tracking.js');
    const result = computeProgress({
      pings: [{ timestamp: new Date(NOW_MS - 30_000), speedKmh: 50 }],
      nowMs: NOW_MS,
    });
    expect(result.last_position_age_seconds).toBe(30);
    expect(result.avg_speed_kmh_last_15min).toBeNull();
  });

  it('2+ pings con speeds positivos → avg_speed redondeado a 1 decimal', async () => {
    const { computeProgress } = await import('../../src/services/get-public-tracking.js');
    const result = computeProgress({
      pings: [
        { timestamp: new Date(NOW_MS - 60_000), speedKmh: 60 },
        { timestamp: new Date(NOW_MS - 120_000), speedKmh: 70 },
        { timestamp: new Date(NOW_MS - 180_000), speedKmh: 80 },
      ],
      nowMs: NOW_MS,
    });
    expect(result.avg_speed_kmh_last_15min).toBeCloseTo(70, 1);
    expect(result.last_position_age_seconds).toBe(60);
  });

  it('todos los speeds = 0 → avg_speed null (ambiguo: parado vs GPS roto)', async () => {
    const { computeProgress } = await import('../../src/services/get-public-tracking.js');
    const result = computeProgress({
      pings: [
        { timestamp: new Date(NOW_MS - 60_000), speedKmh: 0 },
        { timestamp: new Date(NOW_MS - 120_000), speedKmh: 0 },
      ],
      nowMs: NOW_MS,
    });
    expect(result.avg_speed_kmh_last_15min).toBeNull();
  });

  it('pings con speedKmh=null se excluyen del avg', async () => {
    const { computeProgress } = await import('../../src/services/get-public-tracking.js');
    const result = computeProgress({
      pings: [
        { timestamp: new Date(NOW_MS - 60_000), speedKmh: null },
        { timestamp: new Date(NOW_MS - 120_000), speedKmh: 60 },
        { timestamp: new Date(NOW_MS - 180_000), speedKmh: 80 },
      ],
      nowMs: NOW_MS,
    });
    expect(result.avg_speed_kmh_last_15min).toBeCloseTo(70, 1);
  });

  it('pings fuera de ventana 15min se excluyen del avg', async () => {
    const { computeProgress } = await import('../../src/services/get-public-tracking.js');
    const result = computeProgress({
      pings: [
        { timestamp: new Date(NOW_MS - 60_000), speedKmh: 60 }, // 1 min — IN
        { timestamp: new Date(NOW_MS - 16 * 60_000), speedKmh: 200 }, // 16 min — OUT
        { timestamp: new Date(NOW_MS - 25 * 60_000), speedKmh: 200 }, // 25 min — OUT
      ],
      nowMs: NOW_MS,
    });
    // Solo el primero está en ventana; con <2 → avg null.
    expect(result.avg_speed_kmh_last_15min).toBeNull();
    // Pero last_position_age usa el más reciente.
    expect(result.last_position_age_seconds).toBe(60);
  });

  it('last_position_age clamped a 0 si timestamp futuro (clock skew)', async () => {
    const { computeProgress } = await import('../../src/services/get-public-tracking.js');
    const result = computeProgress({
      pings: [{ timestamp: new Date(NOW_MS + 30_000), speedKmh: 50 }], // 30s futuro
      nowMs: NOW_MS,
    });
    expect(result.last_position_age_seconds).toBe(0);
  });
});

describe('computeEtaMinutes', () => {
  // Punto de referencia: Santiago (RM/XIII centroid).
  const SANTIAGO_LAT = -33.4489;
  const SANTIAGO_LNG = -70.6693;

  it('trip status entregado → null', async () => {
    const { computeEtaMinutes } = await import('../../src/services/get-public-tracking.js');
    expect(
      computeEtaMinutes({
        currentLat: SANTIAGO_LAT,
        currentLng: SANTIAGO_LNG,
        destRegionCode: 'IV',
        avgSpeedKmh: 80,
        tripStatus: 'entregado',
      }),
    ).toBeNull();
  });

  it('trip status cancelado → null', async () => {
    const { computeEtaMinutes } = await import('../../src/services/get-public-tracking.js');
    expect(
      computeEtaMinutes({
        currentLat: SANTIAGO_LAT,
        currentLng: SANTIAGO_LNG,
        destRegionCode: 'IV',
        avgSpeedKmh: 80,
        tripStatus: 'cancelado',
      }),
    ).toBeNull();
  });

  it('sin posición actual → null', async () => {
    const { computeEtaMinutes } = await import('../../src/services/get-public-tracking.js');
    expect(
      computeEtaMinutes({
        currentLat: null,
        currentLng: null,
        destRegionCode: 'IV',
        avgSpeedKmh: 80,
        tripStatus: 'en_proceso',
      }),
    ).toBeNull();
  });

  it('sin avg speed (<2 pings o avg=0) → null', async () => {
    const { computeEtaMinutes } = await import('../../src/services/get-public-tracking.js');
    expect(
      computeEtaMinutes({
        currentLat: SANTIAGO_LAT,
        currentLng: SANTIAGO_LNG,
        destRegionCode: 'IV',
        avgSpeedKmh: null,
        tripStatus: 'en_proceso',
      }),
    ).toBeNull();
    expect(
      computeEtaMinutes({
        currentLat: SANTIAGO_LAT,
        currentLng: SANTIAGO_LNG,
        destRegionCode: 'IV',
        avgSpeedKmh: 0,
        tripStatus: 'en_proceso',
      }),
    ).toBeNull();
  });

  it('region code no mapeado → null', async () => {
    const { computeEtaMinutes } = await import('../../src/services/get-public-tracking.js');
    expect(
      computeEtaMinutes({
        currentLat: SANTIAGO_LAT,
        currentLng: SANTIAGO_LNG,
        destRegionCode: 'XX',
        avgSpeedKmh: 80,
        tripStatus: 'en_proceso',
      }),
    ).toBeNull();
  });

  it('region code null → null', async () => {
    const { computeEtaMinutes } = await import('../../src/services/get-public-tracking.js');
    expect(
      computeEtaMinutes({
        currentLat: SANTIAGO_LAT,
        currentLng: SANTIAGO_LNG,
        destRegionCode: null,
        avgSpeedKmh: 80,
        tripStatus: 'en_proceso',
      }),
    ).toBeNull();
  });

  it('Santiago → La Serena (IV) a 80km/h: ETA ~ 5h en minutos', async () => {
    const { computeEtaMinutes } = await import('../../src/services/get-public-tracking.js');
    // Santiago a La Serena: ~470 km haversine. Con factor 1.3 ≈ 611km.
    // A 80 km/h: 611/80 = 7.6h = ~458 min. (vs Routes API real ~6h)
    const eta = computeEtaMinutes({
      currentLat: SANTIAGO_LAT,
      currentLng: SANTIAGO_LNG,
      destRegionCode: 'IV',
      avgSpeedKmh: 80,
      tripStatus: 'en_proceso',
    });
    expect(eta).toBeGreaterThan(300);
    expect(eta).toBeLessThan(550);
  });

  it('cerca del destino (Santiago → Santiago): ETA muy bajo, mínimo 1 min', async () => {
    const { computeEtaMinutes } = await import('../../src/services/get-public-tracking.js');
    // Misma posición que el centroide → 0 distance. Round y floor garantiza
    // mínimo 1 min para evitar "0 min" confuso.
    const eta = computeEtaMinutes({
      currentLat: -33.4489,
      currentLng: -70.6693,
      destRegionCode: 'XIII',
      avgSpeedKmh: 60,
      tripStatus: 'en_proceso',
    });
    expect(eta).toBe(1);
  });

  it('todos los 16 codes de región chilenos están mapeados', async () => {
    const { computeEtaMinutes, REGION_CENTROIDS_LAT_LNG } = await import(
      '../../src/services/get-public-tracking.js'
    );
    const codes = [
      'XV',
      'I',
      'II',
      'III',
      'IV',
      'V',
      'XIII',
      'VI',
      'VII',
      'XVI',
      'VIII',
      'IX',
      'XIV',
      'X',
      'XI',
      'XII',
    ];
    for (const c of codes) {
      expect(REGION_CENTROIDS_LAT_LNG[c]).toBeDefined();
      // Confirmar que computeEtaMinutes no devuelve null por código faltante.
      const eta = computeEtaMinutes({
        currentLat: SANTIAGO_LAT,
        currentLng: SANTIAGO_LNG,
        destRegionCode: c,
        avgSpeedKmh: 80,
        tripStatus: 'en_proceso',
      });
      expect(eta, `code ${c}`).not.toBeNull();
    }
  });
});
