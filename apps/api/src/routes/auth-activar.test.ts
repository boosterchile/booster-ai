import type { Logger } from '@booster-ai/logger';
import { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { Auth } from 'firebase-admin/auth';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashActivationPin, verifyActivationPin } from '../services/activation-pin.js';
import { createAuthActivarRoutes } from './auth-activar.js';

// SC11 (`.specs/acceso-panel-plataforma`): se observa cuántas veces se
// verifica un código, sin cambiar el resultado.
vi.mock('../services/activation-pin.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/activation-pin.js')>();
  return { ...real, verifyActivationPin: vi.fn(real.verifyActivationPin) };
});

/**
 * equipo-de-la-empresa Fase A — `POST /auth/activar`.
 *
 * La persona que la empresa dio de alta prueba identidad con el código que le
 * entregaron y, en el mismo acto, **elige su clave**. Ese es el punto: el
 * código sirve una vez y no queda como contraseña, a diferencia del flujo de
 * conductores (`auth-driver.ts:151`), donde el PIN del admin termina siendo la
 * credencial permanente de la persona.
 *
 * Respuestas sin oráculo: RUT inexistente, código incorrecto, cuenta ya
 * activada y código vencido colapsan en la MISMA respuesta, para no revelar
 * qué RUTs existen ni en qué estado están.
 */

const RUT = '8601693-1';
const CODIGO = '135790';
const CLAVE = '482915';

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

interface DbOpts {
  /** Fila de `usuarios` que devuelve el lookup por RUT. */
  user?: Record<string, unknown> | null;
  /** Membresía pendiente asociada. */
  membresia?: Record<string, unknown> | null;
  /**
   * Filas que devuelve el UPDATE condicional de la cuenta. Vacío = el código
   * ya no era el verificado cuando llegó la escritura.
   */
  filasActualizadas?: unknown[];
  /**
   * Filas de los selects que siguen al de la membresía. Con una cuenta del
   * proveedor ya existente son los de SC5: otra fila de `usuarios` con ese uid
   * y una solicitud con ese uid.
   */
  filasDespues?: unknown[][];
}

function makeDb(opts: DbOpts = {}) {
  const user =
    opts.user === undefined
      ? {
          id: 'user-1',
          rut: RUT,
          email: 'gobe00@gmail.com',
          fullName: 'Gabriel Barros',
          firebaseUid: `pending-rut:${RUT}`,
          activationPinHash: hashActivationPin(CODIGO),
          status: 'pendiente_verificacion',
        }
      : opts.user;

  const membresia =
    opts.membresia === undefined
      ? {
          id: 'membresia-1',
          empresaId: 'empresa-1',
          status: 'pendiente_invitacion',
          // invitada hace 2 días: el código vive 7
          invitedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
        }
      : opts.membresia;

  const cola: unknown[][] = [
    user ? [user] : [],
    membresia ? [membresia] : [],
    ...(opts.filasDespues ?? []),
  ];
  const userUpdates: Record<string, unknown>[] = [];
  const membresiaUpdates: Record<string, unknown>[] = [];
  /** Predicado de cada UPDATE de `usuarios`, en orden. */
  const userWheres: unknown[] = [];

  const select = vi.fn(() => ({
    from: vi.fn(() => ({
      where: vi.fn(() => {
        const limit = vi.fn(async () => cola.shift() ?? []);
        return { limit, orderBy: vi.fn(() => ({ limit })) };
      }),
    })),
  }));

  const update = vi.fn((table: unknown) => ({
    set: vi.fn((v: Record<string, unknown>) => {
      // La membresía se distingue por los campos que toca.
      const esMembresia = 'status' in v && ('joinedAt' in v || v.status === 'activa');
      if (esMembresia) {
        membresiaUpdates.push(v);
      } else {
        userUpdates.push(v);
      }
      const filas = esMembresia ? [] : (opts.filasActualizadas ?? [{ id: 'user-1' }]);
      // `where` se puede esperar directo o seguir con `returning()`.
      return {
        where: vi.fn((predicado: unknown) => {
          if (!esMembresia) {
            userWheres.push(predicado);
          }
          return Object.assign(Promise.resolve(undefined), {
            returning: vi.fn(async () => filas),
          });
        }),
      };
    }),
    _t: table,
  }));

  const tx = { select, update };
  return {
    db: {
      select,
      update,
      transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    } as never,
    select,
    userUpdates,
    membresiaUpdates,
    userWheres,
  };
}

