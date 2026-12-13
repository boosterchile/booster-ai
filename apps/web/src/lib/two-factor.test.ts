import type { Auth, MultiFactorResolver, TotpSecret } from 'firebase/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `.specs/mfa-admin-plataforma` SC10, SC13 — helpers TOTP sobre el SDK de
 * Firebase. El SDK se mockea: lo que se prueba es qué se le pide (secreto,
 * assertion de enrolamiento o de ingreso con el código del usuario) y cómo se
 * traducen sus errores.
 */

const getSessionMock = vi.fn();
const enrollMock = vi.fn();
const unenrollMock = vi.fn();
const enrolledFactorsMock = vi.fn(
  () => [] as Array<{ uid: string; displayName?: string | null; factorId: string }>,
);
const generateSecretMock = vi.fn();
const assertionForEnrollmentMock = vi.fn(() => ({ kind: 'enroll-assertion' }));
const assertionForSignInMock = vi.fn(() => ({ kind: 'signin-assertion' }));
const getMultiFactorResolverMock = vi.fn();
const sendEmailVerificationMock = vi.fn();

vi.mock('firebase/auth', () => ({
  multiFactor: vi.fn(() => ({
    getSession: getSessionMock,
    enroll: enrollMock,
    unenroll: unenrollMock,
    get enrolledFactors() {
      return enrolledFactorsMock();
    },
  })),
  TotpMultiFactorGenerator: {
    FACTOR_ID: 'totp',
    generateSecret: generateSecretMock,
    assertionForEnrollment: assertionForEnrollmentMock,
    assertionForSignIn: assertionForSignInMock,
  },
  getMultiFactorResolver: getMultiFactorResolverMock,
  sendEmailVerification: sendEmailVerificationMock,
}));

const {
  completarEnrolamientoTotp,
  completarIngresoTotp,
  enviarVerificacionCorreo,
  iniciarEnrolamientoTotp,
  listarFactores,
  mensajeDeFalla,
  quitarFactor,
  resolverDeSegundoFactor,
} = await import('./two-factor.js');

const getIdTokenMock = vi.fn();

function makeAuth(
  currentUser: { uid: string; email?: string | null } | null = {
    uid: 'u1',
    email: 'ana@boosterchile.com',
  },
): Auth {
  return {
    currentUser: currentUser ? { ...currentUser, getIdToken: getIdTokenMock } : null,
  } as never;
}

function errorFirebase(code: string, message = code): Error {
  return Object.assign(new Error(message), { code });
}

const SECRETO = {
  secretKey: 'JBSWY3DPEHPK3PXP',
  generateQrCodeUrl: vi.fn(
    (cuenta: string, emisor: string) =>
      `otpauth://totp/${emisor}:${cuenta}?secret=JBSWY3DPEHPK3PXP`,
  ),
} as unknown as TotpSecret;

beforeEach(() => {
  vi.clearAllMocks();
  enrolledFactorsMock.mockReturnValue([]);
});

describe('listarFactores', () => {
  it('sin sesión → []', () => {
    expect(listarFactores(makeAuth(null))).toEqual([]);
  });

  it('mapea los factores enrolados', () => {
    enrolledFactorsMock.mockReturnValue([
      { uid: 'f1', displayName: 'App autenticadora', factorId: 'totp' },
      { uid: 'f2', factorId: 'phone' },
    ]);
    expect(listarFactores(makeAuth())).toEqual([
      { uid: 'f1', displayName: 'App autenticadora', factorId: 'totp' },
      { uid: 'f2', displayName: null, factorId: 'phone' },
    ]);
  });
});

