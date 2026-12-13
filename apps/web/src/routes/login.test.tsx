import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const useAuthMock = vi.fn();
const signInWithGoogleMock = vi.fn();
const signInWithEmailMock = vi.fn();
const signUpWithEmailMock = vi.fn();
const requestPasswordResetMock = vi.fn();
const resolverSegundoFactorDeIngresoMock = vi.fn((_err: unknown): unknown => null);
vi.mock('../hooks/use-auth.js', () => ({
  useAuth: useAuthMock,
  signInWithGoogle: signInWithGoogleMock,
  signInWithEmail: signInWithEmailMock,
  signUpWithEmail: signUpWithEmailMock,
  requestPasswordReset: requestPasswordResetMock,
  resolverSegundoFactorDeIngreso: (err: unknown) => resolverSegundoFactorDeIngresoMock(err),
}));

const completarIngresoTotpMock = vi.fn();
vi.mock('../lib/two-factor.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/two-factor.js')>();
  return { mensajeDeFalla: real.mensajeDeFalla, completarIngresoTotp: completarIngresoTotpMock };
});

const navigateMock = vi.fn();
const useSearchMock = vi.fn(() => ({}));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useSearch: () => useSearchMock(),
  // B1 (review final W1.5) — LoginRoute navega con `href` (no `to`) para
  // que un `postLoginTarget` con `?query` embebido (ej.
  // `/onboarding-admin?token=...`) sobreviva el round-trip. Ver
  // `login-post-login-redirect.test.tsx` para el test con router real que
  // prueba el mecanismo sin mockear el router.
  Navigate: ({ href, to }: { href?: string; to?: string }) => (
    <div data-testid="navigate" data-href={href} data-to={to} />
  ),
}));

// ADR-035 Wave 4 PR 2 — el LoginRoute lee `auth_universal_v1_activated`
// via useFeatureFlags(). Por default mockeamos el flag OFF para que estos
// tests sigan validando el flow legacy (Google + email/password). Los
// tests del flow universal están en `components/login/LoginUniversal.test.tsx`.
const useFeatureFlagsMock = vi.fn(() => ({
  flags: {
    auth_universal_v1_activated: false,
    wake_word_voice_activated: false,
    matching_algorithm_v2_activated: false,
  },
  isLoading: false,
  isError: false,
}));
vi.mock('../hooks/use-feature-flags.js', () => ({
  useFeatureFlags: () => useFeatureFlagsMock(),
}));

const { LoginRoute } = await import('./login.js');

