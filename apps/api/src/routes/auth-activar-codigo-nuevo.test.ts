import type { Logger } from '@booster-ai/logger';
import type { WhatsAppContentSender } from '@booster-ai/whatsapp-client';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmailMessage, EmailSender } from '../services/notifications/email-sender.js';
import {
  LIMITES_CODIGO_NUEVO,
  createAuthActivarCodigoNuevoRoutes,
} from './auth-activar-codigo-nuevo.js';

/**
 * Frente 4 §4 — `POST /auth/activar/codigo-nuevo`. La integración con
 * Postgres (`test/integration/activar-codigo-nuevo.integration.test.ts`) prueba
 * el criterio 4; acá van las ramas que la base no reproduce fácil: la carrera
 * con una activación, la cuenta sin canal, la base caída y el piso de tiempo.
 */

const RUT = '8601693-1';
const DIA = 24 * 60 * 60 * 1000;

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

const pasar: MiddlewareHandler = async (_c, next) => {
  await next();
};

function cuentaProvisoria(extra: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    rut: RUT,
    email: 'persona@empresa.cl',
    phone: '+56911111111',
    fullName: 'Persona Nueva',
    firebaseUid: `pending-rut:${RUT}`,
    claveNumericaHash: null,
    isPlatformAdmin: false,
    activacionVenceEn: null,
    status: 'pendiente_verificacion',
    createdAt: new Date('2026-11-01T12:00:00Z'),
    ...extra,
  };
}

function invitacion(extra: Record<string, unknown> = {}) {
  return {
    id: 'membership-1',
    rol: 'despachador',
    estado: 'pendiente_invitacion',
    creadaEn: new Date('2026-11-01T12:00:00Z'),
    empresa: 'Transportes Nuevos SpA',
    ...extra,
  };
}

/**
 * Base en memoria: cada `select()` consume la siguiente fila de la cola; el
 * `update()` de la cuenta devuelve `filasActualizadas`.
 */
