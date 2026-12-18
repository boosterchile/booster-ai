import type { Logger } from '@booster-ai/logger';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { armarAnalisisCombustible } from '../services/analisis-combustible.js';

/** El análisis guardado con lo que manda el equipo (`.specs/fuente-combustible-por-datos`). */
function analisis(opts: { contador: boolean; nivel: boolean; contadorDejo?: boolean }) {
  const ahora = new Date('2026-11-12T02:00:00.000Z');
  const reciente = '2026-11-12T01:20:00.000Z';
  return armarAnalisisCombustible({
    puntos: [],
    capacidadDeclaradaL: 400,
    fuenteCombustibleCan: '83',
    deteccion: {
      fuente:
        opts.contador && opts.nivel
          ? 'contador_y_nivel'
          : opts.contador
            ? 'contador'
            : opts.nivel
              ? 'nivel'
              : 'ninguna',
      lecturas_recientes: 500,
      en_movimiento: true,
      dejo_de_enviar_en: opts.contadorDejo ? '2026-11-01T10:00:00.000Z' : null,
      contador: {
        detectado: opts.contador,
        porcentaje_recientes: opts.contador || opts.contadorDejo ? 60 : 0,
        ultima_lectura_en: opts.contador
          ? reciente
          : opts.contadorDejo
            ? '2026-11-01T10:00:00.000Z'
            : null,
        avance_l: opts.contador || opts.contadorDejo ? 1200 : null,
      },
      nivel: {
        detectado: opts.nivel,
        porcentaje_recientes: opts.nivel ? 99 : 0,
        ultima_lectura_en: opts.nivel ? reciente : null,
        valores_distintos: opts.nivel ? 90 : 0,
      },
    },
    cargas: [],
    desde: new Date('2026-10-13T02:00:00.000Z'),
    hasta: ahora,
    ahora,
  });
}

/**
 * `.specs/flota-plataforma`: la flota de todas las empresas, solo para quien
 * tiene acceso al panel de plataforma.
 */
const ADMIN_EMAIL = 'dev@boosterchile.com';
const VEHICULO = '22222222-2222-4222-8222-222222222222';

const noop = (): void => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: noop,
  child: () => logger,
} as never as Logger;

const posiciones = vi.fn(async () => new Map<string, unknown>());
vi.mock('../services/ultimas-posiciones-vehiculos.js', () => ({
  ultimasPosicionesDeVehiculos: posiciones,
}));
const counterAdd = vi.fn();
vi.mock('../observability/business-metrics.js', () => ({
  getBusinessCounter: () => ({ add: counterAdd }),
}));

/** Cada `select` resuelve con la siguiente fila de la cola, termine donde termine la cadena. */
function makeDb(selects: unknown[][] = []) {
  const cola = [...selects];
  const select = vi.fn(() => {
    const filas = () => Promise.resolve(cola.shift() ?? []);
    const chain: Record<string, unknown> = {};
    for (const paso of ['from', 'innerJoin', 'leftJoin', 'where', 'orderBy']) {
      chain[paso] = vi.fn(() => chain);
    }
    chain.limit = vi.fn(filas);
    return chain;
  });
  return { db: { select } as never, select };
}

async function app(
  db: unknown,
  usuario: ({ email: string } & Record<string, unknown>) | null = { email: ADMIN_EMAIL },
) {
  vi.resetModules();
  vi.doMock('../config.js', () => ({ config: { BOOSTER_PLATFORM_ADMIN_EMAILS: [ADMIN_EMAIL] } }));
  const mod = await import('./admin-flota-plataforma.js');
  const a = new Hono();
  a.use('*', async (c, next) => {
    if (usuario) {
      (c as unknown as { set: (k: string, v: unknown) => void }).set('userContext', {
        user: { id: 'admin-id', ...usuario },
      });
    }
    await next();
  });
  a.route('/', mod.createAdminFlotaPlataformaRoutes({ db: db as never, logger }));
  return a;
}

