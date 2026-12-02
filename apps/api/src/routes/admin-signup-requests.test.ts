import type { Logger } from '@booster-ai/logger';
import { SQL, Table, getTableName, is } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { Auth } from 'firebase-admin/auth';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminSignupRequestsRoutes } from './admin-signup-requests.js';

// T10 SEC-001 Sprint 2b — unit tests admin-signup-requests routes (SC-1.2.1
// completion). Cubre 3 endpoints (GET list, POST approve, POST reject) +
// gate de feature flag + role check + outcomes del service mockeado.

const noop = (): void => undefined;
const noopLogger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => noopLogger,
} as unknown as Logger;

const ADMIN_EMAIL = 'dev@boosterchile.com';

vi.mock('../config.js', () => ({
  config: {
    BOOSTER_PLATFORM_ADMIN_EMAILS: ['dev@boosterchile.com'],
    SIGNUP_REQUEST_FLOW_ACTIVATED: true,
  },
}));

function makeAuthStub() {
  const createUser = vi.fn(async () => ({ uid: 'fb-new-uid' }));
  // T2.0 — el approve genera además el link de acceso (password reset), que es
  // lo que permite al aprobado autenticarse y verificar su email.
  const generatePasswordResetLink = vi.fn(
    async () => 'https://app.boosterchile.com/__/auth/action?mode=resetPassword&oobCode=abc',
  );
  return {
    auth: { createUser, generatePasswordResetLink } as unknown as Auth,
    spies: { createUser, generatePasswordResetLink },
  };
}

function makeNotifierStub() {
  return {
    notifyAdminsOfNewRequest: vi.fn(async () => ({ enviados: 0 })),
    notifyUserOfApproval: vi.fn(async () => ({ enviado: true })),
    notifyUserOfRejection: vi.fn(async () => undefined),
  };
}

interface MakeDbOpts {
  selectRows?: Array<{
    id: string;
    email: string;
    nombreCompleto: string;
    estado: 'pendiente_aprobacion' | 'aprobado' | 'rechazado';
    solicitadoEn: Date;
    aprobadoPor: string | null;
    aprobadoEn: Date | null;
  }>;
  updateRows?: Array<{ id: string; email: string }>;
  /** Filas de `usuarios` que devuelve la búsqueda de una cuenta por correo. */
  cuentasConCorreo?: unknown[];
}

/**
 * La tabla se reconoce por nombre: algunos describe recargan los módulos y la
 * instancia de `usuarios` de la ruta no es la de este archivo.
 */
function esUsuarios(tabla: unknown): boolean {
  return is(tabla, Table) && getTableName(tabla) === 'usuarios';
}

function makeDb(opts: MakeDbOpts = {}) {
  const selectLimit = vi.fn(async () => opts.selectRows ?? []);
  const selectOrderBy = vi.fn(() => ({ limit: selectLimit }));
  const selectWhere = vi.fn(() => ({
    orderBy: selectOrderBy,
    limit: selectLimit,
  }));
  const cuentasWhere = vi.fn((_predicado: unknown) => ({
    limit: vi.fn(async () => opts.cuentasConCorreo ?? []),
  }));
  const selectFrom = vi.fn((tabla: unknown) =>
    esUsuarios(tabla) ? { where: cuentasWhere } : { where: selectWhere },
  );
  const select = vi.fn(() => ({ from: selectFrom }));

  const updateReturning = vi.fn(async () => opts.updateRows ?? []);
  const updateWhere = vi.fn(() => ({ returning: updateReturning }));
  const updateSet = vi.fn(() => ({ where: updateWhere }));
  const update = vi.fn(() => ({ set: updateSet }));

  interface TxStub {
    insert: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  }
  const tx: TxStub = {
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: vi.fn(async () => [{ id: 'user-new-uuid' }]),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({
          returning: vi.fn(async () => [{ id: 'sig-uuid' }]),
        })),
      })),
    })),
  };
  const transaction = vi.fn(async (cb: (tx: TxStub) => Promise<{ userId: string }>) => cb(tx));

  type DbStub = Parameters<typeof createAdminSignupRequestsRoutes>[0]['db'];
  return {
    db: { select, update, transaction } as unknown as DbStub,
    spies: { select, update, transaction, tx, cuentasWhere },
  };
}