function makeAuth(opts: { existente?: Record<string, unknown> } = {}) {
  const createUser = vi.fn(async (_props: Record<string, unknown>) => ({ uid: 'fb-nuevo' }));
  const createCustomToken = vi.fn(async (_uid: string, _claims?: unknown) => 'ct-activacion');
  const getUserByEmail = vi.fn(async () => opts.existente ?? null);
  const revokeRefreshTokens = vi.fn(async (_uid: string) => undefined);
  return {
    auth: { createUser, createCustomToken, getUserByEmail, revokeRefreshTokens } as unknown as Auth,
    spies: { createUser, createCustomToken, revokeRefreshTokens },
  };
}

const sinLimite: MiddlewareHandler = async (_c, next) => {
  await next();
};

function buildApp(
  db: ReturnType<typeof makeDb>['db'],
  auth: Auth,
  rateLimitPerRut: MiddlewareHandler = sinLimite,
) {
  const app = new Hono();
  app.route(
    '/',
    createAuthActivarRoutes({
      db,
      logger: noopLogger,
      firebaseAuth: auth,
      rateLimitPerRut,
    }),
  );
  return app;
}

function activar(app: Hono, body: Record<string, unknown> = {}) {
  return app.request('/activar', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ rut: RUT, codigo: CODIGO, clave_numerica: CLAVE, ...body }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /auth/activar', () => {
  it('activa la cuenta y devuelve sesión', async () => {
    const d = makeDb();
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(200);
    const json = (await res.json()) as { custom_token: string };
    expect(json.custom_token).toBe('ct-activacion');
    expect(a.spies.createCustomToken).toHaveBeenCalledWith('fb-nuevo', expect.any(Object));
  });

  it('guarda la clave que eligió la persona, hasheada, y borra el código', async () => {
    const d = makeDb();
    const a = makeAuth();
    await activar(buildApp(d.db, a.auth));

    const u = d.userUpdates[0] as Record<string, unknown>;
    expect(u.claveNumericaHash).toBeDefined();
    expect(u.claveNumericaHash).not.toBe(CLAVE);
    expect(JSON.stringify(u)).not.toContain(CLAVE);
    // El código es de un solo uso: se limpia al consumirlo.
    expect(u.activationPinHash).toBeNull();
    expect(u.status).toBe('activo');
  });

  it('registra el último ingreso: la activación abre sesión sin pasar por login-rut', async () => {
    const d = makeDb();
    const a = makeAuth();
    const antes = Date.now();
    await activar(buildApp(d.db, a.auth));

    const u = d.userUpdates[0] as Record<string, unknown>;
    expect(u.lastLoginAt).toBeInstanceOf(Date);
    expect((u.lastLoginAt as Date).getTime()).toBeGreaterThanOrEqual(antes);
    expect((u.lastLoginAt as Date).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('NO toca el email real de la persona', async () => {
    const d = makeDb();
    const a = makeAuth();
    await activar(buildApp(d.db, a.auth));

    // Este es el defecto de `auth-driver.ts:173`, que pisa el email con un
    // sintético y deja a la persona sin canal con la plataforma.
    const u = d.userUpdates[0] as Record<string, unknown>;
    expect(u.email).toBeUndefined();
  });

  it('la membresía pasa a activa', async () => {
    const d = makeDb();
    const a = makeAuth();
    await activar(buildApp(d.db, a.auth));

    const m = d.membresiaUpdates[0] as Record<string, unknown>;
    expect(m.status).toBe('activa');
    expect(m.joinedAt).toBeInstanceOf(Date);
  });

  it('el código NO queda como contraseña de Firebase', async () => {
    const d = makeDb();
    const a = makeAuth();
    await activar(buildApp(d.db, a.auth));

    const args = a.spies.createUser.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(JSON.stringify(args ?? {})).not.toContain(CODIGO);
    expect(JSON.stringify(args ?? {})).not.toContain(CLAVE);
  });

  it('código incorrecto → 401 genérico', async () => {
    const d = makeDb();
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth), { codigo: '999999' });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: 'invalid_credentials',
      code: 'invalid_credentials',
    });
    expect(a.spies.createUser).not.toHaveBeenCalled();
  });

  it('RUT inexistente → la MISMA respuesta que código incorrecto (sin oráculo)', async () => {
    const d = makeDb({ user: null });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: 'invalid_credentials',
      code: 'invalid_credentials',
    });
  });

  it('código válido sobre una cuenta ya viva no reescribe la clave', async () => {
    const d = makeDb({
      user: {
        id: 'user-1',
        rut: RUT,
        email: 'gobe00@gmail.com',
        fullName: 'Gabriel Barros',
        firebaseUid: 'fb-real',
        activationPinHash: hashActivationPin(CODIGO),
        claveNumericaHash: 'hash-clave-previa',
        status: 'activo',
      },
    });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: 'invalid_credentials',
      code: 'invalid_credentials',
    });
    expect(d.userUpdates).toEqual([]);
    expect(d.membresiaUpdates).toEqual([]);
    expect(a.spies.createUser).not.toHaveBeenCalled();
    expect(a.spies.createCustomToken).not.toHaveBeenCalled();
  });

  it('cuenta ya activada (sin código pendiente) → misma respuesta', async () => {
    const d = makeDb({
      user: {
        id: 'user-1',
        rut: RUT,
        email: 'gobe00@gmail.com',
        firebaseUid: 'fb-real',
        activationPinHash: null,
        status: 'activo',
      },
    });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(401);
    expect(a.spies.createUser).not.toHaveBeenCalled();
  });

  it('código vencido (más de 7 días) → misma respuesta', async () => {
    const d = makeDb({
      membresia: {
        id: 'membresia-1',
        empresaId: 'empresa-1',
        status: 'pendiente_invitacion',
        invitedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
      },
    });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(401);
    expect(a.spies.createUser).not.toHaveBeenCalled();
  });

  it('rechaza una clave que no sea de 6 dígitos', async () => {
    const d = makeDb();
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth), { clave_numerica: '123' });
    expect(res.status).toBe(400);
  });

  it('si el código cambió entre la verificación y la escritura → 401 genérica, sin membresías ni sesión', async () => {
    const d = makeDb({ filasActualizadas: [] });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: 'invalid_credentials',
      code: 'invalid_credentials',
    });
    expect(d.membresiaUpdates).toEqual([]);
    expect(a.spies.createCustomToken).not.toHaveBeenCalled();
  });
});