const FILA = {
  id: VEHICULO,
  plate: 'KZXB64',
  empresaId: 'emp-1',
  empresaNombre: 'Transportes Andes Ltda.',
  vehicleType: 'camion_pesado',
  capacityKg: 28000,
  vehicleStatus: 'activo',
  teltonika_imei: '861234567890123',
  teltonika_imei_espejo: null,
  analisis: analisis({ contador: true, nivel: true }),
};

beforeEach(() => {
  vi.clearAllMocks();
  posiciones.mockResolvedValue(new Map());
});

describe('acceso: solo el panel de plataforma', () => {
  it.each(['/', `/${VEHICULO}`])('%s sin sesión responde 401 y no lee nada', async (ruta) => {
    const { db, select } = makeDb();
    const res = await (await app(db, null)).request(ruta);
    expect(res.status).toBe(401);
    expect(select).not.toHaveBeenCalled();
  });

  it.each(['/', `/${VEHICULO}`])(
    '%s con una cuenta sin acceso al panel responde 403 y no lee nada',
    async (ruta) => {
      const { db, select } = makeDb();
      const res = await (await app(db, { email: 'dueno@transportes.cl' })).request(ruta);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'forbidden_platform_admin' });
      expect(select).not.toHaveBeenCalled();
      expect(posiciones).not.toHaveBeenCalled();
    },
  );
});

describe('GET / — la flota de todas las empresas', () => {
  it('trae cada vehículo con su empresa y su posición, de la fuente que corresponde', async () => {
    const otro = {
      ...FILA,
      id: 'v-2',
      plate: 'ABCD12',
      empresaId: 'emp-2',
      empresaNombre: 'Otra SpA',
    };
    const espejo = { ...FILA, id: 'v-3', teltonika_imei: null, teltonika_imei_espejo: '86999' };
    const movil = { ...FILA, id: 'v-4', teltonika_imei: null, analisis: null };
    const punto = {
      timestamp_device: new Date('2026-11-12T01:20:00Z'),
      latitude: '-33.4500000',
      longitude: '-70.6600000',
      speed_kmh: 62,
      angle_deg: 90,
    };
    posiciones.mockResolvedValue(
      new Map([
        [VEHICULO, punto],
        ['v-3', punto],
        ['v-4', punto],
      ]),
    );
    const { db } = makeDb([[FILA, otro, espejo, movil]]);

    const res = await (await app(db)).request('/');

    expect(res.status).toBe(200);
    const json = (await res.json()) as { vehiculos: Record<string, unknown>[]; truncada?: boolean };
    expect(json.truncada).toBeUndefined();
    expect(json.vehiculos[0]).toEqual({
      id: VEHICULO,
      patente: 'KZXB64',
      empresa: { id: 'emp-1', nombre: 'Transportes Andes Ltda.' },
      tipo: 'camion_pesado',
      capacidad_kg: 28000,
      estado: 'activo',
      teltonika_imei: '861234567890123',
      fuente_detectada: 'contador_y_nivel',
      posicion: {
        latitud: -33.45,
        longitud: -70.66,
        velocidad_kmh: 62,
        registrada_en: '2026-11-12T01:20:00.000Z',
        fuente: 'teltonika',
      },
    });
    expect(json.vehiculos[1]).toMatchObject({
      empresa: { id: 'emp-2', nombre: 'Otra SpA' },
      posicion: null,
    });
    expect(json.vehiculos[2]).toMatchObject({
      teltonika_imei: '86999',
      posicion: { fuente: 'espejo' },
    });
    expect(json.vehiculos[3]).toMatchObject({
      teltonika_imei: null,
      posicion: { fuente: 'movil' },
    });
  });

  it('una posición sin coordenadas no es una posición', async () => {
    posiciones.mockResolvedValue(
      new Map([[VEHICULO, { timestamp_device: new Date(), latitude: null, longitude: null }]]),
    );
    const { db } = makeDb([[FILA]]);
    const json = (await (await (await app(db)).request('/')).json()) as {
      vehiculos: { posicion: unknown }[];
    };
    expect(json.vehiculos[0]?.posicion).toBeNull();
  });

  it('avisa si la lista llegó al tope', async () => {
    const muchas = Array.from({ length: 2001 }, (_, i) => ({ ...FILA, id: `v-${i}` }));
    const { db } = makeDb([muchas]);
    const json = (await (await (await app(db)).request('/')).json()) as {
      vehiculos: unknown[];
      truncada: boolean;
    };
    expect(json.vehiculos).toHaveLength(2000);
    expect(json.truncada).toBe(true);
  });

  it('deja registro de quién consultó', async () => {
    const { db } = makeDb([[FILA]]);
    await (await app(db)).request('/');
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ adminEmail: ADMIN_EMAIL, vehiculos: 1 }),
      expect.any(String),
    );
    expect(counterAdd).toHaveBeenCalledWith(1, { vista: 'lista' });
  });
});

