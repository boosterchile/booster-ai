import type { Logger } from '@booster-ai/logger';
import type { Auth } from 'firebase-admin/auth';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashActivationPin, verifyActivationPin } from '../services/activation-pin.js';
import { verifyClaveNumerica } from '../services/clave-numerica.js';
import { createAuthRestablecerClaveRoutes } from './auth-restablecer-clave.js';

// Se observa cuántas veces se verifica un código, sin cambiar el resultado.
vi.mock('../services/activation-pin.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/activation-pin.js')>();
  return { ...real, verifyActivationPin: vi.fn(real.verifyActivationPin) };
});

/**
 * `.specs/restablecer-clave-panel` — `POST /auth/restablecer-clave`.
 *
 * La persona que olvidó su clave usa el código que le entregó Booster y elige
 * una clave nueva. Todos los rechazos colapsan en la misma respuesta.
 */

const ADMIN_EMAIL = 'dev@boosterchile.com';
const RUT = '8601693-1';
const CODIGO = '135790';
const CLAVE_NUEVA = '482915';
const HASH_CODIGO = hashActivationPin(CODIGO);

const noop = (): void => undefined;
const noopLogger = {
  trace: noop,
  debug: noop,
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: noop,
  child: () => noopLogger,
} as never as Logger;

function cuenta(over: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    email: 'gabriela@empresa.cl',
    firebaseUid: 'fb-real',
    status: 'activo',
    isPlatformAdmin: false,
    claveNumericaHash: 'hash-clave-olvidada',
    recoveryOtpHash: HASH_CODIGO,
    recoveryOtpExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    ...over,
  };
}

function makeDb(opts: { user?: Record<string, unknown> | null; filasActualizadas?: unknown[] }) {
  const user = opts.user === undefined ? cuenta() : opts.user;
  const updates: Record<string, unknown>[] = [];
  const select = vi.fn(() => ({
    from: vi.fn(() => ({
      where: vi.fn(() => ({ limit: vi.fn(async () => (user ? [user] : [])) })),
    })),
  }));
  const update = vi.fn(() => ({
    set: vi.fn((v: Record<string, unknown>) => {
      updates.push(v);
      return {
        where: vi.fn(() => ({
          returning: vi.fn(async () => opts.filasActualizadas ?? [{ id: 'user-1' }]),
        })),
      };
    }),
  }));
  return { db: { select, update } as never, updates };
}

function makeAuth(opts: { revocarFalla?: boolean } = {}) {
  const revokeRefreshTokens = vi.fn(async (_uid: string) => {
    if (opts.revocarFalla) {
      throw new Error('proveedor caído');
    }
  });
  return { auth: { revokeRefreshTokens } as unknown as Auth, revokeRefreshTokens };
}

const sinLimite: MiddlewareHandler = async (_c, next) => {
  await next();
};

function buildApp(db: ReturnType<typeof makeDb>['db'], auth: Auth, rateLimit = sinLimite) {
  const app = new Hono();
  app.route(
    '/',
    createAuthRestablecerClaveRoutes({
      db,
      logger: noopLogger,
      firebaseAuth: auth,
      rateLimit,
      platformAdminEmails: [ADMIN_EMAIL],
    }),
  );
  return app;
}

function restablecer(app: Hono, body: Record<string, unknown> = {}) {
  return app.request('/restablecer-clave', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ rut: RUT, codigo: CODIGO, clave_numerica: CLAVE_NUEVA, ...body }),
  });
}

