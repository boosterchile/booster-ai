import { Hono } from 'hono';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Rutas del desistimiento (`.specs/asignacion-el-generador-elige`, frente 4;
 * ADR-095 §4 y §5): quién puede desistir, qué responde cada caso y que la
 * carga sale a buscar reemplazo.
 */
beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.GOOGLE_CLOUD_PROJECT = 'test';
});

const desistirMock = vi.fn();
const noPresentacionMock = vi.fn();
const listarMock = vi.fn();
const puedeSubirMock = vi.fn();
const registrarMock = vi.fn();
vi.mock('../../src/services/desistimiento-transportista.js', () => ({
  HORAS_PARA_EVIDENCIA: 24,
  desistimientoCuenta: {},
  desistirDeViaje: (...a: unknown[]) => desistirMock(...a),
  declararNoPresentacion: (...a: unknown[]) => noPresentacionMock(...a),
  listarDesistimientosDeEmpresa: (...a: unknown[]) => listarMock(...a),
  puedeSubirEvidencia: (...a: unknown[]) => puedeSubirMock(...a),
  registrarEvidencia: (...a: unknown[]) => registrarMock(...a),
  empresasQueDesistieron: vi.fn(async () => []),
  puntosDeDesistimiento: vi.fn(async () => new Map()),
}));
const reemplazoMock = vi.fn(async () => ({ ofertas: 3 }));
vi.mock('../../src/services/buscar-reemplazo.js', () => ({
  buscarReemplazo: (...a: unknown[]) => reemplazoMock(...(a as [])),
}));
const counterAdd = vi.fn();
vi.mock('../../src/observability/business-metrics.js', async (original) => ({
  ...(await original<typeof import('../../src/observability/business-metrics.js')>()),
  getBusinessCounter: () => ({ add: counterAdd }),
}));

const { createAssignmentsRoutes } = await import('../../src/routes/assignments.js');
const { createTripRequestsV2Routes } = await import('../../src/routes/trip-requests-v2.js');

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

function contexto(role: string, transportista: boolean) {
  return {
    user: { id: 'user-1' },
    memberships: [],
    activeMembership: {
      membership: { id: 'm1', role, status: 'activa' },
      empresa: {
        id: transportista ? 'emp-t' : 'emp-g',
        isGeneradorCarga: !transportista,
        isTransportista: transportista,
        status: 'activa',
      },
    },
  } as never;
}

function appTransportista(role = 'despachador') {
  const a = new Hono();
  a.use('*', async (c, next) => {
    c.set('userContext', contexto(role, true));
    await next();
  });
  a.route(
    '/assignments',
    createAssignmentsRoutes({ db: {} as never, logger, routesProjectId: 'proj' }),
  );
  return a;
}

function appGenerador(role = 'dueno') {
  const a = new Hono();
  a.use('*', async (c, next) => {
    c.set('userContext', contexto(role, false));
    await next();
  });
  a.route('/trip-requests-v2', createTripRequestsV2Routes({ db: {} as never, logger }));
  return a;
}

const ASG = '0b5f4c1e-2a3d-4e6f-8a9b-1c2d3e4f5a6b';
const TRIP = '6f1c2a7e-4b2d-4c55-9a7b-1d2e3f4a5b6c';
const desistir = (a: Hono, body: unknown = {}) =>
  a.request(`/assignments/${ASG}/desistir`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const REGISTRADO = {
  id: 'des-1',
  asignacionId: ASG,
  tripId: TRIP,
  trackingCode: 'BOO-DES001',
  empresaId: 'emp-t',
  generadorEmpresaId: 'emp-g',
  tardio: true,
  motivoTardio: 'menos_de_2_horas',
  noPresentacion: false,
  causa: null,
  suspension: { hasta: new Date('2026-12-08T12:00:00.000Z'), revision: false, puntos: 2 },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /assignments/:id/desistir', () => {
  it('un conductor no puede desistir (403) y el servicio no se llama', async () => {
    const res = await desistir(appTransportista('conductor'));
    expect(res.status).toBe(403);
    expect(desistirMock).not.toHaveBeenCalled();
  });

  it('una causa fuera de la lista del ADR es un 400', async () => {
    const res = await desistir(appTransportista(), { causa: 'no_tengo_ganas' });
    expect(res.status).toBe(400);
    expect(desistirMock).not.toHaveBeenCalled();
  });

  it('el despachador desiste: responde lo que implica y la carga sale a buscar reemplazo', async () => {
    desistirMock.mockResolvedValue({ ok: true, desistimiento: REGISTRADO });
    const res = await desistir(appTransportista());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      desistimiento: {
        id: 'des-1',
        tracking_code: 'BOO-DES001',
        tardio: true,
        motivo_tardio: 'menos_de_2_horas',
        causa: null,
        cuenta: true,
      },
      suspension: { hasta: '2026-12-08T12:00:00.000Z', en_revision: false, puntos: 2 },
      reemplazo_ofertado_a: 3,
    });
    expect(desistirMock).toHaveBeenCalledWith(expect.anything(), {
      assignmentId: ASG,
      empresaId: 'emp-t',
      userId: 'user-1',
      causa: undefined,
      causaDetalle: undefined,
    });
    expect(reemplazoMock).toHaveBeenCalledWith(expect.objectContaining({ tripId: TRIP }));
    expect(counterAdd).toHaveBeenCalledWith(1, {
      tipo: 'desistimiento',
      tardio: 'true',
      con_causa: 'false',
    });
  });

  it('con causa declarada, el tardío no cuenta hasta que Booster resuelva', async () => {
    desistirMock.mockResolvedValue({
      ok: true,
      desistimiento: {
        ...REGISTRADO,
        causa: 'corte_de_ruta',
        suspension: { hasta: null, revision: false, puntos: 0 },
      },
    });
    const res = await desistir(appTransportista('dueno'), {
      causa: 'corte_de_ruta',
      causa_detalle: 'Ruta 5 cortada en Los Vilos',
    });
    const cuerpo = (await res.json()) as { desistimiento: { cuenta: boolean; causa: string } };
    expect(cuerpo.desistimiento).toMatchObject({ causa: 'corte_de_ruta', cuenta: false });
    expect(desistirMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        causa: 'corte_de_ruta',
        causaDetalle: 'Ruta 5 cortada en Los Vilos',
      }),
    );
  });

  it('un viaje ajeno es 404 y uno ya retirado es 409, sin buscar reemplazo', async () => {
    desistirMock.mockResolvedValueOnce({ ok: false, code: 'assignment_not_found' });
    expect((await desistir(appTransportista())).status).toBe(404);
    desistirMock.mockResolvedValueOnce({ ok: false, code: 'not_desistible', estado: 'en_proceso' });
    const res = await desistir(appTransportista());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'not_desistible', estado: 'en_proceso' });
    expect(reemplazoMock).not.toHaveBeenCalled();
  });
});