beforeEach(() => {
  vi.clearAllMocks();
  // vi.clearAllMocks() no revierte mockReturnValue (solo mockReturnValueOnce
  // y el historial de calls) — reset explícito para que un override de
  // useSearchMock en un test no filtre al siguiente.
  useSearchMock.mockReturnValue({});
  resolverSegundoFactorDeIngresoMock.mockReturnValue(null);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('LoginRoute — auth state', () => {
  it('user presente → redirige a /app', () => {
    useAuthMock.mockReturnValue({ user: { uid: 'u' }, loading: false });
    render(<LoginRoute />);
    expect(screen.getByTestId('navigate')).toHaveAttribute('data-href', '/app');
  });

  it('user presente + ?redirect= → honra el redirect en vez de /app incondicional (B1 login.tsx:83)', () => {
    useAuthMock.mockReturnValue({ user: { uid: 'u' }, loading: false });
    useSearchMock.mockReturnValue({ redirect: '/onboarding-admin?token=xyz789' });
    render(<LoginRoute />);
    expect(screen.getByTestId('navigate')).toHaveAttribute(
      'data-href',
      '/onboarding-admin?token=xyz789',
    );
  });

  it('user null + loading → render form', () => {
    useAuthMock.mockReturnValue({ user: null, loading: false });
    render(<LoginRoute />);
    expect(screen.getByRole('button', { name: /Continuar con Google/ })).toBeInTheDocument();
  });
});

describe('LoginRoute — iOS PWA', () => {
  it('el header reserva el inset superior sumado a su padding (pt-safe-4)', () => {
    useAuthMock.mockReturnValue({ user: null, loading: false });
    render(<LoginRoute />);
    expect(screen.getByRole('banner')).toHaveClass('pt-safe-4');
  });
});

describe('LoginRoute — link a solicitar-acceso', () => {
  it('muestra el link "Solicita acceso" apuntando a /solicitar-acceso', () => {
    useAuthMock.mockReturnValue({ user: null, loading: false });
    render(<LoginRoute />);
    const link = screen.getByTestId('login-link-solicitar-acceso');
    expect(link).toHaveAttribute('href', '/solicitar-acceso');
  });
});

describe('LoginRoute — escape hatch ?legacy=1 con el flujo universal ON', () => {
  // TanStack Router parsea los search params con semántica JSON: `?legacy=1`
  // llega como el NÚMERO 1, no como el string '1'. El escape hatch debe
  // aceptar ambos (y `true`), si no la pantalla `needs-rotation` de
  // LoginUniversal ("Usar método anterior" → /login?legacy=1) es un callejón
  // sin salida para quien todavía no tiene clave numérica.
  const FLAGS_UNIVERSAL_ON = {
    flags: {
      auth_universal_v1_activated: true,
      wake_word_voice_activated: false,
      matching_algorithm_v2_activated: false,
    },
    isLoading: false,
    isError: false,
  };

  beforeEach(() => {
    useAuthMock.mockReturnValue({ user: null, loading: false });
    useFeatureFlagsMock.mockReturnValue(FLAGS_UNIVERSAL_ON);
  });
  afterEach(() => {
    useFeatureFlagsMock.mockReturnValue({
      flags: {
        auth_universal_v1_activated: false,
        wake_word_voice_activated: false,
        matching_algorithm_v2_activated: false,
      },
      isLoading: false,
      isError: false,
    });
  });

  it('sin ?legacy → flujo universal (no aparece el botón de Google)', () => {
    render(<LoginRoute />);
    expect(screen.queryByRole('button', { name: /Continuar con Google/ })).not.toBeInTheDocument();
  });

  it.each([
    ['número 1 (como lo entrega el router)', 1],
    ['string "1"', '1'],
    ['boolean true', true],
  ])('?legacy como %s → fuerza el formulario legacy (correo + Google)', (_label, legacy) => {
    useSearchMock.mockReturnValue({ legacy });
    render(<LoginRoute />);
    expect(screen.getByRole('button', { name: /Continuar con Google/ })).toBeInTheDocument();
  });

  it('?legacy=0 NO fuerza el legacy', () => {
    useSearchMock.mockReturnValue({ legacy: 0 });
    render(<LoginRoute />);
    expect(screen.queryByRole('button', { name: /Continuar con Google/ })).not.toBeInTheDocument();
  });
});

describe('LoginRoute — flags cargando (anti-flash)', () => {
  const DEFAULT_FLAGS = {
    flags: {
      auth_universal_v1_activated: false,
      wake_word_voice_activated: false,
      matching_algorithm_v2_activated: false,
    },
    isLoading: false,
    isError: false,
  };

  it('mientras los flags cargan, muestra loader — no el form legacy ni el universal', () => {
    useAuthMock.mockReturnValue({ user: null, loading: false });
    useFeatureFlagsMock.mockReturnValue({ ...DEFAULT_FLAGS, isLoading: true });
    try {
      render(<LoginRoute />);
      // Loader presente; NO el form legacy (botón Google) — evita el parpadeo
      // del email/password antes de que el flag conmute a RUT+clave.
      expect(screen.getByRole('status')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /Continuar con Google/ }),
      ).not.toBeInTheDocument();
    } finally {
      // Restaurar el default (otros tests asumen flag OFF, no loading).
      useFeatureFlagsMock.mockReturnValue(DEFAULT_FLAGS);
    }
  });
});