describe('POST /auth/activar — límite de intentos por RUT', () => {
  it('el límite por RUT corre antes de leer la base', async () => {
    const d = makeDb();
    const a = makeAuth();
    const limite: MiddlewareHandler = async (c) =>
      c.json({ error: 'too_many_attempts', code: 'too_many_attempts' }, 429);

    const res = await activar(buildApp(d.db, a.auth, limite));

    expect(res.status).toBe(429);
    expect(d.select).not.toHaveBeenCalled();
    expect(d.userUpdates).toEqual([]);
    expect(a.spies.createUser).not.toHaveBeenCalled();
  });

  it('con intentos disponibles, el límite deja pasar y la activación sigue igual', async () => {
    const d = makeDb();
    const a = makeAuth();
    const paso = vi.fn();
    const limite: MiddlewareHandler = async (_c, next) => {
      paso();
      await next();
    };

    const res = await activar(buildApp(d.db, a.auth, limite));

    expect(paso).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(200);
  });
});

/**
 * SC6 de `.specs/alta-personal-booster/spec.md` — la persona del personal de
 * Booster no tiene invitación a una empresa: el plazo de su código vive en
 * `usuarios.activacion_vence_en`. Activa solo si la cuenta está marcada como
 * personal y el código del panel sigue vigente; desde
 * `.specs/acceso-panel-plataforma` la lista de respaldo ya no es condición.
 * Una cuenta marcada activa solo con un código emitido desde el panel y
 * vigente, también cuando tiene invitaciones a empresas. Cualquier otra
 * combinación responde lo mismo que un código malo.
 */
