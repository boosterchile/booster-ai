import { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { Auth } from 'firebase-admin/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { users } from '../db/schema.js';
import { hashOnboardingToken, verifyOnboardingToken } from './onboarding-token.js';
import { approveSignupRequest, submitSignupRequest } from './signup-request.js';

/**
 * T1.3 (onboarding-flow-redesign) — `approveSignupRequest` gateado.
 *   - Sin `adminProvisionedOnboarding` (flag OFF): comportamiento viejo
 *     (precrea `users` + UPDATE), sin token.
 *   - Con `adminProvisionedOnboarding` (flag ON): emite token one-shot, persiste
 *     `token_hash`/`expira_en`/`firebase_uid`, NO precrea `users`, pasa el token
 *     al notify. Conserva `already_processed` (race).
 */

const noop = (): void => undefined;
const noopLogger = {
  trace: noop,
  debug: noop,
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: noop,
  child: () => noopLogger,
} as never;

const SECRET = 'a-test-signing-secret-with-enough-bytes-xx'; // >= 32 bytes
const SID = '11111111-1111-4111-8111-111111111111';
const FB_UID = 'fb-new-uid';
const REQUEST = {
  id: SID,
  email: 'nuevo@empresa.cl',
  nombreCompleto: 'Nueva Persona',
  estado: 'pendiente_aprobacion' as const,
};
const ADMIN_PROVISIONED = { signingSecret: SECRET, ttlMs: 72 * 60 * 60 * 1000 };

function makeAuth(uid = FB_UID): Auth {
  return { createUser: vi.fn(async () => ({ uid })) } as unknown as Auth;
}
/** Auth con `generatePasswordResetLink` funcional (T2.0). */
function makeAuthWithResetLink(link: string, uid = FB_UID) {
  return {
    createUser: vi.fn(async () => ({ uid })),
    generatePasswordResetLink: vi.fn(async () => link),
  } as unknown as Auth & { generatePasswordResetLink: ReturnType<typeof vi.fn> };
}

/** Auth cuyo `generatePasswordResetLink` falla (T2.0 — degradación). */
function makeAuthWithResetLinkThrowing(uid = FB_UID) {
  return {
    createUser: vi.fn(async () => ({ uid })),
    generatePasswordResetLink: vi.fn(async () => {
      throw new Error('firebase: quota exceeded');
    }),
  } as unknown as Auth & { generatePasswordResetLink: ReturnType<typeof vi.fn> };
}

function makeAuthThrowing(code: string): Auth {
  return {
    createUser: vi.fn(async () => {
      // Firebase Admin lanza Error con `.code` (p.ej. auth/email-already-exists).
      const err = new Error(`firebase: ${code}`) as Error & { code: string };
      err.code = code;
      throw err;
    }),
  } as unknown as Auth;
}

function makeNotifier() {
  return {
    notifyAdminsOfNewRequest: vi.fn(async (_o: unknown) => ({ enviados: 0 })),
    notifyUserOfApproval: vi.fn(async (_o: { onboardingToken?: string; [k: string]: unknown }) => ({
      enviado: true,
    })),
    notifyUserOfRejection: vi.fn(async (_o: unknown) => undefined),
  };
}

interface DbOpts {
  requestRow?: typeof REQUEST | undefined;
  updateRows?: unknown[]; // admin-provisioned UPDATE returning
  /** Filas de `usuarios` que devuelve la búsqueda de una cuenta por correo. */
  cuentasConCorreo?: unknown[];
}

function makeDb(opts: DbOpts = {}) {
  const requestRow = 'requestRow' in opts ? opts.requestRow : REQUEST;
  const capturedSets: Record<string, unknown>[] = [];
  const insertCalls: unknown[] = [];

  // Predicados de la búsqueda de una cuenta por correo (tabla `usuarios`).
  const predicadosCuenta: unknown[] = [];
  const select = vi.fn(() => ({
    from: vi.fn((tabla: unknown) => ({
      where: vi.fn((predicado: unknown) => {
        if (tabla === users) {
          predicadosCuenta.push(predicado);
          return { limit: vi.fn(async () => opts.cuentasConCorreo ?? []) };
        }
        return { limit: vi.fn(async () => (requestRow ? [requestRow] : [])) };
      }),
    })),
  }));

  // UPDATE top-level (camino admin-provisioned).
  const update = vi.fn(() => ({
    set: vi.fn((vals: Record<string, unknown>) => {
      capturedSets.push(vals);
      return {
        where: vi.fn(() => ({
          returning: vi.fn(async () => opts.updateRows ?? [{ id: SID }]),
        })),
      };
    }),
  }));

  // Transacción (camino viejo flag OFF): INSERT users + UPDATE.
  const tx = {
    insert: vi.fn((table: unknown) => {
      insertCalls.push(table);
      return { values: vi.fn(() => ({ returning: vi.fn(async () => [{ id: 'user-uuid' }]) })) };
    }),
    update: vi.fn(() => ({
      set: vi.fn((vals: Record<string, unknown>) => {
        capturedSets.push(vals);
        return { where: vi.fn(() => ({ returning: vi.fn(async () => [{ id: SID }]) })) };
      }),
    })),
  };
  const transaction = vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

  return {
    db: { select, update, transaction } as never,
    capturedSets,
    insertCalls,
    transaction,
    predicadosCuenta,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('approveSignupRequest — modo viejo (flag OFF)', () => {
  it('precrea users + UPDATE, sin token; userId set, onboardingToken undefined', async () => {
    const { db, insertCalls, transaction } = makeDb();
    const notifier = makeNotifier();
    const result = await approveSignupRequest(db, noopLogger, makeAuth(), notifier, {
      id: SID,
      approverEmail: 'admin@booster.cl',
      loginLinkUrl: 'https://app.boosterchile.com/login',
      correlationId: 'corr-1',
      platformAdminEmails: [],
    });
    expect(result).toEqual({
      outcome: 'approved',
      firebaseUid: FB_UID,
      userId: 'user-uuid',
      enlaceEnviado: true,
    });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(insertCalls.length).toBeGreaterThan(0); // precrea users
    const notifyArg = notifier.notifyUserOfApproval.mock.calls[0]?.[0];
    expect(notifyArg?.onboardingToken).toBeUndefined();
  });
});

describe('approveSignupRequest — modo admin-provisioned (flag ON)', () => {
  it('emite token válido, persiste token_hash/expira_en/firebase_uid, NO precrea users', async () => {
    const { db, capturedSets, insertCalls, transaction } = makeDb();
    const notifier = makeNotifier();
    const result = await approveSignupRequest(db, noopLogger, makeAuth(), notifier, {
      id: SID,
      approverEmail: 'admin@booster.cl',
      loginLinkUrl: 'https://app.boosterchile.com/onboarding',
      correlationId: 'corr-2',
      platformAdminEmails: [],
      adminProvisionedOnboarding: ADMIN_PROVISIONED,
    });

    // Resultado: approved, sin userId (no precreate), con token.
    expect(result.outcome).toBe('approved');
    if (result.outcome !== 'approved') {
      return;
    }
    expect(result.userId).toBeNull();
    expect(typeof result.onboardingToken).toBe('string');
    // W1.4 — el approve devuelve la expiración exacta del token emitido,
    // para que la route derive `onboarding_link_expires_at` sin recomputar
    // (coherencia con ONBOARDING_TOKEN_TTL_HOURS garantizada por construcción).
    expect(result.onboardingTokenExpiresAt).toBeInstanceOf(Date);

    // NO precrea users, NO usa transacción.
    expect(insertCalls.length).toBe(0);
    expect(transaction).not.toHaveBeenCalled();

    // El UPDATE persistió los campos del token.
    const set = capturedSets[0] as Record<string, unknown>;
    expect(set.estado).toBe('aprobado');
    expect(set.firebaseUid).toBe(FB_UID);
    expect(set.expiraEn).toBeInstanceOf(Date);
    expect(result.onboardingTokenExpiresAt?.getTime()).toBe((set.expiraEn as Date).getTime());
    expect(typeof set.tokenHash).toBe('string');
    // token_hash persistido == sha256 del token emitido (consistencia).
    expect(set.tokenHash).toBe(hashOnboardingToken(result.onboardingToken as string));

    // El token emitido VERIFICA contra el secreto y trae el sid correcto.
    const v = verifyOnboardingToken({ token: result.onboardingToken as string, secret: SECRET });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.solicitudId).toBe(SID);
    }

    // El token se pasó al notify (para entregar al usuario).
    const notifyArg = notifier.notifyUserOfApproval.mock.calls[0]?.[0];
    expect(notifyArg?.onboardingToken).toBe(result.onboardingToken);
  });

  it('race (UPDATE 0 rows) => already_processed, sin notify ni token', async () => {
    const { db } = makeDb({ updateRows: [] });
    const notifier = makeNotifier();
    const result = await approveSignupRequest(db, noopLogger, makeAuth(), notifier, {
      id: SID,
      approverEmail: 'admin@booster.cl',
      loginLinkUrl: 'https://app.boosterchile.com/onboarding',
      correlationId: 'corr-3',
      platformAdminEmails: [],
      adminProvisionedOnboarding: ADMIN_PROVISIONED,
    });
    expect(result).toEqual({ outcome: 'already_processed' });
    expect(notifier.notifyUserOfApproval).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// T2.0 — link de ACCESO junto al de onboarding
// ---------------------------------------------------------------------------
// El approve crea la cuenta Firebase sin contraseña y con emailVerified=false;
// sin un camino de acceso, el aprobado no puede autenticarse y, aunque lo
// lograra, el gate de `POST /empresas/onboarding-admin` lo rechaza con 403
// `email_not_verified`. Completar un password reset en Firebase marca el email
// como verificado, así que el link de reset ES el camino de acceso.
describe('approveSignupRequest — link de acceso (T2.0)', () => {
  it('emite accessLink junto al token de onboarding', async () => {
    const { db } = makeDb();
    const notifier = makeNotifier();
    const auth = makeAuthWithResetLink('https://app.boosterchile.com/__/auth/action?mode=reset');

    const result = await approveSignupRequest(db, noopLogger, auth, notifier, {
      id: SID,
      approverEmail: 'admin@booster.cl',
      loginLinkUrl: 'https://app.boosterchile.com/login',
      correlationId: 'corr-access-1',
      platformAdminEmails: [],
      adminProvisionedOnboarding: ADMIN_PROVISIONED,
    });

    expect(result.outcome).toBe('approved');
    if (result.outcome !== 'approved') {
      return;
    }
    expect(result.accessLink).toBe('https://app.boosterchile.com/__/auth/action?mode=reset');
    // Se generó para el email de la solicitud, no para otro.
    expect(auth.generatePasswordResetLink).toHaveBeenCalledWith(REQUEST.email);
  });

  it('degrada sin romper el approve si Firebase falla al generar el link', async () => {
    const { db } = makeDb();
    const notifier = makeNotifier();
    const auth = makeAuthWithResetLinkThrowing();

    const result = await approveSignupRequest(db, noopLogger, auth, notifier, {
      id: SID,
      approverEmail: 'admin@booster.cl',
      loginLinkUrl: 'https://app.boosterchile.com/login',
      correlationId: 'corr-access-2',
      platformAdminEmails: [],
      adminProvisionedOnboarding: ADMIN_PROVISIONED,
    });

    // El alta NO se pierde por un problema de correo/link: sigue aprobada y
    // con su token. El admin puede reenviar el reset desde el login.
    expect(result.outcome).toBe('approved');
    if (result.outcome !== 'approved') {
      return;
    }
    expect(typeof result.onboardingToken).toBe('string');
    expect(result.accessLink).toBeUndefined();
  });

  it('el link de acceso NUNCA se loguea en claro', async () => {
    const { db } = makeDb();
    const notifier = makeNotifier();
    const secretLink = 'https://app.boosterchile.com/__/auth/action?oobCode=SUPER-SECRETO';
    const logged: unknown[] = [];
    const capture = (obj: unknown, msg?: unknown): void => {
      logged.push(obj, msg);
    };
    const capturingLogger = {
      trace: noop,
      debug: noop,
      info: capture,
      warn: capture,
      error: capture,
      fatal: noop,
      child: () => capturingLogger,
    } as never;

    await approveSignupRequest(db, capturingLogger, makeAuthWithResetLink(secretLink), notifier, {
      id: SID,
      approverEmail: 'admin@booster.cl',
      loginLinkUrl: 'https://app.boosterchile.com/login',
      correlationId: 'corr-access-3',
      platformAdminEmails: [],
      adminProvisionedOnboarding: ADMIN_PROVISIONED,
    });

    expect(JSON.stringify(logged)).not.toContain('SUPER-SECRETO');
  });
});

describe('approveSignupRequest — casos previos preservados', () => {
  it('not_found cuando la solicitud no existe', async () => {
    const { db } = makeDb({ requestRow: undefined });
    const result = await approveSignupRequest(db, noopLogger, makeAuth(), makeNotifier(), {
      id: SID,
      approverEmail: 'admin@booster.cl',
      loginLinkUrl: 'x',
      correlationId: 'c',
      platformAdminEmails: [],
      adminProvisionedOnboarding: ADMIN_PROVISIONED,
    });
    expect(result).toEqual({ outcome: 'not_found' });
  });

  it('already_processed cuando estado != pendiente_aprobacion', async () => {
    const { db } = makeDb({ requestRow: { ...REQUEST, estado: 'aprobado' as never } });
    const result = await approveSignupRequest(db, noopLogger, makeAuth(), makeNotifier(), {
      id: SID,
      approverEmail: 'admin@booster.cl',
      loginLinkUrl: 'x',
      correlationId: 'c',
      platformAdminEmails: [],
      adminProvisionedOnboarding: ADMIN_PROVISIONED,
    });
    expect(result).toEqual({ outcome: 'already_processed' });
  });

  it('firebase_user_already_exists cuando createUser rechaza email-already-exists', async () => {
    const { db, transaction } = makeDb();
    const result = await approveSignupRequest(
      db,
      noopLogger,
      makeAuthThrowing('auth/email-already-exists'),
      makeNotifier(),
      {
        id: SID,
        approverEmail: 'admin@booster.cl',
        loginLinkUrl: 'x',
        correlationId: 'c',
        platformAdminEmails: [],
        adminProvisionedOnboarding: ADMIN_PROVISIONED,
      },
    );
    expect(result).toEqual({ outcome: 'firebase_user_already_exists' });
    expect(transaction).not.toHaveBeenCalled();
  });
});

/** Texto SQL y parámetros de un predicado de Drizzle. */
function consultaDe(predicado: unknown) {
  if (!(predicado instanceof SQL)) {
    throw new Error('la búsqueda de la cuenta por correo no recibió un predicado SQL');
  }
  return new PgDialect().sqlToQuery(predicado);
}

/**
 * `.specs/correos-solicitudes-panel` SC1 — la aprobación crea la cuenta del
 * proveedor de identidad solo si el correo de la solicitud está libre: ni en la
 * lista de respaldo ni en una cuenta existente, sin distinguir mayúsculas.
 */
describe('approveSignupRequest — el correo de la solicitud (correos-solicitudes-panel SC1)', () => {
  const LISTA = ['respaldo@boosterchile.com'];
  const MODOS = [
    ['con enlace de onboarding', ADMIN_PROVISIONED],
    ['sin enlace de onboarding', undefined],
  ] as const;

  it.each(MODOS)(
    'un correo de la lista, con mayúsculas y espacios, no crea la cuenta (%s)',
    async (_modo, provisioned) => {
      const { db, capturedSets, insertCalls, transaction, predicadosCuenta } = makeDb({
        requestRow: { ...REQUEST, email: ' Respaldo@BoosterChile.com ' },
      });
      const auth = makeAuthWithResetLink('https://app.boosterchile.com/__/auth/action?mode=reset');
      const notifier = makeNotifier();

      const result = await approveSignupRequest(db, noopLogger, auth, notifier, {
        id: SID,
        approverEmail: 'admin@booster.cl',
        loginLinkUrl: 'https://app.boosterchile.com/login',
        correlationId: 'corr-lista',
        platformAdminEmails: LISTA,
        ...(provisioned ? { adminProvisionedOnboarding: provisioned } : {}),
      });

      // La respuesta de un correo que ya tiene cuenta, con la solicitud
      // pendiente: sin cuenta del proveedor, sin enlace y sin escrituras.
      expect(result).toEqual({ outcome: 'firebase_user_already_exists' });
      expect(auth.createUser).not.toHaveBeenCalled();
      expect(auth.generatePasswordResetLink).not.toHaveBeenCalled();
      expect(capturedSets).toEqual([]);
      expect(insertCalls).toEqual([]);
      expect(transaction).not.toHaveBeenCalled();
      expect(notifier.notifyUserOfApproval).not.toHaveBeenCalled();
      // La misma búsqueda de cuenta que cualquier otro correo.
      expect(predicadosCuenta).toHaveLength(1);
    },
  );

  it.each(MODOS)(
    'un correo reservado de una cuenta por RUT no crea la cuenta (%s)',
    async (_modo, provisioned) => {
      const d = makeDb({
        requestRow: { ...REQUEST, email: 'users+123456785@boosterchile.invalid' },
      });
      const auth = makeAuthWithResetLink('https://app.boosterchile.com/__/auth/action?mode=reset');
      const notifier = makeNotifier();

      const result = await approveSignupRequest(d.db, noopLogger, auth, notifier, {
        id: SID,
        approverEmail: 'admin@booster.cl',
        loginLinkUrl: 'https://app.boosterchile.com/login',
        correlationId: 'corr-reservado',
        platformAdminEmails: LISTA,
        ...(provisioned ? { adminProvisionedOnboarding: provisioned } : {}),
      });

      expect(result).toEqual({ outcome: 'firebase_user_already_exists' });
      expect(auth.createUser).not.toHaveBeenCalled();
      expect(auth.generatePasswordResetLink).not.toHaveBeenCalled();
      expect(d.capturedSets).toEqual([]);
      expect(d.insertCalls).toEqual([]);
      expect(d.transaction).not.toHaveBeenCalled();
      expect(notifier.notifyUserOfApproval).not.toHaveBeenCalled();
      expect(d.predicadosCuenta).toHaveLength(1);
    },
  );

  it.each(MODOS)(
    'el correo de una cuenta existente, sin distinguir mayúsculas, no crea la cuenta (%s)',
    async (_modo, provisioned) => {
      const d = makeDb({
        requestRow: { ...REQUEST, email: 'Nuevo@Empresa.cl' },
        cuentasConCorreo: [{ id: 'cuenta-existente' }],
      });
      const auth = makeAuthWithResetLink('https://app.boosterchile.com/__/auth/action?mode=reset');
      const notifier = makeNotifier();

      const result = await approveSignupRequest(d.db, noopLogger, auth, notifier, {
        id: SID,
        approverEmail: 'admin@booster.cl',
        loginLinkUrl: 'https://app.boosterchile.com/login',
        correlationId: 'corr-cuenta',
        platformAdminEmails: LISTA,
        ...(provisioned ? { adminProvisionedOnboarding: provisioned } : {}),
      });

      expect(result).toEqual({ outcome: 'firebase_user_already_exists' });
      expect(auth.createUser).not.toHaveBeenCalled();
      expect(auth.generatePasswordResetLink).not.toHaveBeenCalled();
      expect(d.capturedSets).toEqual([]);
      expect(d.transaction).not.toHaveBeenCalled();
      const consulta = consultaDe(d.predicadosCuenta[0]);
      expect(consulta.sql).toBe('lower("usuarios"."email") = lower($1)');
      expect(consulta.params).toEqual(['nuevo@empresa.cl']);
    },
  );

  it('un correo libre sigue al alta después de buscar la cuenta en minúsculas', async () => {
    const d = makeDb();
    const auth = makeAuthWithResetLink('https://app.boosterchile.com/__/auth/action?mode=reset');

    const result = await approveSignupRequest(d.db, noopLogger, auth, makeNotifier(), {
      id: SID,
      approverEmail: 'admin@booster.cl',
      loginLinkUrl: 'https://app.boosterchile.com/login',
      correlationId: 'corr-libre',
      platformAdminEmails: LISTA,
      adminProvisionedOnboarding: ADMIN_PROVISIONED,
    });

    expect(result.outcome).toBe('approved');
    expect(auth.createUser).toHaveBeenCalledTimes(1);
    expect(d.predicadosCuenta).toHaveLength(1);
    expect(consultaDe(d.predicadosCuenta[0]).params).toEqual([REQUEST.email]);
  });
});

/**
 * `.specs/correos-solicitudes-panel` SC1 y SC3 — una solicitud con un correo
 * ocupado (de la lista o de una cuenta, con cualquier mayúscula) no se guarda;
 * la ruta responde la misma 202.
 */
describe('submitSignupRequest — correo ocupado (correos-solicitudes-panel SC1, SC3)', () => {
  const LISTA = ['respaldo@boosterchile.com'];

  function makeSubmitDb(cuentas: unknown[]) {
    const where = vi.fn((_predicado: unknown) => ({ limit: vi.fn(async () => cuentas) }));
    const select = vi.fn(() => ({ from: vi.fn(() => ({ where })) }));
    const values = vi.fn((_fila: unknown) => ({ returning: vi.fn(async () => [{ id: SID }]) }));
    const insert = vi.fn(() => ({ values }));
    return { db: { select, insert } as never, where, select, insert, values };
  }

  it('la búsqueda de una cuenta con ese correo compara en minúsculas', async () => {
    const d = makeSubmitDb([]);

    const res = await submitSignupRequest(
      d.db,
      noopLogger,
      { email: 'Nuevo@Empresa.cl', nombreCompleto: 'Nueva Persona' },
      'corr-1',
      LISTA,
      makeNotifier(),
    );

    expect(res).toEqual({ outcome: 'submitted', signupRequestId: SID });
    const consulta = consultaDe(d.where.mock.calls[0]?.[0]);
    expect(consulta.sql).toBe('lower("usuarios"."email") = lower($1)');
    expect(consulta.params).toEqual(['nuevo@empresa.cl']);
    expect(d.values).toHaveBeenCalledWith({
      email: 'nuevo@empresa.cl',
      nombreCompleto: 'Nueva Persona',
      tipoSolicitante: null,
      empresaNombre: null,
      telefono: null,
    });
  });

  it('una cuenta guardada con otras mayúsculas → shadowed, sin solicitud nueva', async () => {
    const d = makeSubmitDb([{ id: 'cuenta-mayus' }]);

    const res = await submitSignupRequest(
      d.db,
      noopLogger,
      { email: 'nuevo@empresa.cl', nombreCompleto: 'Nueva Persona' },
      'corr-2',
      LISTA,
      makeNotifier(),
    );

    expect(res).toEqual({ outcome: 'shadowed' });
    expect(d.insert).not.toHaveBeenCalled();
  });

  it('un correo de la lista de respaldo, con mayúsculas y espacios → shadowed, con la misma consulta y sin guardar', async () => {
    const d = makeSubmitDb([]);

    const res = await submitSignupRequest(
      d.db,
      noopLogger,
      { email: ' Respaldo@BoosterChile.com ', nombreCompleto: 'Otra Persona' },
      'corr-3',
      LISTA,
      makeNotifier(),
    );

    expect(res).toEqual({ outcome: 'shadowed' });
    expect(d.select).toHaveBeenCalledTimes(1);
    expect(d.insert).not.toHaveBeenCalled();
  });

  it.each(['users+123456785@boosterchile.invalid', 'Drivers+123456785@BoosterChile.Invalid'])(
    'un correo reservado (%s) → shadowed, con la misma consulta y sin guardar',
    async (email) => {
      const d = makeSubmitDb([]);

      const res = await submitSignupRequest(
        d.db,
        noopLogger,
        { email, nombreCompleto: 'Otra Persona' },
        'corr-4',
        LISTA,
        makeNotifier(),
      );

      expect(res).toEqual({ outcome: 'shadowed' });
      expect(d.select).toHaveBeenCalledTimes(1);
      expect(d.insert).not.toHaveBeenCalled();
    },
  );
});