function userContextHeader(email = ADMIN_EMAIL) {
  return {
    'content-type': 'application/json',
    'x-test-user-email': email,
  };
}

function makeAppWithContext(
  db: ReturnType<typeof makeDb>['db'],
  auth: Auth,
  notifier: ReturnType<typeof makeNotifierStub>,
  email: string | null = ADMIN_EMAIL,
) {
  const routes = createAdminSignupRequestsRoutes({ db, logger: noopLogger, auth, notifier });
  // Inject userContext via wrapper (paridad admin-stakeholder-orgs middleware).
  const app = new Hono();
  app.use('*', async (c, next) => {
    if (email) {
      (c as unknown as { set: (key: string, value: unknown) => void }).set('userContext', {
        user: { id: 'admin-user-id', email },
      });
    }
    await next();
  });
  app.route('/', routes);
  return app;
}

describe('POST /admin/signup-requests endpoints (SC-1.2.1)', () => {
  it('GET / → 200 con lista filtrada (admin platform)', async () => {
    const d = makeDb({
      selectRows: [
        {
          id: 'req-1',
          email: 'a@x.cl',
          nombreCompleto: 'Cliente A',
          estado: 'pendiente_aprobacion',
          solicitadoEn: new Date('2026-05-26T10:00:00Z'),
          aprobadoPor: null,
          aprobadoEn: null,
        },
      ],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n);

    const res = await app.request('/', { method: 'GET', headers: userContextHeader() });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { signup_requests: Array<{ id: string }> };
    expect(json.signup_requests).toHaveLength(1);
    expect(json.signup_requests[0]?.id).toBe('req-1');
  });

  it('GET / sin userContext → 401', async () => {
    const d = makeDb();
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n, null);

    const res = await app.request('/', { method: 'GET', headers: userContextHeader() });
    expect(res.status).toBe(401);
  });

  it('GET / con email no en allowlist → 403 forbidden_platform_admin', async () => {
    const d = makeDb();
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n, 'otro@no-admin.cl');

    const res = await app.request('/', { method: 'GET', headers: userContextHeader() });
    expect(res.status).toBe(403);
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe('forbidden_platform_admin');
  });

  it('POST /:id/approve happy → 200 + Admin SDK createUser invoked + notify user', async () => {
    const d = makeDb({
      selectRows: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          email: 'nuevo@cliente.cl',
          nombreCompleto: 'Nuevo Cliente',
          estado: 'pendiente_aprobacion',
          solicitadoEn: new Date(),
          aprobadoPor: null,
          aprobadoEn: null,
        },
      ],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n);

    const res = await app.request('/11111111-1111-4111-8111-111111111111/approve', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; outcome: string; firebase_uid: string };
    expect(json.ok).toBe(true);
    expect(json.outcome).toBe('approved');
    expect(json.firebase_uid).toBe('fb-new-uid');
    expect(a.spies.createUser).toHaveBeenCalledWith({
      email: 'nuevo@cliente.cl',
      displayName: 'Nuevo Cliente',
      emailVerified: false,
    });
    expect(n.notifyUserOfApproval).toHaveBeenCalled();
    // W1.4 — flag ADMIN_PROVISIONED_ONBOARDING_ENABLED OFF (ausente del mock
    // de config en este describe): la respuesta NO trae los campos nuevos.
    expect(json).not.toHaveProperty('onboarding_link');
    expect(json).not.toHaveProperty('onboarding_link_expires_at');
  });

  it('POST /:id/approve con onboardingLinkBaseUrl no-https → 400 (zValidator)', async () => {
    const d = makeDb({
      selectRows: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          email: 'nuevo@cliente.cl',
          nombreCompleto: 'Nuevo Cliente',
          estado: 'pendiente_aprobacion',
          solicitadoEn: new Date(),
          aprobadoPor: null,
          aprobadoEn: null,
        },
      ],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n);

    const res = await app.request('/11111111-1111-4111-8111-111111111111/approve', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({ onboardingLinkBaseUrl: 'http://no-https.example.com/x' }),
    });
    expect(res.status).toBe(400);
  });

  it('POST /:id/approve cuando service retorna not_found → 404', async () => {
    const d = makeDb({ selectRows: [] }); // not found
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n);

    const res = await app.request('/11111111-1111-4111-8111-111111111111/approve', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(404);
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe('signup_request_not_found');
  });

  it('POST /:id/approve cuando estado != pendiente → 409 already_processed', async () => {
    const d = makeDb({
      selectRows: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          email: 'ya@procesado.cl',
          nombreCompleto: 'X',
          estado: 'aprobado',
          solicitadoEn: new Date(),
          aprobadoPor: 'otro@admin.cl',
          aprobadoEn: new Date(),
        },
      ],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n);

    const res = await app.request('/11111111-1111-4111-8111-111111111111/approve', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(409);
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe('signup_request_already_processed');
  });

  it('POST /:id/approve cuando Firebase createUser arroja email-already-exists → 409', async () => {
    const d = makeDb({
      selectRows: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          email: 'duplicado@cliente.cl',
          nombreCompleto: 'Dup',
          estado: 'pendiente_aprobacion',
          solicitadoEn: new Date(),
          aprobadoPor: null,
          aprobadoEn: null,
        },
      ],
    });
    const a = makeAuthStub();
    a.spies.createUser.mockRejectedValueOnce(
      Object.assign(new Error('exists'), { code: 'auth/email-already-exists' }),
    );
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n);

    const res = await app.request('/11111111-1111-4111-8111-111111111111/approve', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(409);
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe('firebase_user_already_exists');
  });

  // `.specs/correos-solicitudes-panel` SC1 — sin enlace de onboarding.
  it('POST /:id/approve con un correo de la lista, con mayúsculas → 409 firebase_user_already_exists, sin cuenta ni enlace', async () => {
    const d = makeDb({
      selectRows: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          email: 'Dev@BoosterChile.com',
          nombreCompleto: 'Otra Persona',
          estado: 'pendiente_aprobacion',
          solicitadoEn: new Date(),
          aprobadoPor: null,
          aprobadoEn: null,
        },
      ],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n);

    const res = await app.request('/11111111-1111-4111-8111-111111111111/approve', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'conflict', code: 'firebase_user_already_exists' });
    expect(a.spies.createUser).not.toHaveBeenCalled();
    expect(a.spies.generatePasswordResetLink).not.toHaveBeenCalled();
    expect(d.spies.update).not.toHaveBeenCalled();
    expect(d.spies.transaction).not.toHaveBeenCalled();
    expect(n.notifyUserOfApproval).not.toHaveBeenCalled();
  });

  it('POST /:id/approve con el correo de otra cuenta → 409 firebase_user_already_exists, sin cuenta ni enlace', async () => {
    const d = makeDb({
      selectRows: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          email: 'existente@cliente.cl',
          nombreCompleto: 'Existente',
          estado: 'pendiente_aprobacion',
          solicitadoEn: new Date(),
          aprobadoPor: null,
          aprobadoEn: null,
        },
      ],
      cuentasConCorreo: [{ id: 'cuenta-existente' }],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n);

    const res = await app.request('/11111111-1111-4111-8111-111111111111/approve', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'conflict', code: 'firebase_user_already_exists' });
    expect(a.spies.createUser).not.toHaveBeenCalled();
    expect(a.spies.generatePasswordResetLink).not.toHaveBeenCalled();
    expect(d.spies.cuentasWhere).toHaveBeenCalledTimes(1);
  });

  it('POST /:id/reject happy → 200 + notify rejection', async () => {
    const d = makeDb({ updateRows: [{ id: 'req-r', email: 'rechaz@cli.cl' }] });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n);

    const res = await app.request('/22222222-2222-4222-8222-222222222222/reject', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({ reason: 'datos incompletos' }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; outcome: string };
    expect(json.ok).toBe(true);
    expect(json.outcome).toBe('rejected');
    expect(n.notifyUserOfRejection).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'datos incompletos' }),
    );
  });

  it('POST /:id/approve uuid inválido → 400 (zValidator)', async () => {
    const d = makeDb();
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n);

    const res = await app.request('/not-a-uuid/approve', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it('POST /:id/reject reason > 500 chars → 400 (zValidator)', async () => {
    const d = makeDb();
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = makeAppWithContext(d.db, a.auth, n);

    const res = await app.request('/22222222-2222-4222-8222-222222222222/reject', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({ reason: 'x'.repeat(501) }),
    });
    expect(res.status).toBe(400);
  });
});