describe('POST /auth/activar — personal de Booster (SC6)', () => {
  const CORREO_PERSONAL = 'ana.soto@boosterchile.com';
  const EN_TRES_DIAS = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

  function personal(overrides: Record<string, unknown> = {}) {
    return {
      id: 'user-personal',
      rut: RUT,
      email: CORREO_PERSONAL,
      fullName: 'Ana Soto',
      firebaseUid: `pending-rut:${RUT}`,
      activationPinHash: hashActivationPin(CODIGO),
      claveNumericaHash: null,
      isPlatformAdmin: true,
      activacionVenceEn: EN_TRES_DIAS,
      status: 'pendiente_verificacion',
      ...overrides,
    };
  }

  const RECHAZO = { error: 'invalid_credentials', code: 'invalid_credentials' };

  it('con las tres condiciones y sin invitación: activa, devuelve sesión y consume el código', async () => {
    const d = makeDb({ user: personal(), membresia: null });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; activated: boolean; custom_token: string };
    expect(json).toEqual({ ok: true, activated: true, custom_token: 'ct-activacion' });
    expect(a.spies.createUser).toHaveBeenCalledTimes(1);
    expect(a.spies.createCustomToken).toHaveBeenCalledWith('fb-nuevo', expect.any(Object));

    const u = d.userUpdates[0] as Record<string, unknown>;
    expect(u.firebaseUid).toBe('fb-nuevo');
    expect(u.status).toBe('activo');
    expect(typeof u.claveNumericaHash).toBe('string');
    expect(u.claveNumericaHash).not.toBe(CLAVE);
    expect(JSON.stringify(u)).not.toContain(CLAVE);
    expect(u.activationPinHash).toBeNull();
    expect(u.activacionVenceEn).toBeNull();
    expect(u.email).toBeUndefined();
    // No hay empresa de por medio: no se toca ninguna membresía.
    expect(d.membresiaUpdates).toEqual([]);
  });

  // `.specs/acceso-panel-plataforma` SC6: la marca y el código del panel
  // bastan; la lista de respaldo ya no es condición para activar.
  it('cuenta marcada sin invitación cuyo correo no está en la lista de respaldo: activa con el código del panel vigente', async () => {
    const d = makeDb({
      user: personal({ email: 'otra.persona@boosterchile.com' }),
      membresia: null,
    });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(200);
    expect(((await res.json()) as { custom_token: string }).custom_token).toBe('ct-activacion');
    const u = d.userUpdates[0] as Record<string, unknown>;
    expect(u.status).toBe('activo');
    expect(u.activationPinHash).toBeNull();
    expect(u.activacionVenceEn).toBeNull();
    expect(d.membresiaUpdates).toEqual([]);
  });

  it.each([
    ['la cuenta no está marcada como personal', { isPlatformAdmin: false }],
    ['el código venció', { activacionVenceEn: new Date(Date.now() - 60 * 1000) }],
    ['activacion_vence_en es NULL', { activacionVenceEn: null }],
  ])('%s → la misma 401 genérica, sin escrituras', async (_caso, overrides) => {
    const d = makeDb({ user: personal(overrides), membresia: null });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(RECHAZO);
    expect(d.userUpdates).toEqual([]);
    expect(d.membresiaUpdates).toEqual([]);
    expect(a.spies.createUser).not.toHaveBeenCalled();
    expect(a.spies.createCustomToken).not.toHaveBeenCalled();
  });

  it('código incorrecto con las tres condiciones → 401 genérica, sin escrituras', async () => {
    const d = makeDb({ user: personal(), membresia: null });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth), { codigo: '999999' });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(RECHAZO);
    expect(d.userUpdates).toEqual([]);
  });

  it('cuenta del personal ya activa → 401 genérica: la clave no se reescribe', async () => {
    const d = makeDb({
      user: personal({ firebaseUid: 'fb-real', claveNumericaHash: 'hash-previo' }),
      membresia: null,
    });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(401);
    expect(d.userUpdates).toEqual([]);
    expect(a.spies.createUser).not.toHaveBeenCalled();
  });

  it('si además tiene una invitación vigente a empresa, la membresía se activa igual que hoy', async () => {
    const d = makeDb({ user: personal() });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(200);
    const m = d.membresiaUpdates[0] as Record<string, unknown>;
    expect(m.status).toBe('activa');
    expect(m.joinedAt).toBeInstanceOf(Date);
    const u = d.userUpdates[0] as Record<string, unknown>;
    expect(u.activationPinHash).toBeNull();
    expect(u.activacionVenceEn).toBeNull();
  });

  // La consulta trae solo la primera membresía (la invitación original). Si ya
  // no está pendiente o venció, no cuenta como invitación: queda el camino del
  // personal, que no toca membresías.
  const PRIMERA_NO_VIGENTE = [
    [
      'la primera membresía ya no está pendiente',
      { status: 'removida', invitedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) },
    ],
    [
      'la invitación original venció',
      { status: 'pendiente_invitacion', invitedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) },
    ],
  ] as const;

  it.each(PRIMERA_NO_VIGENTE)(
    'cuenta marcada con el código del panel vigente y %s: activa la cuenta sin tocar membresías',
    async (_caso, primera) => {
      const d = makeDb({
        user: personal(),
        membresia: { id: 'membresia-1', empresaId: 'empresa-1', ...primera },
      });
      const a = makeAuth();
      const res = await activar(buildApp(d.db, a.auth));

      expect(res.status).toBe(200);
      expect(((await res.json()) as { custom_token: string }).custom_token).toBe('ct-activacion');
      const u = d.userUpdates[0] as Record<string, unknown>;
      expect(u.status).toBe('activo');
      expect(u.activationPinHash).toBeNull();
      expect(u.activacionVenceEn).toBeNull();
      expect(d.membresiaUpdates).toEqual([]);
      expect(noopLogger.info).toHaveBeenCalledWith(
        { event_type: 'personal_booster.activacion', userId: 'user-personal' },
        'auth-activar: personal de Booster activado con clave propia',
      );
    },
  );

  it.each([
    ['activacion_vence_en es NULL', { activacionVenceEn: null }],
    ['el código del panel venció', { activacionVenceEn: new Date(Date.now() - 60 * 1000) }],
  ])(
    'cuenta marcada con invitación vigente y %s → la misma 401 genérica, sin escrituras',
    async (_caso, overrides) => {
      const d = makeDb({ user: personal(overrides) });
      const a = makeAuth();
      const res = await activar(buildApp(d.db, a.auth));

      expect(res.status).toBe(401);
      expect(await res.json()).toEqual(RECHAZO);
      expect(d.userUpdates).toEqual([]);
      expect(d.membresiaUpdates).toEqual([]);
      expect(a.spies.createUser).not.toHaveBeenCalled();
      expect(a.spies.createCustomToken).not.toHaveBeenCalled();
    },
  );

  it('cuenta marcada con invitación vigente y código del panel vigente: activa la cuenta y la membresía aunque la lista no la nombre', async () => {
    const d = makeDb({ user: personal() });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(200);
    expect(((await res.json()) as { custom_token: string }).custom_token).toBe('ct-activacion');
    const u = d.userUpdates[0] as Record<string, unknown>;
    expect(u.status).toBe('activo');
    expect(u.activationPinHash).toBeNull();
    expect(u.activacionVenceEn).toBeNull();
    expect((d.membresiaUpdates[0] as Record<string, unknown>).status).toBe('activa');
  });

  it('invitación vigente a empresa sin ser personal: activa como hoy aunque la lista no la nombre', async () => {
    const d = makeDb({ user: personal({ isPlatformAdmin: false, activacionVenceEn: null }) });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(200);
    expect((d.membresiaUpdates[0] as Record<string, unknown>).status).toBe('activa');
  });

  it('sin marca, con invitación vigente y un vencimiento del panel ya pasado: activa como hoy', async () => {
    const d = makeDb({
      user: personal({
        isPlatformAdmin: false,
        activacionVenceEn: new Date(Date.now() - 60 * 1000),
      }),
    });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(200);
    expect((d.membresiaUpdates[0] as Record<string, unknown>).status).toBe('activa');
  });

  it('personal: si el código cambió antes de escribir → 401 genérica y sin sesión', async () => {
    const d = makeDb({ user: personal(), membresia: null, filasActualizadas: [] });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(RECHAZO);
    expect(a.spies.createCustomToken).not.toHaveBeenCalled();
  });

  it('Firebase caído al activar al personal → 503 y nada escrito', async () => {
    const d = makeDb({ user: personal(), membresia: null });
    const a = makeAuth();
    a.spies.createUser.mockRejectedValueOnce(new Error('firebase down'));
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(503);
    expect(d.userUpdates).toEqual([]);
  });
});