describe('LoginRoute — Google sign in', () => {
  it('click Google → signInWithGoogle + navigate /app', async () => {
    useAuthMock.mockReturnValue({ user: null, loading: false });
    signInWithGoogleMock.mockResolvedValueOnce(undefined);
    render(<LoginRoute />);
    fireEvent.click(screen.getByRole('button', { name: /Continuar con Google/ }));
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/app', href: '/app' }));
  });

  it('Google + ?redirect= → navigate al redirect en vez de /app', async () => {
    useSearchMock.mockReturnValue({ redirect: '/onboarding-admin?token=xyz789' });
    signInWithGoogleMock.mockResolvedValueOnce(undefined);
    render(<LoginRoute />);
    fireEvent.click(screen.getByRole('button', { name: /Continuar con Google/ }));
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith({
        to: '/onboarding-admin?token=xyz789',
        href: '/onboarding-admin?token=xyz789',
      }),
    );
  });

  it('Google popup cancelado → no error visible', async () => {
    useAuthMock.mockReturnValue({ user: null, loading: false });
    signInWithGoogleMock.mockRejectedValueOnce(
      Object.assign(new Error(''), { code: 'auth/popup-closed-by-user' }),
    );
    render(<LoginRoute />);
    fireEvent.click(screen.getByRole('button', { name: /Continuar con Google/ }));
    await waitFor(() => expect(signInWithGoogleMock).toHaveBeenCalled());
    expect(screen.queryByText(/No pudimos iniciar sesión/)).not.toBeInTheDocument();
  });

  it('Google error otro código → muestra mensaje genérico', async () => {
    useAuthMock.mockReturnValue({ user: null, loading: false });
    signInWithGoogleMock.mockRejectedValueOnce(
      Object.assign(new Error(''), { code: 'auth/network-request-failed' }),
    );
    render(<LoginRoute />);
    fireEvent.click(screen.getByRole('button', { name: /Continuar con Google/ }));
    expect(await screen.findByText(/Sin conexión a internet/)).toBeInTheDocument();
  });
});

describe('LoginRoute — sign in con email/password', () => {
  beforeEach(() => {
    useAuthMock.mockReturnValue({ user: null, loading: false });
  });

  it('email inválido → error en input email', async () => {
    render(<LoginRoute />);
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'no-email' } });
    fireEvent.change(screen.getByLabelText(/^Contraseña/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Entrar/ }));
    expect(await screen.findByText(/Email inválido/)).toBeInTheDocument();
  });

  it('password < 6 → error password', async () => {
    render(<LoginRoute />);
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'a@b.cl' } });
    fireEvent.change(screen.getByLabelText(/Contraseña/), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: /Entrar/ }));
    expect(await screen.findByText(/Mínimo 6 caracteres/)).toBeInTheDocument();
  });

  it('happy → signInWithEmail + navigate', async () => {
    signInWithEmailMock.mockResolvedValueOnce(undefined);
    render(<LoginRoute />);
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'a@b.cl' } });
    fireEvent.change(screen.getByLabelText(/^Contraseña/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Entrar/ }));
    await waitFor(() => expect(signInWithEmailMock).toHaveBeenCalledWith('a@b.cl', '123456'));
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/app', href: '/app' }));
  });

  it('happy con ?redirect= (W1.3 — retorno desde onboarding-admin) → navigate al redirect en vez de /app', async () => {
    signInWithEmailMock.mockResolvedValueOnce(undefined);
    useSearchMock.mockReturnValue({ redirect: '/onboarding-admin?token=xyz789' });
    render(<LoginRoute />);
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'a@b.cl' } });
    fireEvent.change(screen.getByLabelText(/^Contraseña/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Entrar/ }));
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith({
        to: '/onboarding-admin?token=xyz789',
        href: '/onboarding-admin?token=xyz789',
      }),
    );
  });

  it('redirect no relativo (posible open-redirect) → ignora y navega a /app', async () => {
    signInWithEmailMock.mockResolvedValueOnce(undefined);
    useSearchMock.mockReturnValue({ redirect: 'https://evil.example/phish' });
    render(<LoginRoute />);
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'a@b.cl' } });
    fireEvent.change(screen.getByLabelText(/^Contraseña/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Entrar/ }));
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/app', href: '/app' }));
  });

  it('error wrong-password → mensaje traducido', async () => {
    signInWithEmailMock.mockRejectedValueOnce(
      Object.assign(new Error(''), { code: 'auth/wrong-password' }),
    );
    render(<LoginRoute />);
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'a@b.cl' } });
    fireEvent.change(screen.getByLabelText(/^Contraseña/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Entrar/ }));
    expect(await screen.findByText(/Contraseña incorrecta/)).toBeInTheDocument();
  });
});