describe('GET /assignments/desistimientos', () => {
  it('un conductor no los ve (403)', async () => {
    const res = await appTransportista('conductor').request('/assignments/desistimientos');
    expect(res.status).toBe(403);
    expect(listarMock).not.toHaveBeenCalled();
  });

  it('lista los de la empresa con su suspensión y si todavía admite respaldo', async () => {
    const hace = (horas: number) => new Date(Date.now() - horas * 3_600_000);
    const fila = (id: string, horas: number, resolucion: string | null) => ({
      id,
      tripId: TRIP,
      trackingCode: `BOO-${id}`,
      origen: 'Coquimbo',
      destino: 'La Serena',
      empresaId: 'emp-t',
      empresaNombre: 'Transportes Uno',
      desistidoEn: hace(horas),
      tardio: true,
      noPresentacion: false,
      causa: resolucion ? 'corte_de_ruta' : null,
      causaDetalle: null,
      tieneEvidencia: false,
      resolucion,
      resueltoEn: null,
    });
    listarMock.mockResolvedValue({
      suspension: { hasta: null, revision: false, puntos: 1 },
      desistimientos: [fila('A', 2, 'pendiente'), fila('B', 30, 'pendiente'), fila('C', 2, null)],
    });
    const res = await appTransportista().request('/assignments/desistimientos');
    expect(res.status).toBe(200);
    const cuerpo = (await res.json()) as {
      suspension: unknown;
      desistimientos: Array<{ id: string; puede_subir_respaldo: boolean }>;
    };
    expect(cuerpo.suspension).toEqual({ hasta: null, en_revision: false, puntos: 1 });
    expect(cuerpo.desistimientos.map((d) => [d.id, d.puede_subir_respaldo])).toEqual([
      ['A', true],
      ['B', false],
      ['C', false],
    ]);
    expect(listarMock).toHaveBeenCalledWith(expect.anything(), { empresaId: 'emp-t' });
  });
});

describe('POST /assignments/desistimientos/:id/evidencia', () => {
  const subir = (a: Hono) =>
    a.request('/assignments/desistimientos/des-1/evidencia', { method: 'POST' });

  it('fuera de plazo o sin causa es 409, y uno ajeno 404, sin guardar nada', async () => {
    puedeSubirMock.mockResolvedValueOnce({ ok: false, code: 'fuera_de_plazo' });
    expect((await subir(appTransportista())).status).toBe(409);
    puedeSubirMock.mockResolvedValueOnce({ ok: false, code: 'desistimiento_not_found' });
    expect((await subir(appTransportista())).status).toBe(404);
    expect(registrarMock).not.toHaveBeenCalled();
  });

  it('sin bucket de evidencia responde 503', async () => {
    puedeSubirMock.mockResolvedValue({ ok: true });
    const res = await subir(appTransportista());
    expect(res.status).toBe(503);
    expect(registrarMock).not.toHaveBeenCalled();
  });
});

describe('POST /trip-requests-v2/:id/no-presentacion', () => {
  const declarar = (a: Hono) =>
    a.request(`/trip-requests-v2/${TRIP}/no-presentacion`, { method: 'POST' });

  it('un visualizador no puede declararla (403)', async () => {
    const res = await declarar(appGenerador('visualizador'));
    expect(res.status).toBe(403);
    expect(noPresentacionMock).not.toHaveBeenCalled();
  });

  it('con la ventana abierta es 409 y no busca reemplazo', async () => {
    noPresentacionMock.mockResolvedValue({
      ok: false,
      code: 'not_declarable',
      motivo: 'ventana_abierta',
      estado: 'asignado',
    });
    const res = await declarar(appGenerador());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'not_declarable', motivo: 'ventana_abierta' });
    expect(reemplazoMock).not.toHaveBeenCalled();
  });

  it('registrada: la carga sale a buscar reemplazo y cuenta la métrica', async () => {
    noPresentacionMock.mockResolvedValue({
      ok: true,
      desistimiento: { ...REGISTRADO, noPresentacion: true, motivoTardio: 'no_presentacion' },
    });
    const res = await declarar(appGenerador());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      no_presentacion: { id: 'des-1', tracking_code: 'BOO-DES001' },
      reemplazo_ofertado_a: 3,
    });
    expect(noPresentacionMock).toHaveBeenCalledWith(expect.anything(), {
      tripId: TRIP,
      generadorEmpresaId: 'emp-g',
      userId: 'user-1',
    });
    expect(counterAdd).toHaveBeenCalledWith(1, {
      tipo: 'no_presentacion',
      tardio: 'true',
      con_causa: 'false',
    });
  });
});