describe('iniciarEnrolamientoTotp', () => {
  it('sin sesión → sin_sesion', async () => {
    expect(await iniciarEnrolamientoTotp(makeAuth(null))).toEqual({
      ok: false,
      motivo: 'sin_sesion',
    });
  });

  it('genera el secreto con la sesión MFA y entrega QR (correo + emisor Booster) y clave', async () => {
    getSessionMock.mockResolvedValueOnce({ sesion: 'mfa' });
    generateSecretMock.mockResolvedValueOnce(SECRETO);
    const r = await iniciarEnrolamientoTotp(makeAuth());
    expect(generateSecretMock).toHaveBeenCalledWith({ sesion: 'mfa' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.claveSecreta).toBe('JBSWY3DPEHPK3PXP');
      expect(r.urlQr).toBe('otpauth://totp/Booster:ana@boosterchile.com?secret=JBSWY3DPEHPK3PXP');
      expect(r.secreto).toBe(SECRETO);
    }
  });

  it.each([
    ['auth/unverified-email', 'correo_sin_verificar'],
    ['auth/requires-recent-login', 'sesion_antigua'],
    ['auth/unsupported-first-factor', 'primer_factor_no_soportado'],
    ['auth/operation-not-allowed', 'desconocido'],
  ])('error %s → motivo %s', async (code, motivo) => {
    getSessionMock.mockRejectedValueOnce(errorFirebase(code));
    const r = await iniciarEnrolamientoTotp(makeAuth());
    expect(r).toEqual(expect.objectContaining({ ok: false, motivo }));
  });
});

describe('completarEnrolamientoTotp', () => {
  it('sin sesión → sin_sesion', async () => {
    const r = await completarEnrolamientoTotp({
      auth: makeAuth(null),
      secreto: SECRETO,
      codigo: '123456',
    });
    expect(r).toEqual({ ok: false, motivo: 'sin_sesion' });
  });

  it('enrola con el código del usuario y renueva el ID token', async () => {
    enrollMock.mockResolvedValueOnce(undefined);
    getIdTokenMock.mockResolvedValueOnce('nuevo-token');
    const r = await completarEnrolamientoTotp({
      auth: makeAuth(),
      secreto: SECRETO,
      codigo: '123456',
    });
    expect(r).toEqual({ ok: true });
    expect(assertionForEnrollmentMock).toHaveBeenCalledWith(SECRETO, '123456');
    expect(enrollMock).toHaveBeenCalledWith({ kind: 'enroll-assertion' }, 'App autenticadora');
    expect(getIdTokenMock).toHaveBeenCalledWith(true);
  });

  it('código incorrecto → codigo_invalido, sin renovar token', async () => {
    enrollMock.mockRejectedValueOnce(errorFirebase('auth/invalid-verification-code'));
    const r = await completarEnrolamientoTotp({
      auth: makeAuth(),
      secreto: SECRETO,
      codigo: '000000',
    });
    expect(r).toEqual(expect.objectContaining({ ok: false, motivo: 'codigo_invalido' }));
    expect(getIdTokenMock).not.toHaveBeenCalled();
  });

  it('enrolado pero falla el refresco del token → igual ok (el factor ya quedó)', async () => {
    enrollMock.mockResolvedValueOnce(undefined);
    getIdTokenMock.mockRejectedValueOnce(errorFirebase('auth/network-request-failed'));
    const r = await completarEnrolamientoTotp({
      auth: makeAuth(),
      secreto: SECRETO,
      codigo: '123456',
    });
    expect(r).toEqual({ ok: true });
  });
});

describe('quitarFactor', () => {
  it('quita el factor pedido', async () => {
    unenrollMock.mockResolvedValueOnce(undefined);
    expect(await quitarFactor({ auth: makeAuth(), factorUid: 'f1' })).toEqual({ ok: true });
    expect(unenrollMock).toHaveBeenCalledWith('f1');
  });

  it('sesión antigua → sesion_antigua', async () => {
    unenrollMock.mockRejectedValueOnce(errorFirebase('auth/requires-recent-login'));
    const r = await quitarFactor({ auth: makeAuth(), factorUid: 'f1' });
    expect(r).toEqual(expect.objectContaining({ ok: false, motivo: 'sesion_antigua' }));
  });

  it('sin sesión → sin_sesion', async () => {
    expect(await quitarFactor({ auth: makeAuth(null), factorUid: 'f1' })).toEqual({
      ok: false,
      motivo: 'sin_sesion',
    });
  });
});

describe('enviarVerificacionCorreo', () => {
  it('envía el correo de verificación al usuario en sesión', async () => {
    sendEmailVerificationMock.mockResolvedValueOnce(undefined);
    expect(await enviarVerificacionCorreo(makeAuth())).toEqual({ ok: true });
    expect(sendEmailVerificationMock).toHaveBeenCalledTimes(1);
  });

  it('falla de red → desconocido', async () => {
    sendEmailVerificationMock.mockRejectedValueOnce(new Error('red'));
    const r = await enviarVerificacionCorreo(makeAuth());
    expect(r).toEqual(expect.objectContaining({ ok: false, motivo: 'desconocido' }));
  });
});

