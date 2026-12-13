import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Auth } from 'firebase-admin/auth';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { hashClaveNumerica } from '../../src/services/clave-numerica.js';
import type {
  EmailMessage,
  EmailSendResult,
  EmailSender,
} from '../../src/services/notifications/email-sender.js';
import type { UserContext } from '../../src/services/user-context.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * `.specs/restablecer-clave-panel` — la cadena completa contra la base real:
 * el platform-admin emite el código, la persona elige una clave nueva y entra
 * con ella. La clave anterior deja de servir y el código no se reutiliza.
 */

const ADMIN_EMAIL = 'admin-restablecer@boosterchile.invalid';
const CLAVE_OLVIDADA = '111222';
const CLAVE_NUEVA = '482915';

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

const sinRateLimit: MiddlewareHandler = async (_c, next) => {
  await next();
};

function authEnMemoria() {
  const revocados: string[] = [];
  const auth = {
    async getUserByEmail(e: string) {
      throw Object.assign(new Error(`no user ${e}`), { code: 'auth/user-not-found' });
    },
    async createUser() {
      return { uid: `fb-${randomUUID().slice(0, 8)}` };
    },
    async createCustomToken(uid: string) {
      return `custom-token-${uid}`;
    },
    async revokeRefreshTokens(uid: string) {
      revocados.push(uid);
    },
  } as unknown as Auth;
  return { auth, revocados };
}

class BuzonEnMemoria implements EmailSender {
  readonly enviados: EmailMessage[] = [];
  async send(msg: EmailMessage): Promise<EmailSendResult> {
    this.enviados.push(msg);
    return { enviado: true, id: `msg-${this.enviados.length}` };
  }
  para(email: string): EmailMessage[] {
    return this.enviados.filter((m) => m.to === email);
  }
}

function codigoDelCorreo(msg: EmailMessage | undefined): string {
  const m = msg?.text.match(/Tu código: (\d{6})/);
  if (!m?.[1]) {
    throw new Error('el correo no trae un código');
  }
  return m[1];
}

async function cargarRutas() {
  // `config.ts` lee env al importarse: la lista de platform-admin tiene que
  // estar antes del primer import de rutas.
  process.env.BOOSTER_PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
  const [admin, restablecer, codigo, universal] = await Promise.all([
    import('../../src/routes/admin-restablecer-clave.js'),
    import('../../src/routes/auth-restablecer-clave.js'),
    import('../../src/routes/auth-restablecer-clave-codigo.js'),
    import('../../src/routes/auth-universal.js'),
  ]);
  return {
    createAdminRestablecerClaveRoutes: admin.createAdminRestablecerClaveRoutes,
    createAuthRestablecerClaveRoutes: restablecer.createAuthRestablecerClaveRoutes,
    createAuthRestablecerClaveCodigoRoutes: codigo.createAuthRestablecerClaveCodigoRoutes,
    createAuthUniversalRoutes: universal.createAuthUniversalRoutes,
  };
}

