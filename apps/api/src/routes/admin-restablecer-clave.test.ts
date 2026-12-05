import type { Logger } from '@booster-ai/logger';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyActivationPin } from '../services/activation-pin.js';

/**
 * `.specs/restablecer-clave-panel` — `POST /admin/usuarios/restablecer-clave`.
 *
 * El platform-admin emite un código de un solo uso para una persona que
 * olvidó su clave. La clave actual no se toca: la cambia la persona con ese
 * código en `POST /auth/restablecer-clave`.
 */

const ADMIN_EMAIL = 'dev@boosterchile.com';
const RUT = '8601693-1';
const USER_ID = 'd30ae2e3-861b-48a5-b401-e80984586084';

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
    id: USER_ID,
    rut: RUT,
    fullName: 'Gabriela Soto',
    email: 'gabriela@empresa.cl',
    status: 'activo',
    claveNumericaHash: 'hash-clave-actual',
    isPlatformAdmin: false,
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
          returning: vi.fn(async () => opts.filasActualizadas ?? [{ id: USER_ID }]),
        })),
      };
    }),
  }));
  return { db: { select, update } as never, updates };
}

async function buildApp(
  db: ReturnType<typeof makeDb>['db'],
  quien: { email: string; isPlatformAdmin?: boolean; status?: string } | null = {
    email: ADMIN_EMAIL,
  },
) {
  vi.resetModules();
  vi.doMock('../config.js', () => ({
    config: { BOOSTER_PLATFORM_ADMIN_EMAILS: [ADMIN_EMAIL] },
  }));
  const mod = await import('./admin-restablecer-clave.js');
  const app = new Hono();
  app.use('*', async (c, next) => {
    if (quien) {
      (c as unknown as { set: (k: string, v: unknown) => void }).set('userContext', {
        user: { id: 'admin-id', ...quien },
      });
    }
    await next();
  });
  app.route(
    '/',
    mod.createAdminRestablecerClaveRoutes({
      db,
      logger: noopLogger,
      platformAdminEmails: [ADMIN_EMAIL],
    }),
  );
  return app;
}

function emitir(app: Hono, body: Record<string, unknown> = { rut: RUT }) {
  return app.request('/restablecer-clave', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /admin/usuarios/restablecer-clave', () => {
  it('emite un código de 6 dígitos que vence en 24 horas', async () => {
    const d = makeDb({});
    const antes = Date.now();
    const res = await emitir(await buildApp(d.db));

    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, string>;
    expect(json.codigo).toMatch(/^\d{6}$/);
    expect(json.user_id).toBe(USER_ID);
    expect(json.nombre).toBe('Gabriela Soto');
    expect(json.rut).toBe(RUT);
    const vence = new Date(json.expira_en ?? '').getTime();
    expect(vence).toBeGreaterThanOrEqual(antes + 24 * 60 * 60 * 1000);
    expect(vence).toBeLessThanOrEqual(Date.now() + 24 * 60 * 60 * 1000);
  });

  it('guarda el hash del código y su vencimiento, nunca el código', async () => {
    const d = makeDb({});
    const res = await emitir(await buildApp(d.db));
    const json = (await res.json()) as { codigo: string; expira_en: string };

    expect(d.updates).toHaveLength(1);
    const u = d.updates[0] as Record<string, unknown>;
    expect(typeof u.recoveryOtpHash).toBe('string');
    expect(u.recoveryOtpHash).not.toBe(json.codigo);
    expect(verifyActivationPin(json.codigo, u.recoveryOtpHash as string)).toBe(true);
    expect((u.recoveryOtpExpiresAt as Date).toISOString()).toBe(json.expira_en);
  });

  it('no toca la clave actual: sigue sirviendo hasta que se use el código', async () => {
    const d = makeDb({});
    await emitir(await buildApp(d.db));

    const u = d.updates[0] as Record<string, unknown>;
    expect('claveNumericaHash' in u).toBe(false);
    expect('activationPinHash' in u).toBe(false);
    expect('status' in u).toBe(false);
  });

  it('el log dice quién emitió y para qué cuenta, sin el código', async () => {
    const d = makeDb({});
    const res = await emitir(await buildApp(d.db));
    const json = (await res.json()) as { codigo: string };

    expect(vi.mocked(noopLogger.info)).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER_ID, emitidoPor: ADMIN_EMAIL }),
      expect.any(String),
    );
    const logs = JSON.stringify([
      vi.mocked(noopLogger.info).mock.calls,
      vi.mocked(noopLogger.warn).mock.calls,
      vi.mocked(noopLogger.error).mock.calls,
    ]);
    expect(logs).not.toContain(json.codigo);
  });

  it('404 usuario_no_encontrado si el RUT no tiene cuenta', async () => {
    const d = makeDb({ user: null });
    const res = await emitir(await buildApp(d.db));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found', code: 'usuario_no_encontrado' });
    expect(d.updates).toEqual([]);
  });

  it('409 cuenta_sin_activar si la cuenta todavía no tiene clave', async () => {
    const d = makeDb({ user: cuenta({ claveNumericaHash: null }) });
    const res = await emitir(await buildApp(d.db));

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'conflict', code: 'cuenta_sin_activar' });
    expect(d.updates).toEqual([]);
  });

  it.each(['suspendido', 'eliminado', 'pendiente_verificacion'])(
    '409 cuenta_no_activa si la cuenta está en %s',
    async (status) => {
      const d = makeDb({ user: cuenta({ status }) });
      const res = await emitir(await buildApp(d.db));

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'conflict', code: 'cuenta_no_activa' });
      expect(d.updates).toEqual([]);
    },
  );

  it('409 cuenta_no_activa si la cuenta cambió antes de escribir', async () => {
    const d = makeDb({ filasActualizadas: [] });
    const res = await emitir(await buildApp(d.db));

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'conflict', code: 'cuenta_no_activa' });
  });

  it.each([
    ['marcada como personal', cuenta({ isPlatformAdmin: true })],
    ['con correo en la lista de respaldo', cuenta({ email: ADMIN_EMAIL })],
  ])('409 cuenta_personal_booster para una cuenta %s', async (_caso, user) => {
    const d = makeDb({ user });
    const res = await emitir(await buildApp(d.db));

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'conflict',
      code: 'cuenta_personal_booster',
      message: 'Esta persona es del personal de Booster; su cuenta se gestiona desde Booster.',
    });
    expect(d.updates).toEqual([]);
  });

  it('400 si el RUT no es válido', async () => {
    const d = makeDb({});
    const res = await emitir(await buildApp(d.db), { rut: 'no-es-rut' });

    expect(res.status).toBe(400);
    expect(d.updates).toEqual([]);
  });

  it('403 si quien pide no tiene acceso al panel', async () => {
    const d = makeDb({});
    const res = await emitir(await buildApp(d.db, { email: 'otra@empresa.cl' }));

    expect(res.status).toBe(403);
    expect(d.updates).toEqual([]);
  });

  it('401 sin contexto de usuario', async () => {
    const d = makeDb({});
    const res = await emitir(await buildApp(d.db, null));

    expect(res.status).toBe(401);
    expect(d.updates).toEqual([]);
  });
});