const RECHAZO = { error: 'invalid_credentials', code: 'invalid_credentials' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /auth/restablecer-clave', () => {
  it('cambia la clave, borra el código y no entrega sesión', async () => {
    const d = makeDb({});
    const a = makeAuth();
    const res = await restablecer(buildApp(d.db, a.auth));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    expect(d.updates).toHaveLength(1);
    const u = d.updates[0] as Record<string, unknown>;
    expect(verifyClaveNumerica(CLAVE_NUEVA, u.claveNumericaHash as string)).toBe(true);
    expect(JSON.stringify(u)).not.toContain(CLAVE_NUEVA);
    expect(u.recoveryOtpHash).toBeNull();
    expect(u.recoveryOtpExpiresAt).toBeNull();
  });

  it('cierra las sesiones abiertas de la cuenta', async () => {
    const d = makeDb({});
    const a = makeAuth();
    await restablecer(buildApp(d.db, a.auth));

    expect(a.revokeRefreshTokens).toHaveBeenCalledWith('fb-real');
  });

  it('si cerrar las sesiones falla, la clave ya cambió: 200 y error registrado', async () => {
    const d = makeDb({});
    const a = makeAuth({ revocarFalla: true });
    const res = await restablecer(buildApp(d.db, a.auth));

    expect(res.status).toBe(200);
    expect(d.updates).toHaveLength(1);
    expect(vi.mocked(noopLogger.error)).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', err: expect.any(Error) }),
      expect.any(String),
    );
  });

  it('un solo uso en paralelo: si el código cambió antes de escribir, rechaza', async () => {
    const d = makeDb({ filasActualizadas: [] });
    const a = makeAuth();
    const res = await restablecer(buildApp(d.db, a.auth));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(RECHAZO);
    expect(a.revokeRefreshTokens).not.toHaveBeenCalled();
  });

  it.each([
    ['RUT inexistente', null],
    ['cuenta sin código pendiente', cuenta({ recoveryOtpHash: null, recoveryOtpExpiresAt: null })],
    ['código vencido', cuenta({ recoveryOtpExpiresAt: new Date(Date.now() - 1000) })],
    ['código sin vencimiento', cuenta({ recoveryOtpExpiresAt: null })],
    ['cuenta sin clave', cuenta({ claveNumericaHash: null })],
    ['cuenta suspendida', cuenta({ status: 'suspendido' })],
    ['cuenta eliminada', cuenta({ status: 'eliminado' })],
    ['cuenta del personal de Booster', cuenta({ isPlatformAdmin: true })],
    ['correo en la lista de respaldo', cuenta({ email: ADMIN_EMAIL })],
  ])('%s → el mismo 401, sin escribir', async (_caso, user) => {
    const d = makeDb({ user });
    const a = makeAuth();
    const res = await restablecer(buildApp(d.db, a.auth));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(RECHAZO);
    expect(d.updates).toEqual([]);
    expect(a.revokeRefreshTokens).not.toHaveBeenCalled();
  });

  it('código incorrecto → el mismo 401, sin escribir', async () => {
    const d = makeDb({});
    const a = makeAuth();
    const res = await restablecer(buildApp(d.db, a.auth), { codigo: '999999' });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(RECHAZO);
    expect(d.updates).toEqual([]);
  });

  it('sin código pendiente verifica igual contra un hash de relleno', async () => {
    const d = makeDb({ user: null });
    const a = makeAuth();
    await restablecer(buildApp(d.db, a.auth));

    expect(vi.mocked(verifyActivationPin)).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['clave de 5 dígitos', { clave_numerica: '12345' }],
    ['código con letras', { codigo: '12a456' }],
    ['RUT inválido', { rut: 'no-es-rut' }],
  ])('400 con %s', async (_caso, body) => {
    const d = makeDb({});
    const a = makeAuth();
    const res = await restablecer(buildApp(d.db, a.auth), body);

    expect(res.status).toBe(400);
    expect(d.updates).toEqual([]);
  });

  it('el límite de intentos corre antes de leer la base', async () => {
    const d = makeDb({});
    const a = makeAuth();
    const limite: MiddlewareHandler = async (c) => c.json({ error: 'rate_limited' }, 429);
    const res = await restablecer(buildApp(d.db, a.auth, limite));

    expect(res.status).toBe(429);
    expect(d.updates).toEqual([]);
  });

  it('no registra el código ni la clave', async () => {
    const d = makeDb({});
    const a = makeAuth();
    await restablecer(buildApp(d.db, a.auth));

    const logs = JSON.stringify([
      vi.mocked(noopLogger.info).mock.calls,
      vi.mocked(noopLogger.warn).mock.calls,
      vi.mocked(noopLogger.error).mock.calls,
    ]);
    expect(logs).not.toContain(CODIGO);
    expect(logs).not.toContain(CLAVE_NUEVA);
  });
});