describe('LoginRoute — sign up mode', () => {
  beforeEach(() => {
    useAuthMock.mockReturnValue({ user: null, loading: false });
  });

  it('switch a sign-up → muestra campo Nombre', () => {
    render(<LoginRoute />);
    fireEvent.click(screen.getByRole('button', { name: /Crea una/ }));
    expect(screen.getByLabelText(/^Tu nombre/)).toBeInTheDocument();
  });

  it('sign-up sin nombre → error', async () => {
    render(<LoginRoute />);
    fireEvent.click(screen.getByRole('button', { name: /Crea una/ }));
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'a@b.cl' } });
    fireEvent.change(screen.getByLabelText(/^Contraseña/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Crear cuenta/ }));
    expect(await screen.findByText(/Ingresa tu nombre/)).toBeInTheDocument();
  });

  it('sign-up happy → signUpWithEmail + navigate', async () => {
    signUpWithEmailMock.mockResolvedValueOnce(undefined);
    render(<LoginRoute />);
    fireEvent.click(screen.getByRole('button', { name: /Crea una/ }));
    fireEvent.change(screen.getByLabelText(/Tu nombre/), { target: { value: 'Felipe' } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'a@b.cl' } });
    fireEvent.change(screen.getByLabelText(/^Contraseña/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Crear cuenta/ }));
    await waitFor(() =>
      expect(signUpWithEmailMock).toHaveBeenCalledWith({
        email: 'a@b.cl',
        password: '123456',
        displayName: 'Felipe',
      }),
    );
  });
});

describe('LoginRoute — reset password', () => {
  beforeEach(() => {
    useAuthMock.mockReturnValue({ user: null, loading: false });
  });

  it('switch a reset → muestra solo email', () => {
    render(<LoginRoute />);
    fireEvent.click(screen.getByRole('button', { name: /Olvidé mi contraseña/ }));
    expect(screen.queryByLabelText(/^Contraseña/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Enviar link/ })).toBeInTheDocument();
  });

  it('reset envía email + muestra confirmación', async () => {
    requestPasswordResetMock.mockResolvedValueOnce(undefined);
    render(<LoginRoute />);
    fireEvent.click(screen.getByRole('button', { name: /Olvidé mi contraseña/ }));
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'a@b.cl' } });
    fireEvent.click(screen.getByRole('button', { name: /Enviar link/ }));
    expect(await screen.findByText(/te llegó un email/i)).toBeInTheDocument();
  });
});

/** `.specs/mfa-admin-plataforma` SC13 — el login legado también pide el código TOTP. */
describe('LoginRoute — verificación en dos pasos', () => {
  const RESOLVER = { hints: [{ uid: 'f-totp', factorId: 'totp' }] };

  beforeEach(() => {
    useAuthMock.mockReturnValue({ user: null, loading: false });
  });

  function errorMfa() {
    const err = Object.assign(new Error('mfa'), { code: 'auth/multi-factor-auth-required' });
    resolverSegundoFactorDeIngresoMock.mockImplementation((e) => (e === err ? RESOLVER : null));
    return err;
  }

  it('correo + contraseña de una cuenta con TOTP → pide el código y completa el ingreso', async () => {
    signInWithEmailMock.mockRejectedValueOnce(errorMfa());
    completarIngresoTotpMock.mockResolvedValueOnce({ ok: true });
    render(<LoginRoute />);
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'a@boosterchile.com' } });
    fireEvent.change(screen.getByLabelText(/^Contraseña/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Entrar/ }));
    fireEvent.change(await screen.findByTestId('login-mfa-codigo'), {
      target: { value: '654321' },
    });
    fireEvent.click(screen.getByTestId('login-mfa-submit'));
    await waitFor(() =>
      expect(completarIngresoTotpMock).toHaveBeenCalledWith({
        resolver: RESOLVER,
        codigo: '654321',
      }),
    );
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/app', href: '/app' }));
  });

  it('Google de una cuenta con TOTP → pide el código', async () => {
    signInWithGoogleMock.mockRejectedValueOnce(errorMfa());
    render(<LoginRoute />);
    fireEvent.click(screen.getByRole('button', { name: /Continuar con Google/ }));
    expect(await screen.findByTestId('login-mfa-form')).toBeInTheDocument();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('«Volver» regresa al formulario', async () => {
    signInWithEmailMock.mockRejectedValueOnce(errorMfa());
    render(<LoginRoute />);
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'a@boosterchile.com' } });
    fireEvent.change(screen.getByLabelText(/^Contraseña/), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Entrar/ }));
    fireEvent.click(await screen.findByTestId('login-mfa-volver'));
    expect(screen.getByRole('button', { name: /Continuar con Google/ })).toBeInTheDocument();
  });
});