describe('resolverDeSegundoFactor', () => {
  it('auth/multi-factor-auth-required → resolver de Firebase', () => {
    const resolver = { hints: [] };
    getMultiFactorResolverMock.mockReturnValueOnce(resolver);
    const err = errorFirebase('auth/multi-factor-auth-required');
    const auth = makeAuth();
    expect(resolverDeSegundoFactor(auth, err)).toBe(resolver);
    expect(getMultiFactorResolverMock).toHaveBeenCalledWith(auth, err);
  });

  it('otro error → null', () => {
    expect(resolverDeSegundoFactor(makeAuth(), errorFirebase('auth/invalid-credential'))).toBe(
      null,
    );
    expect(resolverDeSegundoFactor(makeAuth(), 'texto')).toBe(null);
    expect(getMultiFactorResolverMock).not.toHaveBeenCalled();
  });
});

describe('completarIngresoTotp', () => {
  function resolver(
    hints: Array<{ uid: string; factorId: string }>,
    resolveSignIn = vi.fn(),
  ): MultiFactorResolver {
    return { hints, resolveSignIn } as unknown as MultiFactorResolver;
  }

  it('usa el factor TOTP y el código del usuario', async () => {
    const resolveSignIn = vi.fn().mockResolvedValueOnce({ user: { uid: 'u1' } });
    const r = await completarIngresoTotp({
      resolver: resolver(
        [
          { uid: 'f-phone', factorId: 'phone' },
          { uid: 'f-totp', factorId: 'totp' },
        ],
        resolveSignIn,
      ),
      codigo: '654321',
    });
    expect(r).toEqual({ ok: true });
    expect(assertionForSignInMock).toHaveBeenCalledWith('f-totp', '654321');
    expect(resolveSignIn).toHaveBeenCalledWith({ kind: 'signin-assertion' });
  });

  it('cuenta sin factor TOTP → sin_totp', async () => {
    const r = await completarIngresoTotp({
      resolver: resolver([{ uid: 'f-phone', factorId: 'phone' }]),
      codigo: '654321',
    });
    expect(r).toEqual({ ok: false, motivo: 'sin_totp' });
  });

  it('código incorrecto → codigo_invalido', async () => {
    const resolveSignIn = vi
      .fn()
      .mockRejectedValueOnce(errorFirebase('auth/invalid-verification-code'));
    const r = await completarIngresoTotp({
      resolver: resolver([{ uid: 'f-totp', factorId: 'totp' }], resolveSignIn),
      codigo: '000000',
    });
    expect(r).toEqual(expect.objectContaining({ ok: false, motivo: 'codigo_invalido' }));
  });

  it.each([
    'auth/invalid-multi-factor-session',
    'auth/missing-multi-factor-session',
    'auth/code-expired',
  ])('sesión del segundo paso vencida (%s) → sesion_mfa_vencida', async (code) => {
    const resolveSignIn = vi.fn().mockRejectedValueOnce(errorFirebase(code));
    const r = await completarIngresoTotp({
      resolver: resolver([{ uid: 'f-totp', factorId: 'totp' }], resolveSignIn),
      codigo: '123456',
    });
    expect(r).toEqual(expect.objectContaining({ ok: false, motivo: 'sesion_mfa_vencida' }));
  });
});

describe('mensajeDeFalla', () => {
  it('cada motivo tiene texto en español', () => {
    expect(mensajeDeFalla('codigo_invalido')).toMatch(/código no es correcto/);
    expect(mensajeDeFalla('correo_sin_verificar')).toMatch(/verifica tu correo/);
    expect(mensajeDeFalla('sesion_antigua')).toMatch(/cierra sesión y vuelve a entrar/);
    expect(mensajeDeFalla('primer_factor_no_soportado')).toMatch(/correo y tu clave/);
    expect(mensajeDeFalla('sin_totp')).toMatch(/app autenticadora/);
    expect(mensajeDeFalla('sin_sesion')).toMatch(/iniciar sesión/);
    expect(mensajeDeFalla('desconocido')).toMatch(/error/);
    expect(mensajeDeFalla('sesion_mfa_vencida')).toMatch(/Volver.*correo y tu clave/);
  });
});
