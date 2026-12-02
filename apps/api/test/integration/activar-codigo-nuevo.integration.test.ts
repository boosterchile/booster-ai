import { randomUUID } from 'node:crypto';
import type { WhatsAppContentSender } from '@booster-ai/whatsapp-client';
import { eq } from 'drizzle-orm';
import type { Auth } from 'firebase-admin/auth';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import Redis from 'ioredis';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { createRateLimitPinMiddleware } from '../../src/middleware/rate-limit-pin.js';
import {
  LIMITES_CODIGO_NUEVO,
  createAuthActivarCodigoNuevoRoutes,
} from '../../src/routes/auth-activar-codigo-nuevo.js';
import { createAuthActivarRoutes } from '../../src/routes/auth-activar.js';
import {
  generateActivationPin,
  hashActivationPin,
  verifyActivationPin,
} from '../../src/services/activation-pin.js';
import { hashClaveNumerica } from '../../src/services/clave-numerica.js';
import type {
  EmailMessage,
  EmailSendResult,
  EmailSender,
} from '../../src/services/notifications/email-sender.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * Frente 4 §4, criterio 4 — `POST /auth/activar/codigo-nuevo`.
 *
 * Responde igual para RUT inexistente, cuenta ya activada, cuenta suspendida y
 * activación pendiente; solo en el último caso cambia el código (el anterior
 * deja de activar) y sale un correo. El límite responde 429.
 */

const noop = (): void => undefined;
const sinRateLimit: MiddlewareHandler = async (_c, next) => {
  await next();
};
const logger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => logger,
} as never;

const DIAS = 24 * 60 * 60 * 1000;

