import type { Auth } from 'firebase-admin/auth';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { hashClaveNumerica } from '../../src/services/clave-numerica.js';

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
  typeof import('../../src/routes/auth-universal.js').createAuthUniversalRoutes
>[0]['logger'];

const VALID_RUT = '11.111.111-1';
const USER_ID = '11111111-2222-4333-8444-555555555555';
const CORRECT_CLAVE = '123456';
const WRONG_CLAVE = '654321';

function makeDbStub(opts: {
  userRow?: Record<string, unknown> | null;
  updateOk?: boolean;
  /**
   * Filas de los selects que siguen al de la cuenta. Con una cuenta del
   * proveedor ya existente son los de SC5: otra fila de `usuarios` con ese uid
   * y una solicitud con ese uid.
   */
  filasDespues?: Array<Record<string, unknown>[]>;
}) {
  const queue: Array<Record<string, unknown>[]> = [
    opts.userRow === null ? [] : [opts.userRow ?? {}],
    ...(opts.filasDespues ?? []),
  ];

  const limit = vi.fn(() => Promise.resolve(queue.shift() ?? []));
  const where = vi.fn(() => ({ limit }));
  const from = vi.fn(() => ({ where }));
  const select = vi.fn(() => ({ from }));

  const updateWhere = vi.fn(() =>
    opts.updateOk === false ? Promise.reject(new Error('db error')) : Promise.resolve(undefined),
  );
  const set = vi.fn(() => ({ where: updateWhere }));
  const update = vi.fn(() => ({ set }));

  return {
    db: { select, update } as unknown as Parameters<
      typeof import('../../src/routes/auth-universal.js').createAuthUniversalRoutes
    >[0]['db'],
    selectSpy: select,
    updateSet: set,
  };
}

function makeFirebaseStub() {
  const createCustomToken = vi.fn().mockResolvedValue('custom-token-abc');
  const getUserByEmail = vi.fn().mockRejectedValue(new Error('not found'));
  const createUser = vi
    .fn()
    .mockResolvedValue({ uid: 'fb-uid-new' } as Awaited<ReturnType<Auth['createUser']>>);
  const updateUser = vi
    .fn()
    .mockResolvedValue({ uid: 'fb-uid-new' } as Awaited<ReturnType<Auth['updateUser']>>);
  const revokeRefreshTokens = vi.fn().mockResolvedValue(undefined);

  return {
    auth: {
      createCustomToken,
      getUserByEmail,
      createUser,
      updateUser,
      revokeRefreshTokens,
    } as unknown as Auth,
    spies: { createCustomToken, getUserByEmail, createUser, updateUser, revokeRefreshTokens },
  };
}

// Passthrough para tests del handler: el comportamiento real del
// rate-limit se cubre en src/middleware/rate-limit-pin.test.ts y el
// wiring en el test "aplica el rate-limit" de este archivo.
const passthroughRateLimit: Parameters<
  typeof import('../../src/routes/auth-universal.js').createAuthUniversalRoutes
>[0]['rateLimitLogin'] = async (_c, next) => next();

async function buildApp(
  db: Parameters<
    typeof import('../../src/routes/auth-universal.js').createAuthUniversalRoutes
  >[0]['db'],
  firebaseAuth: Auth,
  rateLimitLogin = passthroughRateLimit,
  mfa: { obligatorio: boolean; listaRespaldo: string[] } = {
    obligatorio: false,
    listaRespaldo: [],
  },
) {
  const { createAuthUniversalRoutes } = await import('../../src/routes/auth-universal.js');
  const app = new Hono();
  app.route(
    '/auth',
    createAuthUniversalRoutes({
      db,
      firebaseAuth,
      logger: noopLogger,
      rateLimitLogin,
      mfaAdminPlataformaObligatorio: mfa.obligatorio,
      platformAdminEmails: mfa.listaRespaldo,
    }),
  );
  return app;
}

