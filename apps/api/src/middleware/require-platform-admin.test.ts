import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `.specs/mfa-admin-plataforma` SC1–SC4: con `MFA_ADMIN_PLATAFORMA_OBLIGATORIO`
 * encendido, toda ruta admin exige que el ID token traiga
 * `firebase.sign_in_second_factor`. Con el flag apagado nada cambia.
 *
 * La referencia es el claim que Firebase pone en el ID token tras un ingreso
 * con segundo factor (`firebase.sign_in_second_factor: 'totp'`), no la
 * implementación del guard.
 */

const configMock = vi.hoisted(() => ({
  BOOSTER_PLATFORM_ADMIN_EMAILS: ['dev@boosterchile.com'] as string[],
  MFA_ADMIN_PLATAFORMA_OBLIGATORIO: false,
}));
vi.mock('../config.js', () => ({ config: configMock }));

const { requirePlatformAdmin } = await import('./require-platform-admin.js');

interface Sesion {
  user?: { email: string | null; isPlatformAdmin?: boolean; status?: string };
  /** Claims del ID token tal como los deja `firebase-auth.ts` en `custom`. */
  tokenClaims?: Record<string, unknown>;
}

function app(sesion: Sesion, opts: { featureFlag?: boolean } = {}) {
  const a = new Hono();
  a.use('*', async (c, next) => {
    if (sesion.user) {
      c.set('userContext' as never, { user: { id: 'u-1', ...sesion.user } } as never);
    }
    if (sesion.tokenClaims) {
      c.set(
        'firebaseClaims' as never,
        {
          uid: 'fb-1',
          email: sesion.user?.email ?? undefined,
          emailVerified: true,
          name: undefined,
          picture: undefined,
          custom: sesion.tokenClaims,
        } as never,
      );
    }
    await next();
  });
  a.get('/admin/algo', (c) => {
    const auth = requirePlatformAdmin(c, opts);
    if (!auth.ok) {
      return auth.response;
    }
    return c.json({ ok: true, admin: auth.adminEmail });
  });
  return a;
}

async function codigo(res: Response): Promise<string | undefined> {
  const body = (await res.json()) as { code?: string };
  return body.code;
}

const ADMIN = { email: 'dev@boosterchile.com' };
const ADMIN_MARCADO = {
  email: 'ana.soto@boosterchile.com',
  isPlatformAdmin: true,
  status: 'activo',
};
const SIN_SEGUNDO_FACTOR = { firebase: { sign_in_provider: 'password' } };
const CON_TOTP = {
  firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' },
};

beforeEach(() => {
  configMock.MFA_ADMIN_PLATAFORMA_OBLIGATORIO = false;
});

describe('requirePlatformAdmin — flag apagado (SC1)', () => {
  it('flag apagado: admin sin segundo factor pasa', async () => {
    const res = await app({ user: ADMIN, tokenClaims: SIN_SEGUNDO_FACTOR }).request('/admin/algo');
    expect(res.status).toBe(200);
  });

  it('flag apagado: admin sin claims de Firebase en el contexto pasa', async () => {
    const res = await app({ user: ADMIN }).request('/admin/algo');
    expect(res.status).toBe(200);
  });
});

describe('requirePlatformAdmin — flag encendido (SC2–SC4)', () => {
  beforeEach(() => {
    configMock.MFA_ADMIN_PLATAFORMA_OBLIGATORIO = true;
  });

  it('flag encendido: admin sin segundo factor → 403 mfa_requerido', async () => {
    const res = await app({ user: ADMIN, tokenClaims: SIN_SEGUNDO_FACTOR }).request('/admin/algo');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'mfa_requerido', code: 'mfa_requerido' });
  });

  it('flag encendido: admin marcado sin segundo factor → 403 mfa_requerido', async () => {
    const res = await app({ user: ADMIN_MARCADO, tokenClaims: SIN_SEGUNDO_FACTOR }).request(
      '/admin/algo',
    );
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe('mfa_requerido');
  });

  it('flag encendido: admin sin claims de Firebase en el contexto → 403 mfa_requerido', async () => {
    const res = await app({ user: ADMIN }).request('/admin/algo');
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe('mfa_requerido');
  });

  it.each([
    ['segundo factor vacío', { firebase: { sign_in_second_factor: '' } }],
    ['segundo factor no string', { firebase: { sign_in_second_factor: true } }],
    ['firebase no objeto', { firebase: 'totp' }],
    ['claim en la raíz y no en firebase', { sign_in_second_factor: 'totp' }],
  ])('flag encendido: token malformado (%s) → 403 mfa_requerido', async (_caso, claims) => {
    const res = await app({ user: ADMIN, tokenClaims: claims }).request('/admin/algo');
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe('mfa_requerido');
  });

  it('flag encendido: admin con TOTP pasa', async () => {
    const res = await app({ user: ADMIN, tokenClaims: CON_TOTP }).request('/admin/algo');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, admin: 'dev@boosterchile.com' });
  });

  it('flag encendido: admin marcado con TOTP pasa', async () => {
    const res = await app({ user: ADMIN_MARCADO, tokenClaims: CON_TOTP }).request('/admin/algo');
    expect(res.status).toBe(200);
  });

  it('flag encendido: no admin sigue recibiendo 403 forbidden_platform_admin', async () => {
    const res = await app({
      user: { email: 'otra@empresa.cl' },
      tokenClaims: SIN_SEGUNDO_FACTOR,
    }).request('/admin/algo');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden_platform_admin' });
  });

  it('flag encendido: no admin con TOTP sigue recibiendo 403 forbidden_platform_admin', async () => {
    const res = await app({ user: { email: 'otra@empresa.cl' }, tokenClaims: CON_TOTP }).request(
      '/admin/algo',
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden_platform_admin' });
  });

  it('flag encendido: sin sesión → 401', async () => {
    const res = await app({}).request('/admin/algo');
    expect(res.status).toBe(401);
  });

  it('flag encendido: kill-switch de la ruta apagado → 503 antes que mfa', async () => {
    const res = await app(
      { user: ADMIN, tokenClaims: SIN_SEGUNDO_FACTOR },
      { featureFlag: false },
    ).request('/admin/algo');
    expect(res.status).toBe(503);
  });
});