describe('GET /:id — la ficha de un vehículo', () => {
  const DETALLE = {
    ...FILA,
    empresaRut: '77.111.222-3',
    brand: 'Scania',
    model: 'R450',
    year: 2021,
    fuelType: 'diesel',
    curbWeightKg: 9000,
    consumptionLPer100kmBaseline: '32.00',
    capacidadEstanqueL: 400,
  };
  const can = (extra: object = {}) => [
    {
      puntos: 24216,
      con83: 24039,
      con84: 24038,
      con89: 24040,
      ultima: new Date('2026-11-12T01:20:00Z'),
      ...extra,
    },
  ];
  const viaje = (codigo: string, estado: string, extra: object = {}) => ({
    trackingCode: codigo,
    status: estado,
    deliveredAt: estado === 'entregado' ? new Date('2026-10-20T18:00:00Z') : null,
    certificationLevel: null,
    routeDataSource: null,
    coveragePct: null,
    certificateIssuedAt: null,
    ...extra,
  });
  const ficha = async (selects: unknown[][]) => {
    const { db } = makeDb(selects);
    const res = await (await app(db)).request(`/${VEHICULO}`);
    return { res, json: (await res.json()) as Record<string, unknown> };
  };

  it('un id que no existe o no es uuid responde 404', async () => {
    expect((await ficha([[]])).res.status).toBe(404);
    const { db, select } = makeDb();
    const res = await (await app(db)).request('/no-es-uuid');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'vehiculo_not_found', code: 'vehiculo_not_found' });
    expect(select).not.toHaveBeenCalled();
  });

  it('trae los datos del vehículo, su empresa y lo que el equipo envía por CAN', async () => {
    const { res, json } = await ficha([[DETALLE], can(), []]);
    expect(res.status).toBe(200);
    expect(json.vehiculo).toEqual({
      id: VEHICULO,
      patente: 'KZXB64',
      empresa: { id: 'emp-1', nombre: 'Transportes Andes Ltda.', rut: '77.111.222-3' },
      tipo: 'camion_pesado',
      marca: 'Scania',
      modelo: 'R450',
      anio: 2021,
      combustible: 'diesel',
      capacidad_kg: 28000,
      peso_vacio_kg: 9000,
      consumo_l_por_100km_base: 32,
      capacidad_estanque_l: 400,
      estado: 'activo',
      teltonika_imei: '861234567890123',
      teltonika_imei_espejo: null,
    });
    expect(json.can).toEqual({
      fuente_detectada: 'contador_y_nivel',
      ventana_dias: 3,
      puntos: 24216,
      con_combustible_83: 24039,
      con_nivel_84: 24038,
      con_nivel_89: 24040,
      ultima_lectura_en: '2026-11-12T01:20:00.000Z',
      aviso: null,
      dejo_de_enviar_en: null,
    });
  });

  it('sin análisis guardado no hay fuente detectada ni aviso, aunque el equipo mande el 83', async () => {
    const { json } = await ficha([[{ ...DETALLE, analisis: null }], can({ con83: 9808 }), []]);
    expect(json.can).toMatchObject({
      fuente_detectada: null,
      con_combustible_83: 9808,
      aviso: null,
    });
  });

  it('avisa cuando el equipo dejó de enviar el combustible que mandaba, con la fecha', async () => {
    const { json } = await ficha([
      [{ ...DETALLE, analisis: analisis({ contador: false, nivel: false, contadorDejo: true }) }],
      can({ con83: 0 }),
      [],
    ]);
    expect(json.can).toMatchObject({
      fuente_detectada: 'ninguna',
      aviso: 'dejo_de_enviar_combustible',
      dejo_de_enviar_en: '2026-11-01T10:00:00.000Z',
    });
  });

  it('no avisa a un camión que nunca mandó el contador', async () => {
    const { json } = await ficha([
      [{ ...DETALLE, analisis: analisis({ contador: false, nivel: true }) }],
      can({ con83: 0 }),
      [],
    ]);
    expect(json.can).toMatchObject({ fuente_detectada: 'nivel', aviso: null });
  });

  it('sin datos del equipo en la ventana: puntos en cero y sin última lectura', async () => {
    const { json } = await ficha([[{ ...DETALLE, analisis: null }], [], []]);
    expect(json.can).toMatchObject({ puntos: 0, ultima_lectura_en: null, aviso: null });
  });

  it('un vehículo sin equipo Teltonika propio no tiene lectura de CAN', async () => {
    const { json } = await ficha([[{ ...DETALLE, teltonika_imei: null }], []]);
    expect(json.can).toBeNull();
  });

  it('cuenta los viajes y sus certificados por nivel', async () => {
    const emitido = { certificateIssuedAt: new Date('2026-10-20T18:05:00Z') };
    const { json } = await ficha([
      [DETALLE],
      can(),
      [
        viaje('BOO-1', 'asignado'),
        viaje('BOO-2', 'recogido'),
        viaje('BOO-3', 'entregado', { ...emitido, certificationLevel: 'primario_verificable' }),
        viaje('BOO-4', 'entregado', { ...emitido, certificationLevel: 'secundario_modeled' }),
        viaje('BOO-5', 'entregado', { ...emitido, certificationLevel: 'secundario_modeled' }),
        viaje('BOO-6', 'entregado', { ...emitido, certificationLevel: 'secundario_default' }),
        viaje('BOO-7', 'entregado', { certificationLevel: 'secundario_modeled' }),
        viaje('BOO-8', 'cancelado'),
      ],
    ]);
    expect(json.viajes).toMatchObject({
      entregados: 5,
      en_curso: 2,
      certificados: {
        primario_verificable: 1,
        secundario_modeled: 2,
        secundario_default: 1,
        sin_certificado: 1,
      },
    });
    const ultimos = (json.viajes as { ultimos: Record<string, unknown>[] }).ultimos;
    expect(ultimos).toHaveLength(8);
    expect(ultimos[2]).toEqual({
      codigo_seguimiento: 'BOO-3',
      estado: 'entregado',
      entregado_en: '2026-10-20T18:00:00.000Z',
      nivel_certificacion: 'primario_verificable',
      certificado_emitido: true,
      presentacion_certificado: 'primario',
    });
  });

  it('cuenta los certificados por presentación: quién midió la distancia (ADR-091)', async () => {
    const emitido = { certificateIssuedAt: new Date('2026-10-20T18:05:00Z') };
    const modelado = { ...emitido, certificationLevel: 'secundario_modeled' };
    const { json } = await ficha([
      [DETALLE],
      can(),
      [
        viaje('BOO-1', 'entregado', { ...emitido, certificationLevel: 'primario_verificable' }),
        viaje('BOO-2', 'entregado', {
          ...modelado,
          routeDataSource: 'teltonika_gps',
          coveragePct: '96.40',
        }),
        viaje('BOO-3', 'entregado', {
          ...modelado,
          routeDataSource: 'teltonika_gps',
          coveragePct: '80.00',
        }),
        viaje('BOO-4', 'entregado', {
          ...modelado,
          routeDataSource: 'teltonika_gps',
          coveragePct: '79.99',
        }),
        viaje('BOO-5', 'entregado', {
          ...modelado,
          routeDataSource: 'maps_directions',
          coveragePct: '0.00',
        }),
        viaje('BOO-6', 'entregado', {
          ...modelado,
          routeDataSource: 'movil_gps',
          coveragePct: '99.00',
        }),
        viaje('BOO-7', 'entregado', { ...modelado }),
        viaje('BOO-8', 'entregado', {
          certificationLevel: 'secundario_modeled',
          routeDataSource: 'teltonika_gps',
          coveragePct: '99.00',
        }),
      ],
    ]);
    const viajes = json.viajes as {
      certificados: Record<string, unknown>;
      ultimos: { codigo_seguimiento: string; presentacion_certificado: string | null }[];
    };
    expect(viajes.certificados.por_presentacion).toEqual({
      primario: 1,
      medido_teltonika: 2,
      estimado: 4,
    });
    expect(viajes.certificados.sin_certificado).toBe(1);
    expect(viajes.ultimos.map((u) => u.presentacion_certificado)).toEqual([
      'primario',
      'medido_teltonika',
      'medido_teltonika',
      'estimado',
      'estimado',
      'estimado',
      'estimado',
      null,
    ]);
  });

  it('muestra solo los 10 viajes más recientes, y los cuenta todos', async () => {
    const quince = Array.from({ length: 15 }, (_, i) => viaje(`BOO-${i}`, 'entregado'));
    const { json } = await ficha([[DETALLE], can(), quince]);
    const viajes = json.viajes as { entregados: number; ultimos: unknown[] };
    expect(viajes.entregados).toBe(15);
    expect(viajes.ultimos).toHaveLength(10);
  });

  it('deja registro de quién consultó la ficha', async () => {
    await ficha([[DETALLE], can(), []]);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ adminEmail: ADMIN_EMAIL, vehiculoId: VEHICULO }),
      expect.any(String),
    );
    expect(counterAdd).toHaveBeenCalledWith(1, { vista: 'ficha' });
  });
});

