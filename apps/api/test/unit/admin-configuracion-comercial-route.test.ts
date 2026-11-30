import { CONFIGURACION_COMERCIAL_INICIAL } from '@booster-ai/shared-schemas';
import { Hono } from 'hono';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
});

vi.mock('../../src/services/configuracion-comercial.js', () => ({
  leerConfiguracionPublicada: vi.fn(),
  listarHistorialConfiguracion: vi.fn(),
  publicarConfiguracionComercial: vi.fn(),
}));

vi.mock('../../src/services/contrato-programado.js', () => ({
  listarGeneradoresContratoProgramado: vi.fn(),
  cambiarContratoProgramado: vi.fn(),
}));

vi.mock('../../src/services/gestion-flota.js', () => ({
  listarTransportistasGestionFlota: vi.fn(),
  cambiarGestionFlota: vi.fn(),
}));

vi.mock('../../src/services/ofertas-carga-por-empresa.js', () => ({
  listarTransportistasOfertasCarga: vi.fn(),
  cambiarOfertasCarga: vi.fn(),
}));

const svc = await import('../../src/services/configuracion-comercial.js');
const oc = await import('../../src/services/ofertas-carga-por-empresa.js');
const gf = await import('../../src/services/gestion-flota.js');
const cp = await import('../../src/services/contrato-programado.js');
const { config: appConfig } = await import('../../src/config.js');
const { createAdminConfiguracionComercialRoutes } = await import(
  '../../src/routes/admin-configuracion-comercial.js'
);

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

const ADMIN = 'admin@boosterchile.com';
const version = (n: number, spot = 20) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  version: n,
  config: {
    ...CONFIGURACION_COMERCIAL_INICIAL,
    comisiones: { ...CONFIGURACION_COMERCIAL_INICIAL.comisiones, spot_pct: spot },
  },
  vigenteDesde: new Date('2026-10-08T12:00:00Z'),
  notaCambio: `v${n}`,
  creadoPorEmail: ADMIN,
  creadoEn: new Date('2026-10-08T12:00:00Z'),
});

function buildApp(email: string | null) {
  const invalidar = vi.fn();
  const app = new Hono();
  app.use('*', async (c, next) => {
    if (email !== null) {
      c.set('userContext' as never, { user: { email } } as never);
    }
    await next();
  });
  app.route(
    '/admin/configuracion-comercial',
    createAdminConfiguracionComercialRoutes({
      db: {} as never,
      logger,
      lector: { obtener: vi.fn(), invalidar },
    }),
  );
  const put = (body: unknown) =>
    app.request('/admin/configuracion-comercial', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { app, put, invalidar };
}

beforeEach(() => {
  vi.clearAllMocks();
  appConfig.BOOSTER_PLATFORM_ADMIN_EMAILS = [ADMIN];
});

describe('admin configuración comercial (ADR-079 §3)', () => {
  it('sin sesión → 401; email fuera de la allowlist → 403', async () => {
    expect((await buildApp(null).app.request('/admin/configuracion-comercial')).status).toBe(401);
    expect((await buildApp('otro@x.cl').app.request('/admin/configuracion-comercial')).status).toBe(
      403,
    );
    expect((await buildApp('otro@x.cl').put({})).status).toBe(403);
  });

  it('GET devuelve la publicada y el historial', async () => {
    vi.mocked(svc.leerConfiguracionPublicada).mockResolvedValueOnce(version(2));
    vi.mocked(svc.listarHistorialConfiguracion).mockResolvedValueOnce([version(2), version(1)]);
    const res = await buildApp(ADMIN).app.request('/admin/configuracion-comercial');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { publicada: { version: number }; historial: unknown[] };
    expect(body.publicada.version).toBe(2);
    expect(body.historial).toHaveLength(2);
  });

  it('PUT válido publica, invalida la caché y responde la versión nueva', async () => {
    vi.mocked(svc.publicarConfiguracionComercial).mockResolvedValueOnce(version(3, 18));
    const { put, invalidar } = buildApp(ADMIN.toUpperCase());
    const config = version(3, 18).config;

    const res = await put({ config, nota_cambio: 'baja spot a 18 %' });

    expect(res.status).toBe(200);
    expect(svc.publicarConfiguracionComercial).toHaveBeenCalledWith(
      expect.objectContaining({ config, notaCambio: 'baja spot a 18 %', adminEmail: ADMIN }),
    );
    expect(invalidar).toHaveBeenCalledOnce();
    expect(((await res.json()) as { publicada: { version: number } }).publicada.version).toBe(3);
  });

  it('PUT con una tasa sobre 100 → 422 y no publica', async () => {
    const res = await buildApp(ADMIN).put({
      config: {
        ...CONFIGURACION_COMERCIAL_INICIAL,
        comisiones: { spot_pct: 101, programada_pct: 10 },
      },
      nota_cambio: 'fuera de rango',
    });
    expect(res.status).toBe(422);
    expect(svc.publicarConfiguracionComercial).not.toHaveBeenCalled();
  });

  it('ADR-095 §3: PUT con una comisión sobre 50 % → 422 y no publica', async () => {
    const res = await buildApp(ADMIN).put({
      config: {
        ...CONFIGURACION_COMERCIAL_INICIAL,
        comisiones: { spot_pct: 51, programada_pct: 10 },
      },
      nota_cambio: 'sobre el tope',
    });
    expect(res.status).toBe(422);
    expect(JSON.stringify(await res.json())).toContain('La comisión no puede superar 50 %');
    expect(svc.publicarConfiguracionComercial).not.toHaveBeenCalled();
  });

  it('PUT sin nota de cambio (ausente o en blanco) → 422', async () => {
    const { put } = buildApp(ADMIN);
    expect((await put({ config: CONFIGURACION_COMERCIAL_INICIAL })).status).toBe(422);
    expect(
      (await put({ config: CONFIGURACION_COMERCIAL_INICIAL, nota_cambio: '   ' })).status,
    ).toBe(422);
    expect(svc.publicarConfiguracionComercial).not.toHaveBeenCalled();
  });

  it('PUT con body no JSON → 400', async () => {
    const res = await buildApp(ADMIN).app.request('/admin/configuracion-comercial', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: '{x',
    });
    expect(res.status).toBe(400);
  });
});