describe('admin-signup-requests con feature flag OFF', () => {
  it('GET / → 503 signup_flow_disabled cuando flag OFF', async () => {
    vi.resetModules();
    vi.doMock('../config.js', () => ({
      config: {
        BOOSTER_PLATFORM_ADMIN_EMAILS: ['dev@boosterchile.com'],
        SIGNUP_REQUEST_FLOW_ACTIVATED: false,
      },
    }));
    const mod = await import('./admin-signup-requests.js');

    const d = makeDb();
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const routes = mod.createAdminSignupRequestsRoutes({
      db: d.db,
      logger: noopLogger,
      auth: a.auth,
      notifier: n,
    });

    const app = new Hono();
    app.use('*', async (c, next) => {
      (c as unknown as { set: (key: string, value: unknown) => void }).set('userContext', {
        user: { id: 'admin-id', email: ADMIN_EMAIL },
      });
      await next();
    });
    app.route('/', routes);

    const res = await app.request('/', { method: 'GET', headers: userContextHeader() });
    expect(res.status).toBe(503);
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe('signup_flow_disabled');

    vi.doUnmock('../config.js');
    vi.resetModules();
  });
});

describe('POST /:id/approve con ADMIN_PROVISIONED_ONBOARDING_ENABLED=true (W1.4 onboarding_link)', () => {
  const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
  const SIGNING_SECRET = 'a'.repeat(32); // >=32 bytes — assertStrongSecret fail-closed.
  const TTL_HOURS = 6;

  function selectRow() {
    return {
      id: REQUEST_ID,
      email: 'nuevo@cliente.cl',
      nombreCompleto: 'Nuevo Cliente',
      estado: 'pendiente_aprobacion' as const,
      solicitadoEn: new Date(),
      aprobadoPor: null,
      aprobadoEn: null,
    };
  }

  async function loadModWithAdminProvisionedConfig() {
    vi.resetModules();
    vi.doMock('../config.js', () => ({
      config: {
        BOOSTER_PLATFORM_ADMIN_EMAILS: ['dev@boosterchile.com'],
        SIGNUP_REQUEST_FLOW_ACTIVATED: true,
        ADMIN_PROVISIONED_ONBOARDING_ENABLED: true,
        ONBOARDING_TOKEN_SIGNING_SECRET: SIGNING_SECRET,
        ONBOARDING_TOKEN_TTL_HOURS: TTL_HOURS,
      },
    }));
    return import('./admin-signup-requests.js');
  }

  function buildApp(
    mod: Awaited<ReturnType<typeof loadModWithAdminProvisionedConfig>>,
    db: ReturnType<typeof makeDb>['db'],
    auth: Auth,
    notifier: ReturnType<typeof makeNotifierStub>,
    logger: Logger = noopLogger,
  ) {
    const routes = mod.createAdminSignupRequestsRoutes({ db, logger, auth, notifier });
    const app = new Hono();
    app.use('*', async (c, next) => {
      (c as unknown as { set: (key: string, value: unknown) => void }).set('userContext', {
        user: { id: 'admin-id', email: ADMIN_EMAIL },
      });
      await next();
    });
    app.route('/', routes);
    return app;
  }

  afterEach(() => {
    vi.doUnmock('../config.js');
    vi.resetModules();
  });

  it('con secreto + flag ON → 200 con onboarding_link (base default) + expires_at coherente con TTL', async () => {
    const mod = await loadModWithAdminProvisionedConfig();
    const d = makeDb({
      selectRows: [selectRow()],
      updateRows: [{ id: REQUEST_ID, email: 'nuevo@cliente.cl' }],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = buildApp(mod, d.db, a.auth, n);

    const before = Date.now();
    const res = await app.request(`/${REQUEST_ID}/approve`, {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });
    const after = Date.now();

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      outcome: string;
      onboarding_link: string;
      onboarding_link_expires_at: string;
    };
    expect(json.ok).toBe(true);
    expect(json.outcome).toBe('approved');
    expect(json.onboarding_link).toMatch(
      /^https:\/\/app\.boosterchile\.com\/onboarding-admin\?token=.+$/,
    );
    const expiresAtMs = new Date(json.onboarding_link_expires_at).getTime();
    const ttlMs = TTL_HOURS * 60 * 60 * 1000;
    expect(expiresAtMs).toBeGreaterThanOrEqual(before + ttlMs);
    expect(expiresAtMs).toBeLessThanOrEqual(after + ttlMs);
  });

  it('T2.0 — devuelve access_link junto al onboarding_link', async () => {
    const mod = await loadModWithAdminProvisionedConfig();
    const d = makeDb({
      selectRows: [selectRow()],
      updateRows: [{ id: REQUEST_ID, email: 'nuevo@cliente.cl' }],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = buildApp(mod, d.db, a.auth, n);

    const res = await app.request(`/${REQUEST_ID}/approve`, {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as { access_link?: string; onboarding_link?: string };
    // Sin el link de acceso, el aprobado no tiene contraseña ni email
    // verificado → 403 email_not_verified al abrir el link de alta.
    expect(json.access_link).toBe(
      'https://app.boosterchile.com/__/auth/action?mode=resetPassword&oobCode=abc',
    );
    expect(json.onboarding_link).toBeDefined();
    expect(a.spies.generatePasswordResetLink).toHaveBeenCalledWith('nuevo@cliente.cl');
  });

  // `.specs/correos-solicitudes-panel` SC1 — con enlace de onboarding.
  it('con un correo de la lista → 409 firebase_user_already_exists, sin onboarding_link ni access_link', async () => {
    const mod = await loadModWithAdminProvisionedConfig();
    const d = makeDb({
      selectRows: [{ ...selectRow(), email: 'dev@boosterchile.com' }],
      updateRows: [{ id: REQUEST_ID, email: 'dev@boosterchile.com' }],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = buildApp(mod, d.db, a.auth, n);

    const res = await app.request(`/${REQUEST_ID}/approve`, {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'conflict', code: 'firebase_user_already_exists' });
    expect(a.spies.createUser).not.toHaveBeenCalled();
    expect(a.spies.generatePasswordResetLink).not.toHaveBeenCalled();
    expect(d.spies.update).not.toHaveBeenCalled();
    expect(n.notifyUserOfApproval).not.toHaveBeenCalled();
  });

  it('con un correo reservado de una cuenta por RUT → 409 firebase_user_already_exists, sin onboarding_link ni access_link', async () => {
    const mod = await loadModWithAdminProvisionedConfig();
    const d = makeDb({
      selectRows: [{ ...selectRow(), email: 'users+123456785@boosterchile.invalid' }],
      updateRows: [{ id: REQUEST_ID, email: 'users+123456785@boosterchile.invalid' }],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = buildApp(mod, d.db, a.auth, n);

    const res = await app.request(`/${REQUEST_ID}/approve`, {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'conflict', code: 'firebase_user_already_exists' });
    expect(a.spies.createUser).not.toHaveBeenCalled();
    expect(a.spies.generatePasswordResetLink).not.toHaveBeenCalled();
    expect(d.spies.update).not.toHaveBeenCalled();
    expect(n.notifyUserOfApproval).not.toHaveBeenCalled();
  });

  it('T2.0 — si Firebase no puede generar el link de acceso, el approve igual entrega el alta', async () => {
    const mod = await loadModWithAdminProvisionedConfig();
    const d = makeDb({
      selectRows: [selectRow()],
      updateRows: [{ id: REQUEST_ID, email: 'nuevo@cliente.cl' }],
    });
    const a = makeAuthStub();
    a.spies.generatePasswordResetLink.mockRejectedValueOnce(new Error('firebase down'));
    const n = makeNotifierStub();
    const app = buildApp(mod, d.db, a.auth, n);

    const res = await app.request(`/${REQUEST_ID}/approve`, {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as { access_link?: string; onboarding_link?: string };
    expect(json.onboarding_link).toBeDefined();
    expect(json.access_link).toBeUndefined();
  });

  it('con onboardingLinkBaseUrl custom → onboarding_link usa esa base', async () => {
    const mod = await loadModWithAdminProvisionedConfig();
    const d = makeDb({
      selectRows: [selectRow()],
      updateRows: [{ id: REQUEST_ID, email: 'nuevo@cliente.cl' }],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = buildApp(mod, d.db, a.auth, n);

    const res = await app.request(`/${REQUEST_ID}/approve`, {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({ onboardingLinkBaseUrl: 'https://custom.example.com/consume' }),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as { onboarding_link: string };
    expect(json.onboarding_link).toMatch(/^https:\/\/custom\.example\.com\/consume\?token=.+$/);
  });

  it('con onboardingLinkBaseUrl que YA trae query preexistente → token se agrega como param propio (no concatenación rota)', async () => {
    const mod = await loadModWithAdminProvisionedConfig();
    const d = makeDb({
      selectRows: [selectRow()],
      updateRows: [{ id: REQUEST_ID, email: 'nuevo@cliente.cl' }],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = buildApp(mod, d.db, a.auth, n);

    const res = await app.request(`/${REQUEST_ID}/approve`, {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({ onboardingLinkBaseUrl: 'https://custom.example.com/consume?ref=a' }),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as { onboarding_link: string };
    const parsed = new URL(json.onboarding_link);
    // El query preexistente `ref=a` se conserva y el token queda parseable
    // como su propio param — nunca `...?ref=a?token=...` (link muerto).
    expect(parsed.searchParams.get('ref')).toBe('a');
    expect(parsed.searchParams.get('token')).toBeTruthy();
    expect(parsed.searchParams.get('token')).not.toBeNull();
  });

  it('con onboardingLinkBaseUrl que trae fragment (#) → token se agrega como query param, no se pierde tras el fragment', async () => {
    const mod = await loadModWithAdminProvisionedConfig();
    const d = makeDb({
      selectRows: [selectRow()],
      updateRows: [{ id: REQUEST_ID, email: 'nuevo@cliente.cl' }],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();
    const app = buildApp(mod, d.db, a.auth, n);

    const res = await app.request(`/${REQUEST_ID}/approve`, {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({ onboardingLinkBaseUrl: 'https://custom.example.com/consume#section' }),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as { onboarding_link: string };
    const parsed = new URL(json.onboarding_link);
    expect(parsed.hash).toBe('#section');
    expect(parsed.searchParams.get('token')).toBeTruthy();
  });

  it('el token emitido NUNCA aparece en los logs capturados (solo redacted boolean upstream)', async () => {
    const mod = await loadModWithAdminProvisionedConfig();
    const d = makeDb({
      selectRows: [selectRow()],
      updateRows: [{ id: REQUEST_ID, email: 'nuevo@cliente.cl' }],
    });
    const a = makeAuthStub();
    const n = makeNotifierStub();

    const logCalls: unknown[] = [];
    const record = (...args: unknown[]) => {
      logCalls.push(args);
    };
    const spyLogger = {
      trace: record,
      debug: record,
      info: record,
      warn: record,
      error: record,
      fatal: record,
      child: () => spyLogger,
    } as unknown as Logger;

    const app = buildApp(mod, d.db, a.auth, n, spyLogger);

    const res = await app.request(`/${REQUEST_ID}/approve`, {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { onboarding_link: string };
    const rawToken = new URL(json.onboarding_link).searchParams.get('token');
    expect(rawToken).toBeTruthy();

    const serializedLogs = JSON.stringify(logCalls);
    expect(serializedLogs.includes(rawToken as string)).toBe(false);
  });
});

describe('POST /exencion — alta por exención (alta-membresia fase 1)', () => {
  const SOLICITUD_ID = '11111111-1111-4111-8111-111111111111';
  const SIGNING_SECRET = 'b'.repeat(48);

  function approveRow() {
    return {
      id: SOLICITUD_ID,
      email: 'ana@cliente.cl',
      nombreCompleto: 'Ana Pérez',
      estado: 'pendiente_aprobacion' as const,
      solicitadoEn: new Date(),
      aprobadoPor: null,
      aprobadoEn: null,
    };
  }

  function makeExencionDb(limitResults: unknown[][]) {
    const queue = [...limitResults];
    const selectLimit = vi.fn(async () => queue.shift() ?? []);
    const selectWhere = vi.fn((_predicado?: unknown) => ({
      limit: selectLimit,
      orderBy: vi.fn(() => ({ limit: selectLimit })),
    }));
    const selectFrom = vi.fn(() => ({ where: selectWhere }));
    const select = vi.fn(() => ({ from: selectFrom }));
    const updateReturning = vi.fn(async () => [{ id: SOLICITUD_ID }]);
    const update = vi.fn(() => ({
      set: vi.fn(() => ({ where: vi.fn(() => ({ returning: updateReturning })) })),
    }));
    const insert = vi.fn(() => ({
      values: vi.fn(() => ({
        returning: vi.fn(async () => [{ id: SOLICITUD_ID }]),
      })),
    }));
    type DbStub = Parameters<typeof createAdminSignupRequestsRoutes>[0]['db'];
    return {
      db: { select, update, insert } as unknown as DbStub,
      spies: { insert, update, selectWhere },
    };
  }

  async function loadProvisioned() {
    vi.resetModules();
    vi.doMock('../config.js', () => ({
      config: {
        BOOSTER_PLATFORM_ADMIN_EMAILS: ['dev@boosterchile.com'],
        SIGNUP_REQUEST_FLOW_ACTIVATED: true,
        ADMIN_PROVISIONED_ONBOARDING_ENABLED: true,
        ONBOARDING_TOKEN_SIGNING_SECRET: SIGNING_SECRET,
        ONBOARDING_TOKEN_TTL_HOURS: 72,
      },
    }));
    return import('./admin-signup-requests.js');
  }

  function build(
    mod: Awaited<ReturnType<typeof loadProvisioned>>,
    db: ReturnType<typeof makeExencionDb>['db'],
    auth: Auth,
    email: string | null = ADMIN_EMAIL,
  ) {
    const routes = mod.createAdminSignupRequestsRoutes({
      db,
      logger: noopLogger,
      auth,
      notifier: makeNotifierStub(),
    });
    const app = new Hono();
    app.use('*', async (c, next) => {
      if (email) {
        (c as unknown as { set: (key: string, value: unknown) => void }).set('userContext', {
          user: { id: 'admin-user-id', email },
        });
      }
      await next();
    });
    app.route('/', routes);
    return app;
  }

  const body = {
    email: 'Ana@Cliente.cl',
    nombreCompleto: 'Ana Pérez',
    admision: 'exencion_admin' as const,
  };

  it('emite onboarding_link y no devuelve access_link ni la clave', async () => {
    const mod = await loadProvisioned();
    const d = makeExencionDb([[], [], [approveRow()]]);
    const a = makeAuthStub();
    const app = build(mod, d.db, a.auth);

    const res = await app.request('/exencion', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      outcome: string;
      onboarding_link: string;
      access_link?: string;
      solicitud_id: string;
    };
    expect(json.outcome).toBe('issued');
    expect(json.solicitud_id).toBe(SOLICITUD_ID);
    expect(json.onboarding_link).toMatch(
      /^https:\/\/app\.boosterchile\.com\/onboarding-admin\?token=.+$/,
    );
    expect(json.access_link).toBeUndefined();
    expect(JSON.stringify(json).includes('clave')).toBe(false);
    expect(a.spies.createUser).toHaveBeenCalledTimes(1);
    expect(d.spies.insert).toHaveBeenCalledTimes(1);
  });

  it('correo ya en usuarios → 409 email_already_registered sin createUser', async () => {
    const mod = await loadProvisioned();
    const d = makeExencionDb([[{ id: 'user-1' }]]);
    const a = makeAuthStub();
    const app = build(mod, d.db, a.auth);

    const res = await app.request('/exencion', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(409);
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe('email_already_registered');
    expect(a.spies.createUser).not.toHaveBeenCalled();
    expect(d.spies.insert).not.toHaveBeenCalled();
  });

  // `.specs/correos-solicitudes-panel` SC3.
  it('la búsqueda de una cuenta con ese correo compara en minúsculas', async () => {
    const mod = await loadProvisioned();
    const d = makeExencionDb([[{ id: 'cuenta-mayus' }]]);
    const a = makeAuthStub();
    const app = build(mod, d.db, a.auth);

    const res = await app.request('/exencion', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify(body),
    });

    expect(res.status).toBe(409);
    const predicado = d.spies.selectWhere.mock.calls[0]?.[0];
    if (!(predicado instanceof SQL)) {
      throw new Error('la búsqueda por correo no recibió un predicado SQL');
    }
    const consulta = new PgDialect().sqlToQuery(predicado);
    expect(consulta.sql).toBe('lower("usuarios"."email") = lower($1)');
    expect(consulta.params).toEqual(['ana@cliente.cl']);
  });

  // `.specs/correos-solicitudes-panel` SC1.
  it('un correo reservado de un conductor por RUT → 409 email_already_registered sin createUser ni solicitud', async () => {
    const mod = await loadProvisioned();
    const d = makeExencionDb([[], [], [approveRow()]]);
    const a = makeAuthStub();
    const app = build(mod, d.db, a.auth);

    const res = await app.request('/exencion', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({ ...body, email: 'drivers+123456785@boosterchile.invalid' }),
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'conflict', code: 'email_already_registered' });
    expect(a.spies.createUser).not.toHaveBeenCalled();
    expect(d.spies.insert).not.toHaveBeenCalled();
  });

  // `.specs/correos-solicitudes-panel` SC1.
  it('un correo de la lista de respaldo, con mayúsculas → 409 email_already_registered sin createUser ni solicitud', async () => {
    const mod = await loadProvisioned();
    const d = makeExencionDb([[], [], [approveRow()]]);
    const a = makeAuthStub();
    const app = build(mod, d.db, a.auth);

    const res = await app.request('/exencion', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({ ...body, email: 'Dev@BoosterChile.com' }),
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'conflict', code: 'email_already_registered' });
    expect(a.spies.createUser).not.toHaveBeenCalled();
    expect(d.spies.insert).not.toHaveBeenCalled();
  });

  it('solicitud pendiente → 409 solicitud_pendiente', async () => {
    const mod = await loadProvisioned();
    const d = makeExencionDb([[], [{ id: 'pend-1', estado: 'pendiente_aprobacion' }]]);
    const a = makeAuthStub();
    const app = build(mod, d.db, a.auth);

    const res = await app.request('/exencion', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('solicitud_pendiente');
    expect(a.spies.createUser).not.toHaveBeenCalled();
  });

  it('solicitud aprobada → 409 alta_ya_emitida', async () => {
    const mod = await loadProvisioned();
    const d = makeExencionDb([[], [{ id: 'apr-1', estado: 'aprobado' }]]);
    const a = makeAuthStub();
    const app = build(mod, d.db, a.auth);

    const res = await app.request('/exencion', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('alta_ya_emitida');
  });

  it('sin userContext → 401', async () => {
    const mod = await loadProvisioned();
    const d = makeExencionDb([]);
    const a = makeAuthStub();
    const app = build(mod, d.db, a.auth, null);

    const res = await app.request('/exencion', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(401);
  });

  it('email fuera del allowlist → 403', async () => {
    const mod = await loadProvisioned();
    const d = makeExencionDb([]);
    const a = makeAuthStub();
    const app = build(mod, d.db, a.auth, 'otro@no-admin.cl');

    const res = await app.request('/exencion', {
      method: 'POST',
      headers: userContextHeader('otro@no-admin.cl'),
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(403);
  });

  it('admision distinta de exencion_admin → 400', async () => {
    const mod = await loadProvisioned();
    const d = makeExencionDb([]);
    const a = makeAuthStub();
    const app = build(mod, d.db, a.auth);

    const res = await app.request('/exencion', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify({ ...body, admision: 'pago_confirmado' }),
    });
    expect(res.status).toBe(400);
    expect(a.spies.createUser).not.toHaveBeenCalled();
  });

  it('alta por token apagada → 503 onboarding_misconfigured', async () => {
    vi.resetModules();
    vi.doMock('../config.js', () => ({
      config: {
        BOOSTER_PLATFORM_ADMIN_EMAILS: ['dev@boosterchile.com'],
        SIGNUP_REQUEST_FLOW_ACTIVATED: true,
        ADMIN_PROVISIONED_ONBOARDING_ENABLED: false,
        ONBOARDING_TOKEN_TTL_HOURS: 72,
      },
    }));
    const mod = await import('./admin-signup-requests.js');
    const d = makeExencionDb([]);
    const a = makeAuthStub();
    const app = build(mod, d.db, a.auth);

    const res = await app.request('/exencion', {
      method: 'POST',
      headers: userContextHeader(),
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { code: string }).code).toBe('onboarding_misconfigured');
    expect(d.spies.insert).not.toHaveBeenCalled();
  });
});