describe('POST /auth/login-rut (ADR-035)', () => {
  it('aplica el rate-limit ANTES del handler (429 corta el request)', async () => {
    const { db, selectSpy } = makeDbStub({ userRow: null });
    const fb = makeFirebaseStub();
    const blockingRateLimit: typeof passthroughRateLimit = async (c) =>
      c.json({ error: 'too_many_attempts', code: 'too_many_attempts' }, 429);
    const app = await buildApp(db, fb.auth, blockingRateLimit);

    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: '12345678-5', clave: '123456' }),
    });

    expect(res.status).toBe(429);
    // El handler nunca corre: ni siquiera consulta la DB.
    expect(selectSpy).not.toHaveBeenCalled();
  });

  it('RUT no existe → 401 invalid_credentials', async () => {
    const { db } = makeDbStub({ userRow: null });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth);
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave: CORRECT_CLAVE }),
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('invalid_credentials');
    expect(fb.spies.createCustomToken).not.toHaveBeenCalled();
  });

  it('user existe pero clave_numerica_hash NULL → 410 needs_rotation', async () => {
    const { db } = makeDbStub({
      userRow: {
        id: USER_ID,
        firebaseUid: 'fb-real',
        email: 'user@example.com',
        rut: '11111111-1',
        claveNumericaHash: null,
        status: 'activo',
      },
    });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth);
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave: CORRECT_CLAVE }),
    });
    expect(res.status).toBe(410);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('needs_rotation');
    expect(fb.spies.createCustomToken).not.toHaveBeenCalled();
  });

  // Incidente en producción 2026-08-03: el conductor Javier Poblete
  // (5864136-7) entró a /login y recibió «inicia sesión con tu método anterior
  // (Google o email + contraseña)». Nunca tuvo método anterior: tiene un PIN.
  // Quedó en un callejón sin salida. El handler SÍ sabe distinguir los dos
  // casos —comprueba `pending-rut:`— pero recién después de verificar la
  // clave, así que un conductor sin activar jamás llegaba ahí.
  it('conductor sin activar → 410 needs_activation, NO needs_rotation', async () => {
    const { db } = makeDbStub({
      userRow: {
        id: USER_ID,
        // Las dos marcas inequívocas de "conductor dado de alta, sin activar".
        firebaseUid: 'pending-rut:5864136-7',
        activationPinHash: 'hash-del-pin',
        email: 'fvp@live.cl',
        rut: '5864136-7',
        claveNumericaHash: null,
        status: 'pendiente_verificacion',
      },
    });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth);
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave: CORRECT_CLAVE }),
    });
    expect(res.status).toBe(410);
    const body = (await res.json()) as { code: string; message: string };
    expect(body.code).toBe('needs_activation');
    // El mensaje tiene que hablar de SU PIN, no de un método que no existe.
    expect(body.message).toMatch(/PIN/i);
    expect(body.message).not.toMatch(/Google|contraseña/i);
    expect(fb.spies.createCustomToken).not.toHaveBeenCalled();
  });

  it('legacy real (uid de Firebase, sin PIN) sigue recibiendo needs_rotation', async () => {
    // No se toca el flujo de quienes SÍ tienen método anterior.
    const { db } = makeDbStub({
      userRow: {
        id: USER_ID,
        firebaseUid: 'fb-real',
        activationPinHash: null,
        email: 'legacy@example.com',
        rut: '11111111-1',
        claveNumericaHash: null,
        status: 'activo',
      },
    });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth);
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave: CORRECT_CLAVE }),
    });
    expect(res.status).toBe(410);
    expect((await res.json()) as { code: string }).toEqual(
      expect.objectContaining({ code: 'needs_rotation' }),
    );
  });

  it('clave incorrecta → 401 invalid_credentials (no revela existencia)', async () => {
    const { db } = makeDbStub({
      userRow: {
        id: USER_ID,
        firebaseUid: 'fb-real',
        email: 'user@example.com',
        rut: '11111111-1',
        claveNumericaHash: hashClaveNumerica(CORRECT_CLAVE),
        status: 'activo',
      },
    });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth);
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave: WRONG_CLAVE }),
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('invalid_credentials');
    expect(fb.spies.createCustomToken).not.toHaveBeenCalled();
  });

  it('user suspendido → 401 (no revela estado)', async () => {
    const { db } = makeDbStub({
      userRow: {
        id: USER_ID,
        firebaseUid: 'fb-real',
        email: 'user@example.com',
        rut: '11111111-1',
        claveNumericaHash: hashClaveNumerica(CORRECT_CLAVE),
        status: 'suspendido',
      },
    });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth);
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave: CORRECT_CLAVE }),
    });
    expect(res.status).toBe(401);
  });

  it('happy path: user con firebase real + clave correcta → custom_token', async () => {
    const { db } = makeDbStub({
      userRow: {
        id: USER_ID,
        firebaseUid: 'fb-real-12345',
        email: 'user@example.com',
        rut: '11111111-1',
        claveNumericaHash: hashClaveNumerica(CORRECT_CLAVE),
        status: 'activo',
      },
    });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth);
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave: CORRECT_CLAVE, tipo: 'transporte' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      custom_token: string;
      synthetic_email: string;
      auth_method: string;
    };
    expect(body.custom_token).toBe('custom-token-abc');
    expect(body.synthetic_email).toBe('users+111111111@boosterchile.invalid');
    expect(body.auth_method).toBe('rut_clave');
    // El custom token mint con el firebase_uid real existente, no crea uno nuevo.
    expect(fb.spies.createCustomToken).toHaveBeenCalledWith('fb-real-12345', {
      auth_method: 'rut_clave',
      booster_login_hint: 'transporte',
    });
    expect(fb.spies.createUser).not.toHaveBeenCalled();
  });

  it('placeholder pending-rut: → promueve a firebase real antes del token', async () => {
    const { db } = makeDbStub({
      userRow: {
        id: USER_ID,
        firebaseUid: 'pending-rut:111111111',
        email: null,
        rut: '11111111-1',
        claveNumericaHash: hashClaveNumerica(CORRECT_CLAVE),
        status: 'activo',
      },
    });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth);
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave: CORRECT_CLAVE }),
    });
    expect(res.status).toBe(200);
    expect(fb.spies.getUserByEmail).toHaveBeenCalledWith('users+111111111@boosterchile.invalid');
    expect(fb.spies.createUser).toHaveBeenCalled();
    expect(fb.spies.createCustomToken).toHaveBeenCalledWith('fb-uid-new', expect.anything());
  });

  it('promover pending-rut no pisa el email de contacto', async () => {
    const { db, updateSet } = makeDbStub({
      userRow: {
        id: USER_ID,
        firebaseUid: 'pending-rut:111111111',
        email: 'usuario@example.com',
        rut: '11111111-1',
        claveNumericaHash: hashClaveNumerica(CORRECT_CLAVE),
        activationPinHash: null,
        status: 'activo',
      },
    });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth);
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave: CORRECT_CLAVE }),
    });
    expect(res.status).toBe(200);
    const escrito = updateSet.mock.calls[0]?.[0] as { email?: string } | undefined;
    expect(escrito).toBeDefined();
    expect(escrito).not.toHaveProperty('email');
  });

  it('RUT mal formado → 400 validation', async () => {
    const { db } = makeDbStub({ userRow: null });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth);
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: 'no-es-rut', clave: CORRECT_CLAVE }),
    });
    expect(res.status).toBe(400);
  });

  it('clave de 5 dígitos → 400 validation', async () => {
    const { db } = makeDbStub({ userRow: null });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth);
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave: '12345' }),
    });
    expect(res.status).toBe(400);
  });

  it('clave con letras → 400 validation', async () => {
    const { db } = makeDbStub({ userRow: null });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth);
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave: 'abc123' }),
    });
    expect(res.status).toBe(400);
  });
});