/**
 * `.specs/informe-recorrido-descargable`, entrega 3: el informe de recorrido
 * de un camión de cualquier empresa, solo para el personal con el permiso, y
 * con una fila guardada por cada descarga.
 */
describe('GET /:id/informe-recorrido — descarga desde el panel', () => {
  const DIA = 'desde=2026-09-09T03:00:00.000Z&hasta=2026-09-10T03:00:00.000Z';
  const RUTA = `/${VEHICULO}/informe-recorrido?${DIA}`;
  const CAMION = {
    id: VEHICULO,
    patente: 'KZXB64',
    empresaId: 'emp-1',
    empresaNombre: 'Transportes Andes Ltda.',
  };
  const OPERACIONES = {
    email: 'ops@boosterchile.invalid',
    isPlatformAdmin: true,
    status: 'activo',
    rolPersonalBooster: 'operaciones',
  };
  const PUNTOS = [
    { timestamp: '2026-09-09T12:00:00.000Z', lat: -33.4, lng: -70.6, speedKmh: 40 },
    { timestamp: '2026-09-09T12:01:00.000Z', lat: -33.41, lng: -70.6, speedKmh: 40 },
  ];

  /** La ruta con la lectura de puntos y el PDF vigilados; el `insert` anota el orden. */
  async function armar(opts: {
    selects?: unknown[][];
    usuario?: Record<string, unknown> | null;
    insertFalla?: boolean;
  }) {
    vi.resetModules();
    const orden: string[] = [];
    const cargarTrazaPoints = vi.fn(async () => PUNTOS);
    const informeRecorridoPdf = vi.fn(async (_entrada: Record<string, unknown>) => {
      orden.push('pdf');
      return new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    });
    vi.doMock('../config.js', () => ({ config: { BOOSTER_PLATFORM_ADMIN_EMAILS: [ADMIN_EMAIL] } }));
    vi.doMock('../services/obtener-traza-vehiculo.js', async (original) => ({
      ...(await original<typeof import('../services/obtener-traza-vehiculo.js')>()),
      cargarTrazaPoints,
    }));
    vi.doMock('@booster-ai/fuel-report', async (original) => ({
      ...(await original<typeof import('@booster-ai/fuel-report')>()),
      informeRecorridoPdf,
    }));
    const { db, select } = makeDb(opts.selects ?? []);
    const values = vi.fn(async (_fila: Record<string, unknown>) => {
      orden.push('fila');
      if (opts.insertFalla) {
        throw new Error('no se pudo guardar');
      }
    });
    const insert = vi.fn(() => ({ values }));
    (db as unknown as Record<string, unknown>).insert = insert;
    const mod = await import('./admin-flota-plataforma.js');
    const a = new Hono();
    const usuario = opts.usuario === undefined ? { email: ADMIN_EMAIL } : opts.usuario;
    a.use('*', async (c, next) => {
      if (usuario) {
        (c as unknown as { set: (k: string, v: unknown) => void }).set('userContext', {
          user: { id: 'admin-id', ...usuario },
        });
      }
      await next();
    });
    a.route('/', mod.createAdminFlotaPlataformaRoutes({ db: db as never, logger }));
    return { a, select, insert, values, cargarTrazaPoints, informeRecorridoPdf, orden };
  }

  it('con el permiso: guarda la descarga y después entrega el PDF con la empresa dueña', async () => {
    const t = await armar({ selects: [[CAMION]] });
    const res = await t.a.request(RUTA);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="informe-recorrido-KZXB64-2026-09-09\.pdf"/,
    );
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(t.informeRecorridoPdf.mock.calls[0]?.[0]).toMatchObject({
      patente: 'KZXB64',
      empresa: 'Transportes Andes Ltda.',
      puntos: PUNTOS,
    });
    expect(t.values).toHaveBeenCalledTimes(1);
    expect(t.values.mock.calls[0]?.[0]).toEqual({
      usuarioId: 'admin-id',
      vehiculoId: VEHICULO,
      empresaId: 'emp-1',
      desde: new Date('2026-09-09T03:00:00.000Z'),
      hasta: new Date('2026-09-10T03:00:00.000Z'),
      puntos: 2,
    });
    expect(t.orden).toEqual(['pdf', 'fila']);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ adminEmail: ADMIN_EMAIL, vehiculoId: VEHICULO }),
      'panel de plataforma: informe de recorrido generado',
    );
    expect(counterAdd).toHaveBeenCalledWith(1, { resultado: 'descargado', origen: 'plataforma' });
  });

  it('si la descarga no se puede guardar, no hay PDF', async () => {
    const t = await armar({ selects: [[CAMION]], insertFalla: true });
    const res = await t.a.request(RUTA);
    expect(res.status).toBe(500);
    expect(res.headers.get('content-type')).not.toBe('application/pdf');
  });

  it('personal sin el permiso → 403 permiso_requerido, sin leer ni guardar', async () => {
    const t = await armar({ selects: [[CAMION]], usuario: OPERACIONES });
    const res = await t.a.request(RUTA);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'permiso_requerido',
      code: 'permiso_requerido',
      permiso: 'descargar_informe_recorrido',
    });
    expect(t.select).not.toHaveBeenCalled();
    expect(t.insert).not.toHaveBeenCalled();
    expect(t.cargarTrazaPoints).not.toHaveBeenCalled();
  });

  it('quien no es del personal recibe lo mismo que en la ficha, sin leer nada', async () => {
    const t = await armar({ usuario: { email: 'dueno@transportes.cl' } });
    const informe = await t.a.request(RUTA);
    const ficha = await t.a.request(`/${VEHICULO}`);
    expect(informe.status).toBe(403);
    expect(await informe.json()).toEqual(await ficha.json());
    expect(t.select).not.toHaveBeenCalled();
    const sinSesion = await armar({ usuario: null });
    expect((await sinSesion.a.request(RUTA)).status).toBe(401);
    // Con las fechas mal escritas el acceso se decide igual, antes de validarlas.
    const malEscrita = `/${VEHICULO}/informe-recorrido?desde=ayer`;
    expect((await sinSesion.a.request(malEscrita)).status).toBe(401);
    const ajeno = await armar({ usuario: { email: 'dueno@transportes.cl' } });
    expect((await ajeno.a.request(malEscrita)).status).toBe(403);
    const ops = await armar({ usuario: OPERACIONES });
    expect((await ops.a.request(malEscrita)).status).toBe(403);
    const conPermiso = await armar({});
    expect((await conPermiso.a.request(malEscrita)).status).toBe(400);
  });

  it.each([
    [
      'desde=2026-09-01T03:00:00.000Z&hasta=2026-09-08T04:00:01.000Z',
      { error: 'rango_muy_amplio', code: 'rango_muy_amplio', max_dias: 7 },
    ],
    [
      'desde=2026-09-09T03:00:00.000Z&hasta=2026-09-09T03:00:00.000Z',
      { error: 'rango_invalido', code: 'rango_invalido' },
    ],
  ])(
    'rango %s → 400 con el código de la ruta de la empresa, sin leer nada',
    async (rango, cuerpo) => {
      const t = await armar({ selects: [[CAMION]] });
      const res = await t.a.request(`/${VEHICULO}/informe-recorrido?${rango}`);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(cuerpo);
      expect(t.select).not.toHaveBeenCalled();
      expect(t.insert).not.toHaveBeenCalled();
    },
  );

  it('un camión que no existe → 404 vehiculo_not_found, sin guardar', async () => {
    const t = await armar({ selects: [[]] });
    const res = await t.a.request(RUTA);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'vehiculo_not_found', code: 'vehiculo_not_found' });
    expect(t.insert).not.toHaveBeenCalled();
    const otro = await armar({});
    expect((await otro.a.request(`/no-es-uuid/informe-recorrido?${DIA}`)).status).toBe(404);
    expect(otro.select).not.toHaveBeenCalled();
  });
});