function makeDb(opts: {
  selects: unknown[][];
  filasActualizadas?: unknown[];
  error?: Error;
}) {
  const cola = [...opts.selects];
  const updates: Record<string, unknown>[] = [];
  const chain = () => {
    const c: Record<string, unknown> = {};
    for (const m of ['from', 'innerJoin', 'where', 'orderBy']) {
      c[m] = vi.fn(() => c);
    }
    c.limit = vi.fn(async () => {
      if (opts.error) {
        throw opts.error;
      }
      return cola.shift() ?? [];
    });
    return c;
  };
  const update = vi.fn(() => ({
    set: vi.fn((vals: Record<string, unknown>) => {
      updates.push(vals);
      const where = {
        returning: vi.fn(async () => opts.filasActualizadas ?? [{ id: 'user-1' }]),
      };
      return { where: vi.fn(() => where) };
    }),
  }));
  const tx = { update };
  const db = {
    select: vi.fn(() => chain()),
    update,
    transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  return { db, updates };
}

function buzon() {
  const enviados: EmailMessage[] = [];
  const sender: EmailSender = {
    send: vi.fn(async (msg: EmailMessage) => {
      enviados.push(msg);
      return { enviado: true as const, id: 'm-1' };
    }),
  };
  return { sender, enviados };
}

function app(opts: {
  db: ReturnType<typeof makeDb>['db'];
  sender: EmailSender;
  rateLimit?: MiddlewareHandler;
  whatsappClient?: WhatsAppContentSender;
  platformAdminEmails?: string[];
  pisoRespuestaMs?: number;
}) {
  const a = new Hono();
  a.route(
    '/auth',
    createAuthActivarCodigoNuevoRoutes({
      db: opts.db as never,
      logger,
      rateLimit: opts.rateLimit ?? pasar,
      emailSender: opts.sender,
      webAppUrl: 'https://app.test.invalid',
      ...(opts.whatsappClient
        ? { whatsappClient: opts.whatsappClient, activacionContentSid: 'HX-1' }
        : {}),
      platformAdminEmails: opts.platformAdminEmails ?? [],
      pisoRespuestaMs: opts.pisoRespuestaMs ?? 0,
    }),
  );
  return a;
}

async function pedir(a: Hono, body: unknown = { rut: RUT }) {
  const res = await a.request('/auth/activar/codigo-nuevo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /auth/activar/codigo-nuevo', () => {
  it('los límites no se limpian con el 202 y son más estrictos que los de un login', () => {
    expect(LIMITES_CODIGO_NUEVO.resetOnSuccess).toBe(false);
    expect(LIMITES_CODIGO_NUEVO.limitPerRut).toBeLessThan(LIMITES_CODIGO_NUEVO.limitPerIp);
  });

  it('cuerpo inválido → 400 sin leer la base', async () => {
    const { db } = makeDb({ selects: [] });
    const { sender } = buzon();
    const r = await pedir(app({ db, sender }), { rut: 'no-es-rut' });
    expect(r.status).toBe(400);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('el límite corre antes que todo y su 429 pasa tal cual', async () => {
    const { db } = makeDb({ selects: [] });
    const { sender } = buzon();
    const limite: MiddlewareHandler = async (c) =>
      c.json({ error: 'too_many_attempts', code: 'too_many_attempts' }, 429);
    const r = await pedir(app({ db, sender, rateLimit: limite }));
    expect(r.status).toBe(429);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('RUT inexistente → 202 { ok: true }, sin escribir ni enviar', async () => {
    const { db, updates } = makeDb({ selects: [[]] });
    const { sender } = buzon();
    const r = await pedir(app({ db, sender }));
    expect(r).toEqual({ status: 202, json: { ok: true } });
    expect(updates).toHaveLength(0);
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('invitación pendiente → código nuevo, invitación reiniciada y correo de la empresa', async () => {
    const { db, updates } = makeDb({ selects: [[cuentaProvisoria()], [invitacion()]] });
    const { sender, enviados } = buzon();
    const r = await pedir(app({ db, sender }));
    expect(r).toEqual({ status: 202, json: { ok: true } });

    const cuenta = updates.find((u) => 'activationPinHash' in u);
    expect(cuenta?.activacionVenceEn).toBeNull();
    expect(updates.some((u) => 'invitedAt' in u)).toBe(true);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.to).toBe('persona@empresa.cl');
    expect(enviados[0]?.text).toContain('Transportes Nuevos SpA');
    // El código no entra a ningún log.
    const codigo = enviados[0]?.text.match(/activación: (\d{6})/)?.[1] ?? '';
    expect(JSON.stringify(vi.mocked(logger.info).mock.calls)).not.toContain(codigo);
  });

  it('una invitación de otra empresa a una persona que ya existía no cuenta', async () => {
    const { db, updates } = makeDb({
      selects: [
        [cuentaProvisoria()],
        [invitacion({ creadaEn: new Date('2026-11-20T12:00:00Z') })],
        [],
      ],
    });
    const { sender } = buzon();
    const r = await pedir(app({ db, sender }));
    expect(r.status).toBe(202);
    expect(updates).toHaveLength(0);
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('cuenta sin correo real → misma respuesta y su código no se toca', async () => {
    const { db, updates } = makeDb({
      selects: [
        [cuentaProvisoria({ email: `pending-rut-${RUT}@boosterchile.invalid` })],
        [invitacion()],
      ],
    });
    const { sender } = buzon();
    const r = await pedir(app({ db, sender }));
    expect(r).toEqual({ status: 202, json: { ok: true } });
    expect(updates).toHaveLength(0);
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('se activó entre la lectura y la escritura → misma respuesta, sin correo', async () => {
    const { db } = makeDb({
      selects: [[cuentaProvisoria()], [invitacion()]],
      filasActualizadas: [],
    });
    const { sender } = buzon();
    const r = await pedir(app({ db, sender }));
    expect(r).toEqual({ status: 202, json: { ok: true } });
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('cuenta suspendida o ya activada → misma respuesta, sin leer invitaciones', async () => {
    for (const cuenta of [
      cuentaProvisoria({ status: 'suspendido' }),
      cuentaProvisoria({ firebaseUid: 'fb-real', claveNumericaHash: 'h' }),
    ]) {
      const { db, updates } = makeDb({ selects: [[cuenta]] });
      const { sender } = buzon();
      const r = await pedir(app({ db, sender }));
      expect(r).toEqual({ status: 202, json: { ok: true } });
      expect(db.select).toHaveBeenCalledTimes(1);
      expect(updates).toHaveLength(0);
    }
  });

  it('conductor → WhatsApp sin el PIN y correo con el PIN', async () => {
    const { db } = makeDb({
      selects: [
        [cuentaProvisoria()],
        [],
        [{ creadoEn: new Date('2026-11-01T12:00:00Z'), empresa: 'Transportes Nuevos SpA' }],
      ],
    });
    const { sender, enviados } = buzon();
    const whatsapp = { sendContent: vi.fn(async () => ({ sid: 'wa-1' })) };
    const r = await pedir(app({ db, sender, whatsappClient: whatsapp }));
    expect(r.status).toBe(202);
    expect(whatsapp.sendContent).toHaveBeenCalledTimes(1);
    const variables = JSON.stringify(whatsapp.sendContent.mock.calls);
    expect(enviados[0]?.subject).toBe('Activa tu cuenta de conductor en Booster');
    const pin = enviados[0]?.text.match(/PIN de activación: (\d{6})/)?.[1] ?? 'sin-pin';
    expect(variables).not.toContain(pin);
  });

  it('una cuenta que gestiona Booster no recibe código como conductor', async () => {
    const { db, updates } = makeDb({ selects: [[cuentaProvisoria()], []] });
    const { sender } = buzon();
    const r = await pedir(app({ db, sender, platformAdminEmails: ['persona@empresa.cl'] }));
    expect(r.status).toBe(202);
    expect(db.select).toHaveBeenCalledTimes(2);
    expect(updates).toHaveLength(0);
  });

  it('personal de Booster con el alta del panel vigente → código con vencimiento del panel', async () => {
    const { db, updates } = makeDb({
      selects: [
        [
          cuentaProvisoria({
            isPlatformAdmin: true,
            activacionVenceEn: new Date(Date.now() + 2 * DIA),
          }),
        ],
      ],
    });
    const { sender, enviados } = buzon();
    const r = await pedir(app({ db, sender }));
    expect(r.status).toBe(202);
    const venceEn = updates.find((u) => 'activationPinHash' in u)?.activacionVenceEn;
    expect(venceEn).toBeInstanceOf(Date);
    expect((venceEn as Date).getTime()).toBeGreaterThan(Date.now() + 6 * DIA);
    expect(enviados[0]?.subject).toBe('Activa tu acceso al panel de Booster');
  });

  it('personal de Booster con el alta vencida → nada que emitir', async () => {
    const { db, updates } = makeDb({
      selects: [
        [
          cuentaProvisoria({
            isPlatformAdmin: true,
            activacionVenceEn: new Date(Date.now() - DIA),
          }),
        ],
      ],
    });
    const { sender } = buzon();
    const r = await pedir(app({ db, sender }));
    expect(r).toEqual({ status: 202, json: { ok: true } });
    expect(updates).toHaveLength(0);
  });

  it('base caída → 503, registrada en el log', async () => {
    const { db } = makeDb({ selects: [], error: new Error('connection refused') });
    const { sender } = buzon();
    const r = await pedir(app({ db, sender }));
    expect(r.status).toBe(503);
    expect(r.json.code).toBe('service_unavailable');
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('la respuesta espera el piso también cuando no hay nada que emitir', async () => {
    const { db } = makeDb({ selects: [[]] });
    const { sender } = buzon();
    const inicio = performance.now();
    const r = await pedir(app({ db, sender, pisoRespuestaMs: 60 }));
    expect(r.status).toBe(202);
    expect(performance.now() - inicio).toBeGreaterThanOrEqual(55);
  });
});