/**
 * `.specs/correos-solicitudes-panel` SC5: al promover una cuenta provisoria,
 * la cuenta del proveedor que ya existe con el correo sintético se reutiliza
 * solo si está libre. Si no, la misma 502 de una falla del proveedor, sin
 * escribir la cuenta ni sesión.
 */
describe('POST /auth/login-rut — cuenta del proveedor que ya existe (correos-solicitudes-panel SC5)', () => {
  const PROVISORIA = {
    id: USER_ID,
    firebaseUid: 'pending-rut:111111111',
    email: 'usuario@example.com',
    rut: '11111111-1',
    claveNumericaHash: hashClaveNumerica(CORRECT_CLAVE),
    activationPinHash: null,
    status: 'activo',
  };

  function conCuentaExistente(cuenta: Record<string, unknown>) {
    const fb = makeFirebaseStub();
    fb.spies.getUserByEmail.mockReset();
    fb.spies.getUserByEmail.mockResolvedValue(cuenta);
    return fb;
  }

  function entrar(app: Hono) {
    return app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave: CORRECT_CLAVE }),
    });
  }

  it('una cuenta libre se reutiliza', async () => {
    const { db, updateSet } = makeDbStub({ userRow: PROVISORIA, filasDespues: [[], []] });
    const fb = conCuentaExistente({ uid: 'fb-libre', providerData: [] });
    const app = await buildApp(db, fb.auth);

    const res = await entrar(app);

    expect(res.status).toBe(200);
    expect(fb.spies.createUser).not.toHaveBeenCalled();
    expect(fb.spies.createCustomToken).toHaveBeenCalledWith('fb-libre', expect.anything());
    const escrito = updateSet.mock.calls[0]?.[0] as { firebaseUid?: string } | undefined;
    expect(escrito?.firebaseUid).toBe('fb-libre');
    expect(fb.spies.revokeRefreshTokens).toHaveBeenCalledWith('fb-libre');
  });

  it('si revocar las sesiones de la cuenta libre falla → 502, sin escribir ni sesión', async () => {
    const { db, updateSet } = makeDbStub({ userRow: PROVISORIA, filasDespues: [[], []] });
    const fb = conCuentaExistente({ uid: 'fb-libre', providerData: [] });
    fb.spies.revokeRefreshTokens.mockRejectedValueOnce(new Error('quota'));
    const app = await buildApp(db, fb.auth);

    const res = await entrar(app);

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'firebase_error', code: 'firebase_error' });
    expect(updateSet).not.toHaveBeenCalled();
    expect(fb.spies.createCustomToken).not.toHaveBeenCalled();
  });

  it.each([
    ['con un proveedor propio', { uid: 'fb-x', providerData: [{ providerId: 'password' }] }, []],
    ['con el uid de otra fila de usuarios', { uid: 'fb-x', providerData: [] }, [[{ id: 'otro' }]]],
    ['con el uid de una solicitud', { uid: 'fb-x', providerData: [] }, [[], [{ id: 'sol-1' }]]],
    ['con una forma que no se reconoce', { uid: 'fb-x' }, []],
  ])('%s → 502, sin escribir ni sesión', async (_caso, cuenta, filasDespues) => {
    const { db, updateSet } = makeDbStub({ userRow: PROVISORIA, filasDespues });
    const fb = conCuentaExistente(cuenta);
    const app = await buildApp(db, fb.auth);

    const res = await entrar(app);

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'firebase_error', code: 'firebase_error' });
    expect(updateSet).not.toHaveBeenCalled();
    expect(fb.spies.createUser).not.toHaveBeenCalled();
    expect(fb.spies.createCustomToken).not.toHaveBeenCalled();
  });
});

