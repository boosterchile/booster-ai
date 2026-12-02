import { randomUUID } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import type { Auth, UserRecord } from 'firebase-admin/auth';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { createSignupRequestRoutes } from '../../src/routes/signup-request.js';
import { emitirAltaExencion } from '../../src/services/emitir-alta-exencion.js';
import type {
  EmailMessage,
  EmailSendResult,
  EmailSender,
} from '../../src/services/notifications/email-sender.js';
import {
  EmailSignupRequestNotifier,
  enlaceDeAlta,
} from '../../src/services/notifications/signup-request-email.js';
import { hashOnboardingToken } from '../../src/services/onboarding-token.js';
import { approveSignupRequest } from '../../src/services/signup-request.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * `.specs/frente4-alta-primer-viaje` criterios 2 y 3, contra Postgres real:
 *
 *   - una solicitud nueva avisa a cada persona con acceso al panel (marca
 *     activa con correo real y lista de respaldo, sin duplicados), y a nadie
 *     más; un correo ya usado no avisa y la respuesta es idéntica;
 *   - aprobar y emitir por exención envían el enlace de alta al correo de la
 *     solicitud, armado con la URL del servidor; `enlaceEnviado` refleja el
 *     envío y un proveedor caído no deshace la aprobación.
 */

const { LISTA } = vi.hoisted(() => ({
  LISTA: ['frente4-lista@boosterchile.com', 'FRENTE4-MARCADA@boosterchile.com'],
}));

// La ruta lee la lista de respaldo de `config`.
vi.mock('../../src/config.js', () => ({
  config: { BOOSTER_PLATFORM_ADMIN_EMAILS: LISTA },
}));
const WEB = 'https://app.frente4.test';
const SECRETO = 's'.repeat(48);

const noop = (): void => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => logger,
} as never;

function buzon(resultado: EmailSendResult = { enviado: true, id: 'x' }) {
  const correos: EmailMessage[] = [];
  const sender: EmailSender = {
    send: async (msg) => {
      correos.push(msg);
      return resultado;
    },
  };
  const notifier = new EmailSignupRequestNotifier({
    sender,
    logger,
    webAppUrl: WEB,
    ttlHoras: 72,
  });
  return { correos, notifier };
}

function proveedorDeIdentidad(): Auth {
  const auth: Pick<Auth, 'createUser' | 'generatePasswordResetLink'> = {
    createUser: vi.fn(
      async () => ({ uid: `fb-frente4-${randomUUID().slice(0, 8)}` }) as UserRecord,
    ),
    generatePasswordResetLink: vi.fn(async () => 'https://enlace.invalid/reset'),
  };
  return auth as Auth;
}

async function solicitar(
  h: TestDbHandle,
  notifier: EmailSignupRequestNotifier,
  email: string,
  extra: Record<string, string> = {},
): Promise<{ status: number; body: unknown }> {
  const app = createSignupRequestRoutes({ db: h.db, logger, notifier, pisoRespuestaMs: 0 });
  const res = await app.request('/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, nombreCompleto: 'Ana Pérez', ...extra }),
  });
  return { status: res.status, body: await res.json() };
}

let h: TestDbHandle;

beforeAll(() => {
  h = createTestDb();
});

afterAll(async () => {
  await h?.pool.end();
});

beforeEach(async () => {
  await h.db
    .delete(schema.solicitudesRegistro)
    .where(like(schema.solicitudesRegistro.email, 'frente4-%'));
  await h.db.delete(schema.users).where(like(schema.users.email, 'frente4-%'));
  await h.db.delete(schema.users).where(like(schema.users.email, 'users+frente4%'));
  await h.db.insert(schema.users).values([
    // Con acceso: marcada y activa (también está en la lista, con mayúsculas).
    {
      firebaseUid: `fb-${randomUUID()}`,
      email: 'frente4-marcada@boosterchile.com',
      fullName: 'Marcada',
      status: 'activo',
      isPlatformAdmin: true,
    },
    // Sin acceso: marcada pero suspendida.
    {
      firebaseUid: `fb-${randomUUID()}`,
      email: 'frente4-suspendida@boosterchile.com',
      fullName: 'Suspendida',
      status: 'suspendido',
      isPlatformAdmin: true,
    },
    // Sin acceso: activa pero sin marca.
    {
      firebaseUid: `fb-${randomUUID()}`,
      email: 'frente4-sin-marca@boosterchile.com',
      fullName: 'Sin marca',
      status: 'activo',
      isPlatformAdmin: false,
    },
    // Con acceso pero sin buzón: correo sintético de Firebase.
    {
      firebaseUid: `fb-${randomUUID()}`,
      email: 'users+frente4sintetico@boosterchile.invalid',
      fullName: 'Sintética',
      status: 'activo',
      isPlatformAdmin: true,
    },
  ]);
});

