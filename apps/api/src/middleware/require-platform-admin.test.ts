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
  user?: {
    email: string | null;
    isPlatformAdmin?: boolean;
    status?: string;
    rolPersonalBooster?: string | null;
  };
  /** Claims del ID token tal como los deja `firebase-auth.ts` en `custom`. */
  tokenClaims?: Record<string, unknown>;
}

function app(
  sesion: Sesion,
  opts: {
    featureFlag?: boolean;
    permiso?: 'gestionar_personal' | 'descargar_informe_recorrido';
  } = {},
) {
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
    return c.json({ ok: true, admin: auth.adminEmail, rol: auth.rol });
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
    expect(await res.json()).toEqual({
      ok: true,
      admin: 'dev@boosterchile.com',
      rol: 'administrador',
    });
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

/**
 * `.specs/roles-personal-booster/spec.md`, criterio 3 (ADR-102). La referencia
 * es la tabla de D1: los dos permisos son solo del administrador.
 */
describe('requirePlatformAdmin — opción permiso (roles-personal-booster, criterio 3)', () => {
  const ADMINISTRADOR = { ...ADMIN_MARCADO, rolPersonalBooster: 'administrador' };
  const OPERACIONES = {
    email: 'operaciones@boosterchile.com',
    isPlatformAdmin: true,
    status: 'activo',
    rolPersonalBooster: 'operaciones',
  };
  const MARCADA_SIN_ROL = {
    email: 'sin.rol@boosterchile.com',
    isPlatformAdmin: true,
    status: 'activo',
    rolPersonalBooster: null,
  };
  const PIDE = { permiso: 'descargar_informe_recorrido' } as const;

  it('operaciones → 403 permiso_requerido con el nombre del permiso', async () => {
    const res = await app({ user: OPERACIONES }, PIDE).request('/admin/algo');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'permiso_requerido',
      code: 'permiso_requerido',
      permiso: 'descargar_informe_recorrido',
    });
  });

  it('marcada sin rol → 403 permiso_requerido (cuenta como operaciones)', async () => {
    const res = await app({ user: MARCADA_SIN_ROL }, { permiso: 'gestionar_personal' }).request(
      '/admin/algo',
    );
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe('permiso_requerido');
  });

  it('administrador pasa y la respuesta del guard trae su rol', async () => {
    const res = await app({ user: ADMINISTRADOR }, PIDE).request('/admin/algo');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      admin: 'ana.soto@boosterchile.com',
      rol: 'administrador',
    });
  });

  it('un correo de la lista de respaldo pasa, también con rol operaciones guardado', async () => {
    const res = await app({ user: { ...ADMIN, rolPersonalBooster: 'operaciones' } }, PIDE).request(
      '/admin/algo',
    );
    expect(res.status).toBe(200);
  });

  it('quien no es del personal recibe forbidden_platform_admin, no permiso_requerido', async () => {
    const res = await app(
      { user: { email: 'otra@empresa.cl', rolPersonalBooster: 'administrador' } },
      PIDE,
    ).request('/admin/algo');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden_platform_admin' });
  });

  it('sin sesión → 401', async () => {
    const res = await app({}, PIDE).request('/admin/algo');
    expect(res.status).toBe(401);
  });

  it('con el interruptor de la ruta apagado, 503 va antes que permiso_requerido', async () => {
    const res = await app({ user: OPERACIONES }, { ...PIDE, featureFlag: false }).request(
      '/admin/algo',
    );
    expect(res.status).toBe(503);
  });

  it('con el segundo factor exigido y sin él, mfa_requerido va antes que permiso_requerido', async () => {
    configMock.MFA_ADMIN_PLATAFORMA_OBLIGATORIO = true;
    const sinFactor = await app(
      { user: OPERACIONES, tokenClaims: SIN_SEGUNDO_FACTOR },
      PIDE,
    ).request('/admin/algo');
    expect(sinFactor.status).toBe(403);
    expect(await codigo(sinFactor)).toBe('mfa_requerido');

    const conFactor = await app({ user: OPERACIONES, tokenClaims: CON_TOTP }, PIDE).request(
      '/admin/algo',
    );
    expect(conFactor.status).toBe(403);
    expect(await codigo(conFactor)).toBe('permiso_requerido');
  });

  it.each([
    ['administrador', ADMINISTRADOR, 'administrador'],
    ['operaciones', OPERACIONES, 'operaciones'],
    ['marcada sin rol', MARCADA_SIN_ROL, 'operaciones'],
  ] as const)('sin la opción permiso, %s pasa como hoy', async (_caso, user, rol) => {
    const res = await app({ user }).request('/admin/algo');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, admin: user.email, rol });
  });
});