describe('contrato programado (ADR-079 §2)', () => {
  const EMP = '00000000-0000-4000-8000-0000000000e1';

  it('GET lista generadores; fuera de la allowlist → 403', async () => {
    vi.mocked(cp.listarGeneradoresContratoProgramado).mockResolvedValueOnce([
      {
        empresaId: EMP,
        razonSocial: 'Gen SpA',
        rut: '76.000.000-K',
        activadoEn: null,
        activadoPor: null,
      },
    ]);
    const res = await buildApp(ADMIN).app.request(
      '/admin/configuracion-comercial/contrato-programado',
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { generadores: unknown[] }).generadores).toHaveLength(1);
    expect(
      (
        await buildApp('otro@x.cl').app.request(
          '/admin/configuracion-comercial/contrato-programado',
        )
      ).status,
    ).toBe(403);
  });

  it('PUT activa con el email del admin; empresa inexistente o no generadora → 404; body inválido → 422', async () => {
    const { app } = buildApp(ADMIN);
    const put = (id: string, body: unknown) =>
      app.request(`/admin/configuracion-comercial/contrato-programado/${id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    vi.mocked(cp.cambiarContratoProgramado).mockResolvedValueOnce({
      empresaId: EMP,
      razonSocial: 'Gen SpA',
      rut: '76.000.000-K',
      activadoEn: new Date(),
      activadoPor: ADMIN,
    });
    expect((await put(EMP, { activo: true })).status).toBe(200);
    expect(cp.cambiarContratoProgramado).toHaveBeenCalledWith(
      expect.objectContaining({ empresaId: EMP, activo: true, adminEmail: ADMIN }),
    );

    vi.mocked(cp.cambiarContratoProgramado).mockResolvedValueOnce(null);
    expect((await put(EMP, { activo: true })).status).toBe(404);
    expect((await put(EMP, { activo: 'si' })).status).toBe(422);
    expect((await put('no-uuid', { activo: true })).status).toBe(400);
  });
});

describe('gestión de flota por transportista (ADR-079 §4)', () => {
  const EMP = '00000000-0000-4000-8000-0000000000e2';
  const FILA = {
    empresaId: EMP,
    razonSocial: 'Tra SpA',
    rut: '77.000.000-K',
    activadoEn: null,
    activadoPor: null,
  };

  it('GET lista transportistas; fuera de la allowlist → 403', async () => {
    vi.mocked(gf.listarTransportistasGestionFlota).mockResolvedValueOnce([FILA]);
    const res = await buildApp(ADMIN).app.request('/admin/configuracion-comercial/gestion-flota');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { transportistas: unknown[] }).transportistas).toHaveLength(1);
    expect(
      (await buildApp('otro@x.cl').app.request('/admin/configuracion-comercial/gestion-flota'))
        .status,
    ).toBe(403);
  });

  it('PUT activa con el email del admin; no transportista → 404; body inválido → 422; id inválido → 400', async () => {
    const { app } = buildApp(ADMIN);
    const put = (id: string, body: unknown) =>
      app.request(`/admin/configuracion-comercial/gestion-flota/${id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
    vi.mocked(gf.cambiarGestionFlota).mockResolvedValueOnce({
      ...FILA,
      activadoEn: new Date(),
      activadoPor: ADMIN,
    });
    expect((await put(EMP, { activo: true })).status).toBe(200);
    expect(gf.cambiarGestionFlota).toHaveBeenCalledWith(
      expect.objectContaining({ empresaId: EMP, activo: true, adminEmail: ADMIN }),
    );
    vi.mocked(gf.cambiarGestionFlota).mockResolvedValueOnce(null);
    expect((await put(EMP, { activo: false })).status).toBe(404);
    expect((await put(EMP, { activo: 'si' })).status).toBe(422);
    expect((await put(EMP, '{no-json')).status).toBe(400);
    expect((await put('no-uuid', { activo: true })).status).toBe(400);
    expect(
      (
        await buildApp('otro@x.cl').app.request(
          `/admin/configuracion-comercial/gestion-flota/${EMP}`,
          { method: 'PUT', body: '{}' },
        )
      ).status,
    ).toBe(403);
  });
});

describe('ofertas de carga por transportista (servicios-por-empresa)', () => {
  const EMP = '00000000-0000-4000-8000-0000000000e3';
  const FILA = {
    empresaId: EMP,
    razonSocial: 'Flota Sola SpA',
    rut: '77.000.001-K',
    activo: true,
    cambiadoEn: null,
    cambiadoPor: null,
  };
  const RUTA = '/admin/configuracion-comercial/ofertas-carga';

  it('GET lista transportistas; fuera de la allowlist → 403', async () => {
    vi.mocked(oc.listarTransportistasOfertasCarga).mockResolvedValueOnce([FILA]);
    const res = await buildApp(ADMIN).app.request(RUTA);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { transportistas: unknown[] }).transportistas).toEqual([FILA]);
    expect((await buildApp('otro@x.cl').app.request(RUTA)).status).toBe(403);
  });

  it('PUT apaga con el email del admin; no transportista → 404; body inválido → 422; id inválido → 400', async () => {
    const { app } = buildApp(ADMIN);
    const put = (id: string, body: unknown) =>
      app.request(`${RUTA}/${id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
    vi.mocked(oc.cambiarOfertasCarga).mockResolvedValueOnce({
      ...FILA,
      activo: false,
      cambiadoEn: new Date(),
      cambiadoPor: ADMIN,
    });
    const res = await put(EMP, { activo: false });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      transportista: { empresaId: EMP, activo: false, cambiadoPor: ADMIN },
    });
    expect(oc.cambiarOfertasCarga).toHaveBeenCalledWith(
      expect.objectContaining({ empresaId: EMP, activo: false, adminEmail: ADMIN }),
    );
    vi.mocked(oc.cambiarOfertasCarga).mockResolvedValueOnce(null);
    expect((await put(EMP, { activo: true })).status).toBe(404);
    expect((await put(EMP, { activo: 'no' })).status).toBe(422);
    expect((await put(EMP, '{no-json')).status).toBe(400);
    expect((await put('no-uuid', { activo: true })).status).toBe(400);
    expect(
      (await buildApp('otro@x.cl').app.request(`${RUTA}/${EMP}`, { method: 'PUT', body: '{}' }))
        .status,
    ).toBe(403);
  });
});

describe('admin configuración comercial — contrato del 422 (TRK-003)', () => {
  const EMP_422 = '00000000-0000-4000-8000-0000000000f1';
  const putEn = (app: Hono, path: string, body: unknown) =>
    app.request(`/admin/configuracion-comercial${path}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('PUT / sin nota_cambio → 422 configuracion_invalida', async () => {
    const res = await buildApp(ADMIN).put({ config: CONFIGURACION_COMERCIAL_INICIAL });
    expect({ status: res.status, body: await res.json() }).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "configuracion_invalida",
          "issues": [
            {
              "code": "invalid_type",
              "expected": "string",
              "message": "Invalid input: expected string, received undefined",
              "path": [
                "nota_cambio",
              ],
            },
          ],
        },
        "status": 422,
      }
    `);
  });

  it('ADR-094 §2: PUT / con spot igual a programada publica', async () => {
    vi.mocked(svc.publicarConfiguracionComercial).mockResolvedValueOnce(version(3, 5));
    const config = {
      ...CONFIGURACION_COMERCIAL_INICIAL,
      comisiones: { spot_pct: 5, programada_pct: 5 },
    };
    const res = await buildApp(ADMIN).put({ config, nota_cambio: 'tasas iguales' });
    expect(res.status).toBe(200);
    expect(svc.publicarConfiguracionComercial).toHaveBeenCalledWith(
      expect.objectContaining({ config, notaCambio: 'tasas iguales' }),
    );
  });

  it('PUT /contrato-programado/:id con activo no booleano → 422 body_invalido', async () => {
    const res = await putEn(buildApp(ADMIN).app, `/contrato-programado/${EMP_422}`, {
      activo: 'si',
    });
    expect({ status: res.status, body: await res.json() }).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "body_invalido",
          "issues": [
            {
              "code": "invalid_type",
              "expected": "boolean",
              "message": "Invalid input: expected boolean, received string",
              "path": [
                "activo",
              ],
            },
          ],
        },
        "status": 422,
      }
    `);
  });

  it('PUT /gestion-flota/:id con activo no booleano → 422 body_invalido', async () => {
    const res = await putEn(buildApp(ADMIN).app, `/gestion-flota/${EMP_422}`, { activo: 'si' });
    expect({ status: res.status, body: await res.json() }).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "body_invalido",
          "issues": [
            {
              "code": "invalid_type",
              "expected": "boolean",
              "message": "Invalid input: expected boolean, received string",
              "path": [
                "activo",
              ],
            },
          ],
        },
        "status": 422,
      }
    `);
  });
});