function authEnMemoria(): Auth {
  const porEmail = new Map<
    string,
    { uid: string; email: string; providerData: { providerId: string }[] }
  >();
  return {
    async createUser(p: { email?: string }) {
      const u = {
        uid: `fb-${randomUUID().slice(0, 8)}`,
        email: p.email ?? 'x@x.invalid',
        providerData: [],
      };
      porEmail.set(u.email, u);
      return u;
    },
    async getUserByEmail(e: string) {
      const u = porEmail.get(e);
      if (!u) {
        throw Object.assign(new Error(`no user ${e}`), { code: 'auth/user-not-found' });
      }
      return u;
    },
    async revokeRefreshTokens() {
      return undefined;
    },
    async createCustomToken(uid: string) {
      return `custom-token-${uid}`;
    },
  } as unknown as Auth;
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

class WhatsAppEnMemoria implements WhatsAppContentSender {
  readonly enviados: { to: string; contentVariables?: Record<string, string> }[] = [];
  async sendContent(p: { to: string; contentVariables?: Record<string, string> }) {
    this.enviados.push(p);
    return { sid: `wa-${this.enviados.length}` };
  }
}

/** El código de 6 dígitos que viaja en el texto del correo. */
function codigoDelCorreo(msg: EmailMessage | undefined): string {
  const m = msg?.text.match(/(?:código|PIN) de activación: (\d{6})/);
  if (!m?.[1]) {
    throw new Error('el correo no trae un código de activación');
  }
  return m[1];
}

describe('integration: pedir un código de activación nuevo', () => {
  let h: TestDbHandle;
  const firebase = authEnMemoria();
  const buzon = new BuzonEnMemoria();
  const whatsapp = new WhatsAppEnMemoria();
  let empresa: typeof schema.empresas.$inferSelect;

  function app(rateLimit: MiddlewareHandler = sinRateLimit) {
    const a = new Hono();
    a.route(
      '/auth',
      createAuthActivarCodigoNuevoRoutes({
        db: h.db,
        logger,
        rateLimit,
        emailSender: buzon,
        webAppUrl: 'https://app.test.invalid',
        whatsappClient: whatsapp,
        activacionContentSid: 'HX-test',
        platformAdminEmails: [],
        pisoRespuestaMs: 0,
      }),
    );
    a.route(
      '/auth',
      createAuthActivarRoutes({
        db: h.db,
        logger,
        firebaseAuth: firebase,
        rateLimitPerRut: sinRateLimit,
      }),
    );
    return a;
  }

  async function post(path: string, body: unknown, a = app()) {
    const res = await a.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }

  async function hashDe(userId: string): Promise<string | null> {
    const [u] = await h.db
      .select({ hash: schema.users.activationPinHash })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    return u?.hash ?? null;
  }

  /** Persona dada de alta por la empresa, con su invitación (vencida o no). */
  async function personaInvitada(opts: {
    codigo: string;
    invitadaHaceDias: number;
    status?: (typeof schema.userStatusEnum.enumValues)[number];
    email?: string;
  }) {
    const rut = rutAleatorio();
    const email = opts.email ?? `persona-${randomUUID().slice(0, 6)}@test.invalid`;
    const [u] = await h.db
      .insert(schema.users)
      .values({
        firebaseUid: `pending-rut:${rut}`,
        email,
        fullName: 'Persona Invitada',
        rut,
        status: opts.status ?? 'pendiente_verificacion',
        activationPinHash: hashActivationPin(opts.codigo),
      })
      .returning();
    if (!u) {
      throw new Error('fixture: usuario');
    }
    await h.db.insert(schema.memberships).values({
      userId: u.id,
      empresaId: empresa.id,
      role: 'despachador',
      status: 'pendiente_invitacion',
      invitedAt: new Date(Date.now() - opts.invitadaHaceDias * DIAS),
    });
    return { id: u.id, rut, email };
  }

  beforeAll(async () => {
    h = createTestDb();
    await h.db
      .insert(schema.plans)
      .values({ slug: 'gratis', name: 'p', description: 'f', monthlyPriceClp: 0, features: {} })
      .onConflictDoNothing({ target: schema.plans.slug });
    const [plan] = await h.db.select().from(schema.plans).where(eq(schema.plans.slug, 'gratis'));
    const s = randomUUID().slice(0, 6);
    const [e] = await h.db
      .insert(schema.empresas)
      .values({
        legalName: `Transportes Nuevos ${s}`,
        rut: rutAleatorio(),
        contactEmail: `empresa-${s}@empresa.invalid`,
        contactPhone: '+56911111111',
        addressStreet: 'Calle Falsa 123',
        addressCity: 'Santiago',
        addressRegion: 'RM',
        isTransportista: true,
        isGeneradorCarga: false,
        status: 'activa',
        planId: plan?.id ?? '',
      })
      .returning();
    if (!e) {
      throw new Error('fixture: empresa');
    }
    empresa = e;
  });

  afterAll(async () => {
    await h.pool.end();
  });

  test('misma respuesta para RUT inexistente, ya activada, suspendida y pendiente; solo la pendiente cambia de código', async () => {
    const inexistente = rutAleatorio();

    const rutActiva = rutAleatorio();
    const [activa] = await h.db
      .insert(schema.users)
      .values({
        firebaseUid: `fb-activa-${randomUUID().slice(0, 6)}`,
        email: `activa-${randomUUID().slice(0, 6)}@test.invalid`,
        fullName: 'Ya Activa',
        rut: rutActiva,
        status: 'activo',
        claveNumericaHash: hashClaveNumerica('482913'),
        // Un hash que dejó otra empresa no la vuelve pendiente.
        activationPinHash: hashActivationPin('111111'),
      })
      .returning();
    if (!activa) {
      throw new Error('fixture: activa');
    }

    const suspendida = await personaInvitada({
      codigo: '222222',
      invitadaHaceDias: 1,
      status: 'suspendido',
    });

    const codigoViejo = '333333';
    // La invitación ya venció: es el caso que la pantalla resuelve.
    const pendiente = await personaInvitada({ codigo: codigoViejo, invitadaHaceDias: 10 });

    const antes = {
      activa: await hashDe(activa.id),
      suspendida: await hashDe(suspendida.id),
      pendiente: await hashDe(pendiente.id),
    };

    const respuestas: { status: number; json: Record<string, unknown> }[] = [];
    for (const rut of [inexistente, rutActiva, suspendida.rut, pendiente.rut]) {
      respuestas.push(await post('/auth/activar/codigo-nuevo', { rut }));
    }
    for (const r of respuestas) {
      expect(r.status).toBe(202);
      expect(r.json).toEqual({ ok: true });
    }

    // Solo la cuenta pendiente cambia de código.
    expect(await hashDe(activa.id)).toBe(antes.activa);
    expect(await hashDe(suspendida.id)).toBe(antes.suspendida);
    expect(await hashDe(pendiente.id)).not.toBe(antes.pendiente);

    // Y solo ella recibe un correo, con el texto de la invitación de su empresa.
    expect(buzon.para(activa.email)).toHaveLength(0);
    expect(buzon.para(suspendida.email)).toHaveLength(0);
    const correos = buzon.para(pendiente.email);
    expect(correos).toHaveLength(1);
    expect(correos[0]?.subject).toBe('Activa tu cuenta en Booster');
    expect(correos[0]?.text).toContain(empresa.legalName);
    expect(correos[0]?.text).toContain('https://app.test.invalid/activar');
    const codigoNuevo = codigoDelCorreo(correos[0]);
    expect(codigoNuevo).not.toBe(codigoViejo);

    // El código anterior deja de activar; el nuevo sí, aunque la invitación había vencido.
    const conViejo = await post('/auth/activar', {
      rut: pendiente.rut,
      codigo: codigoViejo,
      clave_numerica: '482913',
    });
    expect(conViejo.status).toBe(401);
    const conNuevo = await post('/auth/activar', {
      rut: pendiente.rut,
      codigo: codigoNuevo,
      clave_numerica: '482913',
    });
    expect(conNuevo.status).toBe(200);
    expect(conNuevo.json.activated).toBe(true);

    // Ya activada, un pedido más no emite nada.
    const despues = await post('/auth/activar/codigo-nuevo', { rut: pendiente.rut });
    expect(despues.json).toEqual({ ok: true });
    expect(buzon.para(pendiente.email)).toHaveLength(1);
  });

  test('la cuenta de un conductor recibe el código por sus canales (correo y WhatsApp)', async () => {
    const rut = rutAleatorio();
    const email = `conductor-${randomUUID().slice(0, 6)}@test.invalid`;
    const pinViejo = generateActivationPin();
    const [u] = await h.db
      .insert(schema.users)
      .values({
        firebaseUid: `pending-rut:${rut}`,
        email,
        phone: '+56922222222',
        fullName: 'Conductor Nuevo',
        rut,
        status: 'pendiente_verificacion',
        activationPinHash: hashActivationPin(pinViejo),
      })
      .returning();
    if (!u) {
      throw new Error('fixture: conductor');
    }
    await h.db.insert(schema.conductores).values({
      userId: u.id,
      empresaId: empresa.id,
      licenseClass: 'A5',
      licenseNumber: 'LIC-1',
      licenseExpiry: '2030-01-01',
    });

    const r = await post('/auth/activar/codigo-nuevo', { rut });
    expect(r.status).toBe(202);
    expect(r.json).toEqual({ ok: true });

    const correos = buzon.para(email);
    expect(correos).toHaveLength(1);
    expect(correos[0]?.subject).toBe('Activa tu cuenta de conductor en Booster');
    const pinNuevo = codigoDelCorreo(correos[0]);
    const hash = await hashDe(u.id);
    expect(hash).not.toBeNull();
    expect(verifyActivationPin(pinNuevo, hash ?? '')).toBe(true);
    expect(verifyActivationPin(pinViejo, hash ?? '')).toBe(false);
    expect(whatsapp.enviados.filter((w) => w.to === '+56922222222')).toHaveLength(1);
  });

  // El código del personal lo emite solo el panel (`.specs/acceso-panel-plataforma`
  // SC9): la misma respuesta, sin tocar el código del panel ni enviar nada.
  test('personal de Booster: misma respuesta y su código del panel no se toca', async () => {
    async function personal(venceEn: Date) {
      const rut = rutAleatorio();
      const email = `personal-${randomUUID().slice(0, 6)}@test.invalid`;
      const [u] = await h.db
        .insert(schema.users)
        .values({
          firebaseUid: `pending-rut:${rut}`,
          email,
          fullName: 'Persona Booster',
          rut,
          status: 'pendiente_verificacion',
          isPlatformAdmin: true,
          activationPinHash: hashActivationPin('444444'),
          activacionVenceEn: venceEn,
        })
        .returning();
      if (!u) {
        throw new Error('fixture: personal');
      }
      return { id: u.id, rut, email };
    }

    const vigente = await personal(new Date(Date.now() + 3 * DIAS));
    const vencida = await personal(new Date(Date.now() - DIAS));
    const antes = { vigente: await hashDe(vigente.id), vencida: await hashDe(vencida.id) };

    for (const p of [vigente, vencida]) {
      const r = await post('/auth/activar/codigo-nuevo', { rut: p.rut });
      expect(r.status).toBe(202);
      expect(r.json).toEqual({ ok: true });
    }

    expect(buzon.para(vigente.email)).toHaveLength(0);
    expect(buzon.para(vencida.email)).toHaveLength(0);
    expect(await hashDe(vigente.id)).toBe(antes.vigente);
    expect(await hashDe(vencida.id)).toBe(antes.vencida);

    // El código del panel sigue sirviendo.
    const activada = await post('/auth/activar', {
      rut: vigente.rut,
      codigo: '444444',
      clave_numerica: '482913',
    });
    expect(activada.status).toBe(200);
  });

  test('el límite por RUT responde 429 y no se reinicia con cada respuesta 202', async () => {
    const redis = new Redis({
      host: process.env.REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.REDIS_PORT ?? 6379),
      maxRetriesPerRequest: 1,
    });
    try {
      const prefijo = `rl:test-codigo-nuevo:${randomUUID()}:`;
      const rateLimit = createRateLimitPinMiddleware({
        redis,
        logger,
        ...LIMITES_CODIGO_NUEVO,
        keyPrefix: prefijo,
        ipKeyPrefix: `${prefijo}ip:`,
      });
      const a = app(rateLimit);
      const pendiente = await personaInvitada({ codigo: '555555', invitadaHaceDias: 1 });

      const estados: number[] = [];
      for (let i = 0; i <= LIMITES_CODIGO_NUEVO.limitPerRut; i++) {
        estados.push((await post('/auth/activar/codigo-nuevo', { rut: pendiente.rut }, a)).status);
      }
      expect(estados.slice(0, LIMITES_CODIGO_NUEVO.limitPerRut).every((s) => s === 202)).toBe(true);
      expect(estados.at(-1)).toBe(429);
      // Los correos no pasan del límite.
      expect(buzon.para(pendiente.email)).toHaveLength(LIMITES_CODIGO_NUEVO.limitPerRut);
    } finally {
      redis.disconnect();
    }
  });
});