describe('frente 4 §2: cada solicitud nueva avisa a los administradores', () => {
  test('un correo a cada persona con acceso, sin repetir, y a nadie más', async () => {
    const { correos, notifier } = buzon();
    const r = await solicitar(h, notifier, 'frente4-solicitante@cliente.cl');
    expect(r).toEqual({ status: 202, body: { ok: true } });

    const destinos = correos.map((c) => c.to);
    // Puede haber personal marcado de otras suites en la misma base: se
    // comprueba lo propio de esta prueba.
    const propios = destinos.filter((d) => d.includes('frente4'));
    expect(propios.sort()).toEqual([
      'frente4-lista@boosterchile.com',
      'frente4-marcada@boosterchile.com',
    ]);
    expect(new Set(destinos).size).toBe(destinos.length);
    expect(destinos).not.toContain('frente4-suspendida@boosterchile.com');
    expect(destinos).not.toContain('frente4-sin-marca@boosterchile.com');
    expect(destinos).not.toContain('users+frente4sintetico@boosterchile.invalid');
    expect(destinos.some((d) => d.endsWith('@boosterchile.invalid'))).toBe(false);
    for (const c of correos) {
      expect(c.subject).toBe('Nueva solicitud de acceso: Ana Pérez');
      expect(c.text).toContain('Correo: frente4-solicitante@cliente.cl');
      expect(c.text).toContain(`${WEB}/app/platform-admin/signup-requests`);
    }
  });

  test('un correo ya usado no avisa a nadie y responde lo mismo', async () => {
    const { correos, notifier } = buzon();
    const r = await solicitar(h, notifier, 'FRENTE4-sin-marca@boosterchile.com');
    expect(r).toEqual({ status: 202, body: { ok: true } });
    expect(correos).toHaveLength(0);
    const filas = await h.db
      .select()
      .from(schema.solicitudesRegistro)
      .where(like(schema.solicitudesRegistro.email, 'frente4-sin-marca%'));
    expect(filas).toHaveLength(0);
  });

  test('un proveedor caído deja la solicitud guardada y la respuesta igual', async () => {
    const { notifier } = buzon({ enviado: false, motivo: 'error_proveedor' });
    const r = await solicitar(h, notifier, 'frente4-caido@cliente.cl');
    expect(r).toEqual({ status: 202, body: { ok: true } });
    const filas = await h.db
      .select()
      .from(schema.solicitudesRegistro)
      .where(eq(schema.solicitudesRegistro.email, 'frente4-caido@cliente.cl'));
    expect(filas).toHaveLength(1);
  });
});

describe('frente 4 §1: qué hace, empresa y teléfono', () => {
  test('se guardan y llegan en el aviso a los administradores', async () => {
    const { correos, notifier } = buzon();
    const r = await solicitar(h, notifier, 'frente4-datos@cliente.cl', {
      tipoSolicitante: 'transporta_carga',
      empresa: 'Transportes del Sur',
      telefono: '+56912345678',
    });
    expect(r).toEqual({ status: 202, body: { ok: true } });
    const [fila] = await h.db
      .select({
        tipo: schema.solicitudesRegistro.tipoSolicitante,
        empresa: schema.solicitudesRegistro.empresaNombre,
        telefono: schema.solicitudesRegistro.telefono,
      })
      .from(schema.solicitudesRegistro)
      .where(eq(schema.solicitudesRegistro.email, 'frente4-datos@cliente.cl'));
    expect(fila).toEqual({
      tipo: 'transporta_carga',
      empresa: 'Transportes del Sur',
      telefono: '+56912345678',
    });
    const aviso = correos.find((c) => c.to === 'frente4-lista@boosterchile.com');
    expect(aviso?.subject).toBe('Nueva solicitud de acceso: Ana Pérez (Transportes del Sur)');
    expect(aviso?.text).toContain('Qué hace: Transporta carga');
    expect(aviso?.text).toContain('Teléfono: +56912345678');
  });

  test('sin los tres datos (pantalla vieja) sigue respondiendo 202 y los deja en NULL', async () => {
    const { notifier } = buzon();
    const r = await solicitar(h, notifier, 'frente4-vieja@cliente.cl');
    expect(r).toEqual({ status: 202, body: { ok: true } });
    const [fila] = await h.db
      .select({
        tipo: schema.solicitudesRegistro.tipoSolicitante,
        empresa: schema.solicitudesRegistro.empresaNombre,
        telefono: schema.solicitudesRegistro.telefono,
      })
      .from(schema.solicitudesRegistro)
      .where(eq(schema.solicitudesRegistro.email, 'frente4-vieja@cliente.cl'));
    expect(fila).toEqual({ tipo: null, empresa: null, telefono: null });
  });

  test('un teléfono o un tipo inválidos → 400, sin guardar', async () => {
    const { notifier } = buzon();
    for (const extra of [{ telefono: '12345' }, { tipoSolicitante: 'recibe_carga' }]) {
      const r = await solicitar(h, notifier, 'frente4-invalida@cliente.cl', extra);
      expect(r.status).toBe(400);
    }
    const filas = await h.db
      .select()
      .from(schema.solicitudesRegistro)
      .where(eq(schema.solicitudesRegistro.email, 'frente4-invalida@cliente.cl'));
    expect(filas).toHaveLength(0);
  });
});

