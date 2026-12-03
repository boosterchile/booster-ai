import type { Logger } from '@booster-ai/logger';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashActivationPin, verifyActivationPin } from '../services/activation-pin.js';
import type { EmailMessage, EmailSender } from '../services/notifications/email-sender.js';
import { createAuthRestablecerClaveCodigoRoutes } from './auth-restablecer-clave-codigo.js';

// Se observa cuántas veces se calcula el hash de un código, sin cambiarlo.
vi.mock('../services/activation-pin.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/activation-pin.js')>();
  return { ...real, hashActivationPin: vi.fn(real.hashActivationPin) };
});

/**
 * `.specs/recuperar-clave-correo` — `POST /auth/restablecer-clave/codigo`.
 *
 * Quien olvidó su clave pide un código, que llega al correo de su cuenta.
 * La respuesta es la misma exista o no la cuenta (ADR-097).
 */

const ADMIN_EMAIL = 'dev@boosterchile.com';
const RUT = '8601693-1';
const EMAIL = 'gabriela@empresa.cl';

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
    rut: RUT,
    email: EMAIL,
    fullName: 'Gabriela Soto',
    status: 'activo',
    isPlatformAdmin: false,
    claveNumericaHash: 'hash-clave-olvidada',
    ...over,
  };
}