describe('POST /auth/activar — estado de la cuenta (acceso-panel-plataforma SC10)', () => {
  const RECHAZO = { error: 'invalid_credentials', code: 'invalid_credentials' };

  it.each(['suspendido', 'eliminado'])(
    'invitado de empresa con la cuenta %s y el código correcto → la misma 401 genérica, sin escrituras',
    async (status) => {
      const d = makeDb({
        user: {
          id: 'user-1',
          rut: RUT,
          email: 'gobe00@gmail.com',
          fullName: 'Gabriel Barros',
          firebaseUid: `pending-rut:${RUT}`,
          activationPinHash: hashActivationPin(CODIGO),
          claveNumericaHash: null,
          isPlatformAdmin: false,
          activacionVenceEn: null,
          status,
        },
      });
      const a = makeAuth();
      const res = await activar(buildApp(d.db, a.auth));

      expect(res.status).toBe(401);
      expect(await res.json()).toEqual(RECHAZO);
      expect(d.userUpdates).toEqual([]);
      expect(d.membresiaUpdates).toEqual([]);
      expect(a.spies.createUser).not.toHaveBeenCalled();
      expect(a.spies.createCustomToken).not.toHaveBeenCalled();
    },
  );

  it.each(['suspendido', 'eliminado'])(
    'cuenta del personal %s con el código del panel vigente → la misma 401 genérica, sin escrituras',
    async (status) => {
      const d = makeDb({
        user: {
          id: 'user-personal',
          rut: RUT,
          email: 'ana.soto@boosterchile.com',
          fullName: 'Ana Soto',
          firebaseUid: `pending-rut:${RUT}`,
          activationPinHash: hashActivationPin(CODIGO),
          claveNumericaHash: null,
          isPlatformAdmin: true,
          activacionVenceEn: new Date(Date.now() + 24 * 60 * 60 * 1000),
          status,
        },
        membresia: null,
      });
      const a = makeAuth();
      const res = await activar(buildApp(d.db, a.auth));

      expect(res.status).toBe(401);
      expect(await res.json()).toEqual(RECHAZO);
      expect(d.userUpdates).toEqual([]);
      expect(a.spies.createUser).not.toHaveBeenCalled();
    },
  );

  it('el UPDATE exige que la cuenta no esté suspendida ni eliminada', async () => {
    const d = makeDb();
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(200);
    const predicado = d.userWheres[0];
    if (!(predicado instanceof SQL)) {
      throw new Error('la activación no pasó un predicado SQL al UPDATE');
    }
    const consulta = new PgDialect().sqlToQuery(predicado);
    expect(consulta.sql).toContain('"usuarios"."estado" not in');
    expect(consulta.params).toEqual(expect.arrayContaining(['suspendido', 'eliminado']));
  });
});