describe('integration: restablecer la clave desde el panel', () => {
  let h: TestDbHandle;
  let rutas: Awaited<ReturnType<typeof cargarRutas>>;
  const firebase = authEnMemoria();
  const buzon = new BuzonEnMemoria();

  function app() {
    const a = new Hono();
    a.use('/admin/*', async (c, next) => {
      const ctx: UserContext = {
        user: { id: randomUUID(), email: ADMIN_EMAIL } as UserContext['user'],
        memberships: [],
        activeMembership: null,
        impersonatedBy: null,
      };
      c.set('userContext', ctx);
      await next();
    });
    a.route(
      '/admin/usuarios',
      rutas.createAdminRestablecerClaveRoutes({
        db: h.db,
        logger,
        platformAdminEmails: [ADMIN_EMAIL],
      }),
    );
    a.route(
      '/auth',
      rutas.createAuthRestablecerClaveRoutes({
        db: h.db,
        logger,
        firebaseAuth: firebase.auth,
        rateLimit: sinRateLimit,
        platformAdminEmails: [ADMIN_EMAIL],
      }),
    );
    a.route(
      '/auth',
      rutas.createAuthRestablecerClaveCodigoRoutes({
        db: h.db,
        logger,
        rateLimit: sinRateLimit,
        emailSender: buzon,
        webAppUrl: 'https://app.test.invalid',
        platformAdminEmails: [ADMIN_EMAIL],
        pisoRespuestaMs: 0,
      }),
    );
    a.route(
      '/auth',
      rutas.createAuthUniversalRoutes({
        db: h.db,
        firebaseAuth: firebase.auth,
        logger,
        rateLimitLogin: sinRateLimit,
        // `.specs/mfa-admin-plataforma`: con el MFA del panel apagado, como hoy.
        mfaAdminPlataformaObligatorio: false,
        platformAdminEmails: [],
      }),
    );
    return a;
  }

  async function post(path: string, body: unknown) {
    const res = await app().request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }

  async function personaActiva(over: { email?: string } = {}) {
    const rut = rutAleatorio();
    const uid = `fb-activa-${randomUUID().slice(0, 8)}`;
    const email = over.email ?? `persona-${randomUUID().slice(0, 6)}@test.invalid`;
    const [u] = await h.db
      .insert(schema.users)
      .values({
        firebaseUid: uid,
        email,
        fullName: 'Persona Con Clave Olvidada',
        rut,
        status: 'activo',
        claveNumericaHash: hashClaveNumerica(CLAVE_OLVIDADA),
      })
      .returning();
    if (!u) {
      throw new Error('fixture: usuario');
    }
    return { id: u.id, rut, uid, email };
  }

  async function fila(userId: string) {
    const [u] = await h.db.select().from(schema.users).where(eq(schema.users.id, userId));
    if (!u) {
      throw new Error('la fila desapareció');
    }
    return u;
  }

  beforeAll(async () => {
    h = createTestDb();
    rutas = await cargarRutas();
  });

  afterAll(async () => {
    await h.pool.end();
  });

  test('emitir → elegir clave nueva → entrar con ella; la anterior y el código dejan de servir', async () => {
    const persona = await personaActiva();

    const emision = await post('/admin/usuarios/restablecer-clave', { rut: persona.rut });
    expect(emision.status).toBe(200);
    const codigo = emision.json.codigo as string;
    expect(codigo).toMatch(/^\d{6}$/);

    // Emitir no cambia la clave: la persona todavía entra con la anterior.
    const antes = await fila(persona.id);
    expect(antes.recoveryOtpHash).not.toBeNull();
    expect(antes.recoveryOtpHash).not.toContain(codigo);
    const loginAntes = await post('/auth/login-rut', { rut: persona.rut, clave: CLAVE_OLVIDADA });
    expect(loginAntes.status).toBe(200);

    const cambio = await post('/auth/restablecer-clave', {
      rut: persona.rut,
      codigo,
      clave_numerica: CLAVE_NUEVA,
    });
    expect(cambio).toEqual({ status: 200, json: { ok: true } });

    const despues = await fila(persona.id);
    expect(despues.recoveryOtpHash).toBeNull();
    expect(despues.recoveryOtpExpiresAt).toBeNull();
    expect(firebase.revocados).toContain(persona.uid);

    const conNueva = await post('/auth/login-rut', { rut: persona.rut, clave: CLAVE_NUEVA });
    expect(conNueva.status).toBe(200);
    const conAnterior = await post('/auth/login-rut', { rut: persona.rut, clave: CLAVE_OLVIDADA });
    expect(conAnterior.status).toBe(401);

    // El código sirvió una vez.
    const reuso = await post('/auth/restablecer-clave', {
      rut: persona.rut,
      codigo,
      clave_numerica: '000111',
    });
    expect(reuso.status).toBe(401);
    const conNuevaOtraVez = await post('/auth/login-rut', { rut: persona.rut, clave: CLAVE_NUEVA });
    expect(conNuevaOtraVez.status).toBe(200);
  });

  test('una emisión nueva deja sin efecto el código anterior', async () => {
    const persona = await personaActiva();
    const primera = await post('/admin/usuarios/restablecer-clave', { rut: persona.rut });
    const segunda = await post('/admin/usuarios/restablecer-clave', { rut: persona.rut });
    const viejo = primera.json.codigo as string;
    const nuevo = segunda.json.codigo as string;

    if (viejo !== nuevo) {
      const conViejo = await post('/auth/restablecer-clave', {
        rut: persona.rut,
        codigo: viejo,
        clave_numerica: CLAVE_NUEVA,
      });
      expect(conViejo.status).toBe(401);
    }
    const conNuevo = await post('/auth/restablecer-clave', {
      rut: persona.rut,
      codigo: nuevo,
      clave_numerica: CLAVE_NUEVA,
    });
    expect(conNuevo.status).toBe(200);
  });

  test('código vencido: misma 401 y la clave no cambia', async () => {
    const persona = await personaActiva();
    const emision = await post('/admin/usuarios/restablecer-clave', { rut: persona.rut });
    await h.db
      .update(schema.users)
      .set({ recoveryOtpExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.users.id, persona.id));

    const cambio = await post('/auth/restablecer-clave', {
      rut: persona.rut,
      codigo: emision.json.codigo,
      clave_numerica: CLAVE_NUEVA,
    });
    expect(cambio).toEqual({
      status: 401,
      json: { error: 'invalid_credentials', code: 'invalid_credentials' },
    });
    const login = await post('/auth/login-rut', { rut: persona.rut, clave: CLAVE_OLVIDADA });
    expect(login.status).toBe(200);
  });

  test('cuenta suspendida después de emitir: el código no cambia la clave', async () => {
    const persona = await personaActiva();
    const emision = await post('/admin/usuarios/restablecer-clave', { rut: persona.rut });
    const hashAntes = (await fila(persona.id)).claveNumericaHash;
    await h.db
      .update(schema.users)
      .set({ status: 'suspendido' })
      .where(eq(schema.users.id, persona.id));

    const cambio = await post('/auth/restablecer-clave', {
      rut: persona.rut,
      codigo: emision.json.codigo,
      clave_numerica: CLAVE_NUEVA,
    });
    expect(cambio.status).toBe(401);
    expect((await fila(persona.id)).claveNumericaHash).toBe(hashAntes);
  });

  test('ADR-097: pedir el código por correo → elegir clave nueva → entrar con ella', async () => {
    const persona = await personaActiva();

    const pedido = await post('/auth/restablecer-clave/codigo', { rut: persona.rut });
    expect(pedido).toEqual({ status: 202, json: { ok: true } });
    const correos = buzon.para(persona.email);
    expect(correos).toHaveLength(1);
    const codigo = codigoDelCorreo(correos[0]);

    // Pedir el código no cambia la clave, y vence a los 30 minutos.
    const antes = await fila(persona.id);
    const vence = antes.recoveryOtpExpiresAt?.getTime() ?? 0;
    expect(vence).toBeGreaterThan(Date.now() + 29 * 60 * 1000);
    expect(vence).toBeLessThanOrEqual(Date.now() + 30 * 60 * 1000);
    const loginAntes = await post('/auth/login-rut', { rut: persona.rut, clave: CLAVE_OLVIDADA });
    expect(loginAntes.status).toBe(200);

    const cambio = await post('/auth/restablecer-clave', {
      rut: persona.rut,
      codigo,
      clave_numerica: CLAVE_NUEVA,
    });
    expect(cambio).toEqual({ status: 200, json: { ok: true } });
    const conNueva = await post('/auth/login-rut', { rut: persona.rut, clave: CLAVE_NUEVA });
    expect(conNueva.status).toBe(200);
    const conAnterior = await post('/auth/login-rut', { rut: persona.rut, clave: CLAVE_OLVIDADA });
    expect(conAnterior.status).toBe(401);
  });

  test('ADR-097: misma respuesta sin cuenta, sin correo real o suspendida; ninguna recibe código', async () => {
    const sinCorreo = await personaActiva({
      email: `users+${randomUUID().slice(0, 8)}@boosterchile.invalid`,
    });
    const suspendida = await personaActiva();
    await h.db
      .update(schema.users)
      .set({ status: 'suspendido' })
      .where(eq(schema.users.id, suspendida.id));
    const enviadosAntes = buzon.enviados.length;

    for (const rut of [rutAleatorio(), sinCorreo.rut, suspendida.rut]) {
      const pedido = await post('/auth/restablecer-clave/codigo', { rut });
      expect(pedido).toEqual({ status: 202, json: { ok: true } });
    }
    expect(buzon.enviados.length).toBe(enviadosAntes);
    expect((await fila(sinCorreo.id)).recoveryOtpHash).toBeNull();
    expect((await fila(suspendida.id)).recoveryOtpHash).toBeNull();
  });
});