describe('frente 4 §3: quien es aprobado recibe su enlace', () => {
  async function solicitudPendiente(email: string): Promise<string> {
    const [fila] = await h.db
      .insert(schema.solicitudesRegistro)
      .values({ email, nombreCompleto: 'Ana Pérez' })
      .returning({ id: schema.solicitudesRegistro.id });
    if (!fila) {
      throw new Error('sin solicitud');
    }
    return fila.id;
  }

  test('aprobar envía el enlace de alta al correo de la solicitud, con la URL del servidor', async () => {
    const id = await solicitudPendiente('frente4-aprobada@cliente.cl');
    const { correos, notifier } = buzon();
    const r = await approveSignupRequest(h.db, logger, proveedorDeIdentidad(), notifier, {
      id,
      approverEmail: 'frente4-marcada@boosterchile.com',
      loginLinkUrl: 'https://otra.invalid/login',
      correlationId: 'c-frente4-1',
      platformAdminEmails: LISTA,
      adminProvisionedOnboarding: { signingSecret: SECRETO, ttlMs: 72 * 60 * 60 * 1000 },
    });
    expect(r.outcome).toBe('approved');
    if (r.outcome !== 'approved' || !r.onboardingToken) {
      throw new Error('sin token');
    }
    expect(r.enlaceEnviado).toBe(true);
    expect(correos).toHaveLength(1);
    const [correo] = correos;
    expect(correo?.to).toBe('frente4-aprobada@cliente.cl');
    expect(correo?.text).toContain(enlaceDeAlta(WEB, r.onboardingToken));
    expect(correo?.text).toContain('vence en 3 días');

    // El token del correo es el que quedó guardado (su hash).
    const token = new URL(enlaceDeAlta(WEB, r.onboardingToken)).searchParams.get('token') ?? '';
    const [fila] = await h.db
      .select({
        estado: schema.solicitudesRegistro.estado,
        tokenHash: schema.solicitudesRegistro.tokenHash,
      })
      .from(schema.solicitudesRegistro)
      .where(eq(schema.solicitudesRegistro.id, id));
    expect(fila).toEqual({ estado: 'aprobado', tokenHash: hashOnboardingToken(token) });
  });

  test('un proveedor caído no deshace la aprobación y enlaceEnviado queda en falso', async () => {
    const id = await solicitudPendiente('frente4-sin-correo@cliente.cl');
    const { notifier } = buzon({ enviado: false, motivo: 'error_red' });
    const r = await approveSignupRequest(h.db, logger, proveedorDeIdentidad(), notifier, {
      id,
      approverEmail: 'frente4-marcada@boosterchile.com',
      loginLinkUrl: 'https://otra.invalid/login',
      correlationId: 'c-frente4-2',
      platformAdminEmails: LISTA,
      adminProvisionedOnboarding: { signingSecret: SECRETO, ttlMs: 72 * 60 * 60 * 1000 },
    });
    expect(r.outcome).toBe('approved');
    expect(r.outcome === 'approved' && r.enlaceEnviado).toBe(false);
    const [fila] = await h.db
      .select({ estado: schema.solicitudesRegistro.estado })
      .from(schema.solicitudesRegistro)
      .where(eq(schema.solicitudesRegistro.id, id));
    expect(fila?.estado).toBe('aprobado');
  });

  test('el alta por exención también envía el enlace', async () => {
    const { correos, notifier } = buzon();
    const r = await emitirAltaExencion(h.db, logger, proveedorDeIdentidad(), notifier, {
      email: 'frente4-exencion@cliente.cl',
      nombreCompleto: 'Exenta Pérez',
      approverEmail: 'frente4-marcada@boosterchile.com',
      correlationId: 'c-frente4-3',
      loginLinkUrl: 'https://otra.invalid/login',
      adminProvisionedOnboarding: { signingSecret: SECRETO, ttlMs: 72 * 60 * 60 * 1000 },
      platformAdminEmails: LISTA,
    });
    expect(r.outcome).toBe('issued');
    if (r.outcome !== 'issued') {
      throw new Error('sin alta');
    }
    expect(r.enlaceEnviado).toBe(true);
    expect(correos.map((c) => c.to)).toEqual(['frente4-exencion@cliente.cl']);
    expect(correos[0]?.text).toContain(enlaceDeAlta(WEB, r.onboardingToken));
  });
});