describe('POST /auth/activar — tiempo de respuesta parejo (acceso-panel-plataforma SC11)', () => {
  it('RUT inexistente: el código se verifica igual, contra un hash de relleno', async () => {
    const d = makeDb({ user: null });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(401);
    expect(vi.mocked(verifyActivationPin)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(verifyActivationPin).mock.calls[0]?.[0]).toBe(CODIGO);
  });

  it('cuenta sin código pendiente: el código se verifica igual, contra un hash de relleno', async () => {
    const d = makeDb({
      user: {
        id: 'user-1',
        rut: RUT,
        email: 'gobe00@gmail.com',
        firebaseUid: 'fb-real',
        activationPinHash: null,
        status: 'activo',
      },
    });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(401);
    expect(vi.mocked(verifyActivationPin)).toHaveBeenCalledTimes(1);
  });

  it('el hash de relleno no acepta ningún código: la respuesta es la 401 genérica', async () => {
    const d = makeDb({ user: null });
    const a = makeAuth();
    const res = await activar(buildApp(d.db, a.auth));

    expect(vi.mocked(verifyActivationPin).mock.results[0]?.value).toBe(false);
    expect(await res.json()).toEqual({ error: 'invalid_credentials', code: 'invalid_credentials' });
  });
});

/**
 * `.specs/correos-solicitudes-panel` SC5: la cuenta del proveedor que ya
 * existe con el correo sintético se reutiliza solo si está libre: la cuenta
 * que se activa tiene todavía un uid provisorio. Si no, la misma 503 de una falla del proveedor, sin escribir la
 * cuenta ni sesión.
 */