function makeDb(
  opts: {
    user?: Record<string, unknown> | null;
    filasActualizadas?: unknown[];
    selectFalla?: boolean;
  } = {},
) {
  const user = opts.user === undefined ? cuenta() : opts.user;
  const updates: Record<string, unknown>[] = [];
  const select = vi.fn(() => ({
    from: vi.fn(() => ({
      where: vi.fn(() => ({
        limit: vi.fn(async () => {
          if (opts.selectFalla) {
            throw new Error('base caída');
          }
          return user ? [user] : [];
        }),
      })),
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

function makeBuzon(opts: { falla?: boolean; noSale?: boolean } = {}) {
  const enviados: EmailMessage[] = [];
  const sender: EmailSender = {
    async send(msg: EmailMessage) {
      if (opts.falla) {
        throw new Error('proveedor caído');
      }
      enviados.push(msg);
      return opts.noSale
        ? { enviado: false as const, motivo: 'sin_proveedor' }
        : { enviado: true as const, id: 'msg-1' };
    },
  } as EmailSender;
  return { sender, enviados };
}

const sinLimite: MiddlewareHandler = async (_c, next) => {
  await next();
};

function buildApp(
  db: ReturnType<typeof makeDb>['db'],
  sender: EmailSender,
  rateLimit: MiddlewareHandler = sinLimite,
) {
  const app = new Hono();
  app.route(
    '/',
    createAuthRestablecerClaveCodigoRoutes({
      db,
      logger: noopLogger,
      rateLimit,
      emailSender: sender,
      webAppUrl: 'https://app.test.invalid/',
      platformAdminEmails: [ADMIN_EMAIL],
      pisoRespuestaMs: 0,
    }),
  );
  return app;
}

function pedir(app: Hono, body: Record<string, unknown> = { rut: RUT }) {
  return app.request('/restablecer-clave/codigo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function codigoDelCorreo(msg: EmailMessage | undefined): string {
  const m = msg?.text.match(/Tu código: (\d{6})/);
  if (!m?.[1]) {
    throw new Error('el correo no trae un código');
  }
  return m[1];
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /auth/restablecer-clave/codigo', () => {
  it('cuenta con correo: 202, guarda el hash con 30 minutos y manda el código', async () => {
    const d = makeDb();
    const b = makeBuzon();
    const antes = Date.now();
    const res = await pedir(buildApp(d.db, b.sender));

    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true });

    expect(b.enviados).toHaveLength(1);
    const correo = b.enviados[0];
    expect(correo?.to).toBe(EMAIL);
    const codigo = codigoDelCorreo(correo);
    expect(correo?.text).toContain(RUT);
    expect(correo?.text).toContain('https://app.test.invalid/restablecer-clave');

    expect(d.updates).toHaveLength(1);
    const u = d.updates[0] as Record<string, unknown>;
    expect(verifyActivationPin(codigo, u.recoveryOtpHash as string)).toBe(true);
    const vence = (u.recoveryOtpExpiresAt as Date).getTime();
    expect(vence).toBeGreaterThanOrEqual(antes + 30 * 60 * 1000);
    expect(vence).toBeLessThanOrEqual(Date.now() + 30 * 60 * 1000);
  });

  it('no toca la clave actual', async () => {
    const d = makeDb();
    await pedir(buildApp(d.db, makeBuzon().sender));

    const u = d.updates[0] as Record<string, unknown>;
    expect('claveNumericaHash' in u).toBe(false);
    expect('status' in u).toBe(false);
  });

  it.each([
    ['RUT inexistente', null],
    ['cuenta sin clave', cuenta({ claveNumericaHash: null })],
    ['cuenta suspendida', cuenta({ status: 'suspendido' })],
    ['cuenta eliminada', cuenta({ status: 'eliminado' })],
    ['cuenta pendiente de verificación', cuenta({ status: 'pendiente_verificacion' })],
    ['cuenta del personal de Booster', cuenta({ isPlatformAdmin: true })],
    ['correo en la lista de respaldo', cuenta({ email: ADMIN_EMAIL })],
    ['correo de relleno', cuenta({ email: 'users+86016931@boosterchile.invalid' })],
  ])('%s → el mismo 202, sin escribir ni mandar correo', async (_caso, user) => {
    const d = makeDb({ user });
    const b = makeBuzon();
    const res = await pedir(buildApp(d.db, b.sender));

    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true });
    expect(d.updates).toEqual([]);
    expect(b.enviados).toEqual([]);
  });

  it('calcula un scrypt también cuando no emite', async () => {
    const d = makeDb({ user: null });
    await pedir(buildApp(d.db, makeBuzon().sender));

    expect(vi.mocked(hashActivationPin)).toHaveBeenCalledTimes(1);
  });

  it('si la cuenta cambió antes de escribir, no manda correo y responde igual', async () => {
    const d = makeDb({ filasActualizadas: [] });
    const b = makeBuzon();
    const res = await pedir(buildApp(d.db, b.sender));

    expect(res.status).toBe(202);
    expect(b.enviados).toEqual([]);
  });

  it.each([
    ['el proveedor lanza', { falla: true }],
    ['el proveedor no lo envía', { noSale: true }],
  ])('si %s, responde igual y lo registra sin el código', async (_caso, opts) => {
    const d = makeDb();
    const res = await pedir(buildApp(d.db, makeBuzon(opts).sender));

    expect(res.status).toBe(202);
    const avisos = [
      ...vi.mocked(noopLogger.warn).mock.calls,
      ...vi.mocked(noopLogger.error).mock.calls,
    ];
    expect(avisos.length).toBeGreaterThan(0);
  });

  it('el código y el correo de la persona no entran a los logs', async () => {
    const d = makeDb();
    const b = makeBuzon();
    await pedir(buildApp(d.db, b.sender));

    const codigo = codigoDelCorreo(b.enviados[0]);
    const logs = JSON.stringify([
      vi.mocked(noopLogger.info).mock.calls,
      vi.mocked(noopLogger.warn).mock.calls,
      vi.mocked(noopLogger.error).mock.calls,
    ]);
    expect(logs).not.toContain(codigo);
    expect(logs).not.toContain(EMAIL);
  });

  it('el HTML del correo escapa el nombre de la persona', async () => {
    const d = makeDb({ user: cuenta({ fullName: '<b>Gabriela</b>' }) });
    const b = makeBuzon();
    await pedir(buildApp(d.db, b.sender));

    expect(b.enviados[0]?.html).not.toContain('<b>Gabriela</b>');
    expect(b.enviados[0]?.html).toContain('&lt;b&gt;Gabriela&lt;/b&gt;');
  });

  it('503 si no se puede leer la base', async () => {
    const d = makeDb({ selectFalla: true });
    const res = await pedir(buildApp(d.db, makeBuzon().sender));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: 'service_unavailable',
      code: 'service_unavailable',
    });
  });

  it('400 si el RUT no es válido', async () => {
    const d = makeDb();
    const b = makeBuzon();
    const res = await pedir(buildApp(d.db, b.sender), { rut: 'no-es-rut' });

    expect(res.status).toBe(400);
    expect(b.enviados).toEqual([]);
  });

  it('el límite de intentos corre antes de leer la base', async () => {
    const d = makeDb();
    const b = makeBuzon();
    const limite: MiddlewareHandler = async (c) => c.json({ error: 'rate_limited' }, 429);
    const res = await pedir(buildApp(d.db, b.sender, limite));

    expect(res.status).toBe(429);
    expect(d.updates).toEqual([]);
    expect(b.enviados).toEqual([]);
  });
});