/**
 * `.specs/mfa-admin-plataforma` SC5–SC7: con el flag encendido, una cuenta con
 * acceso al panel no entra por RUT + clave (un custom token nunca trae segundo
 * factor). El rechazo va después de verificar la clave: con la clave
 * incorrecta responde lo mismo que a cualquiera.
 */
describe('POST /auth/login-rut — MFA admin: login-rut (mfa-admin-plataforma)', () => {
  const LISTA = ['dev@boosterchile.com'];

  function filaAdmin(extra: Record<string, unknown> = {}) {
    return {
      id: USER_ID,
      firebaseUid: 'fb-admin',
      email: 'ana.soto@boosterchile.com',
      rut: '11111111-1',
      claveNumericaHash: hashClaveNumerica(CORRECT_CLAVE),
      activationPinHash: null,
      status: 'activo',
      isPlatformAdmin: true,
      ...extra,
    };
  }

  async function login(
    userRow: Record<string, unknown>,
    obligatorio: boolean,
    clave = CORRECT_CLAVE,
  ) {
    const { db, updateSet } = makeDbStub({ userRow });
    const fb = makeFirebaseStub();
    const app = await buildApp(db, fb.auth, passthroughRateLimit, {
      obligatorio,
      listaRespaldo: LISTA,
    });
    const res = await app.request('/auth/login-rut', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rut: VALID_RUT, clave }),
    });
    return { res, fb, updateSet };
  }

  it('flag encendido: admin marcado y activo con clave correcta → 403 admin_plataforma_usa_correo', async () => {
    const { res, fb, updateSet } = await login(filaAdmin(), true);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'admin_plataforma_usa_correo',
      code: 'admin_plataforma_usa_correo',
    });
    expect(fb.spies.createCustomToken).not.toHaveBeenCalled();
    expect(updateSet).not.toHaveBeenCalled();
  });

  it('flag encendido: correo de la lista de respaldo sin marca → 403 admin_plataforma_usa_correo', async () => {
    const { res, fb } = await login(
      filaAdmin({ email: 'DEV@boosterchile.com', isPlatformAdmin: false }),
      true,
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('admin_plataforma_usa_correo');
    expect(fb.spies.createCustomToken).not.toHaveBeenCalled();
  });

  it('flag encendido: admin con clave incorrecta → 401 invalid_credentials (no enumera admins)', async () => {
    const { res, fb } = await login(filaAdmin(), true, WRONG_CLAVE);
    expect(res.status).toBe(401);
    expect(((await res.json()) as { code: string }).code).toBe('invalid_credentials');
    expect(fb.spies.createCustomToken).not.toHaveBeenCalled();
  });

  it('flag encendido: usuario no admin entra como hoy', async () => {
    const { res, fb } = await login(
      filaAdmin({ email: 'user@example.com', isPlatformAdmin: false }),
      true,
    );
    expect(res.status).toBe(200);
    expect(fb.spies.createCustomToken).toHaveBeenCalledWith('fb-admin', {
      auth_method: 'rut_clave',
      booster_login_hint: null,
    });
  });

  it('flag encendido: cuenta marcada pero suspendida no se trata como admin (401 de siempre)', async () => {
    const { res } = await login(filaAdmin({ status: 'suspendido' }), true);
    expect(res.status).toBe(401);
  });

  it('flag apagado: admin entra por login-rut como hoy', async () => {
    const { res, fb } = await login(filaAdmin(), false);
    expect(res.status).toBe(200);
    expect(fb.spies.createCustomToken).toHaveBeenCalledTimes(1);
  });
});