describe('POST /auth/activar — cuenta del proveedor que ya existe (correos-solicitudes-panel SC5)', () => {
  it('una cuenta libre se reutiliza', async () => {
    const d = makeDb({ filasDespues: [[], []] });
    const a = makeAuth({ existente: { uid: 'fb-libre', providerData: [] } });

    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(200);
    expect(a.spies.createUser).not.toHaveBeenCalled();
    expect(a.spies.createCustomToken).toHaveBeenCalledWith('fb-libre', expect.any(Object));
    expect(d.userUpdates[0]?.firebaseUid).toBe('fb-libre');
    expect(a.spies.revokeRefreshTokens).toHaveBeenCalledWith('fb-libre');
  });

  it('si revocar las sesiones de la cuenta libre falla → 503, sin escribir ni sesión', async () => {
    const d = makeDb({ filasDespues: [[], []] });
    const a = makeAuth({ existente: { uid: 'fb-libre', providerData: [] } });
    a.spies.revokeRefreshTokens.mockRejectedValueOnce(new Error('quota'));

    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'service_unavailable', code: 'firebase_error' });
    expect(d.userUpdates).toHaveLength(0);
    expect(a.spies.createCustomToken).not.toHaveBeenCalled();
  });

  it.each([
    ['con un proveedor propio', { uid: 'fb-x', providerData: [{ providerId: 'password' }] }, []],
    ['con el uid de otra fila de usuarios', { uid: 'fb-x', providerData: [] }, [[{ id: 'otro' }]]],
    ['con el uid de una solicitud', { uid: 'fb-x', providerData: [] }, [[], [{ id: 'sol-1' }]]],
    ['con una forma que no se reconoce', { uid: 'fb-x' }, []],
  ])('%s → 503, sin escribir ni sesión', async (_caso, existente, filasDespues) => {
    const d = makeDb({ filasDespues });
    const a = makeAuth({ existente });

    const res = await activar(buildApp(d.db, a.auth));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'service_unavailable', code: 'firebase_error' });
    expect(d.userUpdates).toHaveLength(0);
    expect(d.membresiaUpdates).toHaveLength(0);
    expect(a.spies.createUser).not.toHaveBeenCalled();
    expect(a.spies.createCustomToken).not.toHaveBeenCalled();
  });
});