describe('GET /:id/descargas-recorrido — las últimas descargas del camión', () => {
  const FILA_DESCARGA = {
    id: 'd-1',
    usuarioNombre: 'Ana Pérez',
    usuarioEmail: 'ana@boosterchile.invalid',
    desde: new Date('2026-09-09T03:00:00.000Z'),
    hasta: new Date('2026-09-10T03:00:00.000Z'),
    puntos: 2819,
    creadoEn: new Date('2026-12-18T15:00:00.000Z'),
  };

  it('todo el personal las ve, con quién y cuándo', async () => {
    const { db } = makeDb([[FILA_DESCARGA]]);
    const operaciones = {
      email: 'ops@boosterchile.invalid',
      isPlatformAdmin: true,
      status: 'activo',
      rolPersonalBooster: 'operaciones',
    };
    const res = await (await app(db, operaciones)).request(`/${VEHICULO}/descargas-recorrido`);
    expect(res.status).toBe(200);
    expect(logger.info).toHaveBeenCalledWith(
      { adminEmail: 'ops@boosterchile.invalid', vehiculoId: VEHICULO, filas: 1 },
      'panel de plataforma: descargas del informe de recorrido consultadas',
    );
    expect(counterAdd).toHaveBeenCalledWith(1, { vista: 'descargas_recorrido' });
    expect(await res.json()).toEqual({
      descargas: [
        {
          id: 'd-1',
          usuario_nombre: 'Ana Pérez',
          usuario_email: 'ana@boosterchile.invalid',
          desde: '2026-09-09T03:00:00.000Z',
          hasta: '2026-09-10T03:00:00.000Z',
          puntos: 2819,
          creado_en: '2026-12-18T15:00:00.000Z',
        },
      ],
    });
  });

  it('quien no es del personal → 403, y un id que no es uuid → 404, sin leer', async () => {
    const { db, select } = makeDb();
    const res = await (await app(db, { email: 'dueno@transportes.cl' })).request(
      `/${VEHICULO}/descargas-recorrido`,
    );
    expect(res.status).toBe(403);
    expect((await (await app(db)).request('/no-es-uuid/descargas-recorrido')).status).toBe(404);
    expect(select).not.toHaveBeenCalled();
  });
});
