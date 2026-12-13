import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Tests del LoginUniversal (ADR-035 — Wave 4 PR 2).
 *
 * Cubre:
 *   - Selector visible cuando no hay query param tipo.
 *   - Pre-selección desde ?tipo=transporte
 *   - Form RUT + clave numérica
 *   - Validación de RUT inválido y clave no-6-dígitos
 *   - 200 → custom_token → signInUniversalWithCustomToken + navigate /app
 *   - 401 → mensaje "RUT o clave incorrectos"
 *   - 410 needs_rotation → vista de rotación con link a legacy
 */

const navigateMock = vi.fn();
const useSearchMock = vi.fn(() => ({}));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useSearch: () => useSearchMock(),
}));

const signInUniversalWithCustomTokenMock = vi.fn();
const signInWithEmailMock = vi.fn();
const resolverSegundoFactorDeIngresoMock = vi.fn((_err: unknown): unknown => null);
vi.mock('../../hooks/use-auth.js', () => ({
  signInUniversalWithCustomToken: signInUniversalWithCustomTokenMock,
  signInWithEmail: (...args: unknown[]) => signInWithEmailMock(...args),
  resolverSegundoFactorDeIngreso: (err: unknown) => resolverSegundoFactorDeIngresoMock(err),
}));

const completarIngresoTotpMock = vi.fn();
vi.mock('../../lib/two-factor.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/two-factor.js')>();
  return { mensajeDeFalla: real.mensajeDeFalla, completarIngresoTotp: completarIngresoTotpMock };
});

vi.mock('../../lib/api-url.js', () => ({
  getApiUrl: () => 'http://test',
}));

const { LoginUniversal } = await import('./LoginUniversal.js');

const fetchSpy = vi.fn();

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useSearchMock.mockReturnValue({});
  resolverSegundoFactorDeIngresoMock.mockReturnValue(null);
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('LoginUniversal', () => {
  it('sin ?tipo → renderiza selector con las 5 opciones', () => {
    render(<LoginUniversal />);
    expect(screen.getByTestId('login-universal-selector')).toBeInTheDocument();
    expect(screen.getByTestId('login-tipo-carga')).toBeInTheDocument();
    expect(screen.getByTestId('login-tipo-transporte')).toBeInTheDocument();
    expect(screen.getByTestId('login-tipo-conductor')).toBeInTheDocument();
    expect(screen.getByTestId('login-tipo-stakeholder')).toBeInTheDocument();
    expect(screen.getByTestId('login-tipo-booster')).toBeInTheDocument();
  });

  it('selector muestra el fallback comercial suave "Conversemos" → /solicitar-acceso', () => {
    render(<LoginUniversal />);
    expect(screen.getByText(/¿Aún no trabajas con Booster\?/)).toBeInTheDocument();
    const link = screen.getByTestId('login-link-solicitar-acceso');
    expect(link).toHaveAttribute('href', '/solicitar-acceso');
    expect(link).toHaveTextContent('Conversemos');
  });

  it('selector NO muestra el link legacy "método anterior" (retirado — D6, /login?legacy=1 roto)', () => {
    render(<LoginUniversal />);
    expect(screen.queryByTestId('login-link-metodo-anterior')).not.toBeInTheDocument();
    expect(screen.queryByText(/método anterior/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/¿Usabas Google o email\?/)).not.toBeInTheDocument();
  });

  it('click en tipo Transporte → muestra form', async () => {
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-transporte'));
    expect(screen.getByTestId('login-universal-form')).toBeInTheDocument();
    // El label del form usa la etiqueta humana del tipo.
    expect(screen.getByText('Transporte')).toBeInTheDocument();
  });

  it('?tipo=conductor en URL → entra directo al form pre-seleccionado', () => {
    useSearchMock.mockReturnValue({ tipo: 'conductor' });
    render(<LoginUniversal />);
    expect(screen.getByTestId('login-universal-form')).toBeInTheDocument();
    expect(screen.getByText('Conductor')).toBeInTheDocument();
  });

  it('RUT mal formado → muestra error sin llamar fetch', async () => {
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-conductor'));
    await userEvent.type(screen.getByTestId('login-rut-input'), 'no-es-rut');
    await userEvent.type(screen.getByTestId('login-clave-input'), '123456');
    await userEvent.click(screen.getByTestId('login-submit'));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('clave de 5 dígitos no se acepta (input maxLength=6 + filter numérico)', async () => {
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-conductor'));
    const claveInput = screen.getByTestId('login-clave-input') as HTMLInputElement;
    await userEvent.type(claveInput, 'abc'); // letras filtradas
    expect(claveInput.value).toBe('');
    await userEvent.type(claveInput, '1234567'); // 7 dígitos → corta a 6
    expect(claveInput.value).toBe('123456');
  });

  it('200 + custom_token → signInUniversalWithCustomToken + navigate a /app', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse(200, {
        custom_token: 'tok-abc',
        synthetic_email: 'users+11111111@boosterchile.invalid',
        auth_method: 'rut_clave',
      }),
    );
    signInUniversalWithCustomTokenMock.mockResolvedValueOnce({ uid: 'fb-1' });

    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-transporte'));
    fireEvent.change(screen.getByTestId('login-rut-input'), {
      target: { value: '11.111.111-1' },
    });
    fireEvent.change(screen.getByTestId('login-clave-input'), { target: { value: '123456' } });
    await userEvent.click(screen.getByTestId('login-submit'));

    await waitFor(() => expect(signInUniversalWithCustomTokenMock).toHaveBeenCalledWith('tok-abc'));
    expect(navigateMock).toHaveBeenCalledWith({ to: '/app' });
  });

  it('401 → mensaje "RUT o clave incorrectos"', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse(401, { error: 'invalid_credentials', code: 'invalid_credentials' }),
    );

    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-conductor'));
    await userEvent.type(screen.getByTestId('login-rut-input'), '11.111.111-1');
    fireEvent.change(screen.getByTestId('login-clave-input'), { target: { value: '654321' } });
    await userEvent.click(screen.getByTestId('login-submit'));

    await waitFor(() => expect(screen.getByText(/RUT o clave incorrectos/i)).toBeInTheDocument());
    expect(signInUniversalWithCustomTokenMock).not.toHaveBeenCalled();
  });

  it('410 needs_rotation → renderiza vista de rotación con link a legacy', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse(410, {
        error: 'needs_rotation',
        code: 'needs_rotation',
        message: 'Tu cuenta todavía no tiene clave.',
      }),
    );

    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-carga'));
    fireEvent.change(screen.getByTestId('login-rut-input'), {
      target: { value: '11.111.111-1' },
    });
    fireEvent.change(screen.getByTestId('login-clave-input'), { target: { value: '123456' } });
    await userEvent.click(screen.getByTestId('login-submit'));

    await waitFor(() =>
      expect(screen.getByText(/Tu cuenta todavía no tiene clave/i)).toBeInTheDocument(),
    );
    const legacyLink = screen.getByTestId('needs-rotation-go-legacy');
    expect(legacyLink).toHaveAttribute('href', '/login?legacy=1');
  });

  // Incidente en producción 2026-08-03: el conductor Javier Poblete
  // (5864136-7) entró por acá y le ofrecimos "Usar método anterior (Google o
  // email + contraseña)". Nunca tuvo método anterior — tiene un PIN. Quedó sin
  // poder entrar a la plataforma.
  it('410 needs_activation → manda a activar con el PIN, NO al método anterior', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse(410, {
        error: 'needs_activation',
        code: 'needs_activation',
        message:
          'Tu cuenta todavía no está activada. Usa el PIN de 6 dígitos que te dio tu empresa.',
      }),
    );

    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-conductor'));
    fireEvent.change(screen.getByTestId('login-rut-input'), {
      target: { value: '5.864.136-7' },
    });
    fireEvent.change(screen.getByTestId('login-clave-input'), { target: { value: '123456' } });
    await userEvent.click(screen.getByTestId('login-submit'));

    const link = await screen.findByTestId('needs-activation-go-activar');
    expect(link.getAttribute('href') ?? '').toMatch(/^\/login\/conductor/);

    // Lo que hacía antes y no puede volver a hacer: ofrecer un método que
    // esta persona nunca tuvo.
    expect(screen.queryByTestId('needs-rotation-go-legacy')).not.toBeInTheDocument();
    const texto = document.body.textContent ?? '';
    expect(texto).toMatch(/PIN/i);
    expect(texto).not.toMatch(/Google/i);
  });

  it('el RUT tecleado se arrastra a la pantalla de activación', async () => {
    // Que no tenga que volver a tipearlo en el celular, con guantes.
    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse(410, { error: 'needs_activation', code: 'needs_activation', message: 'x' }),
    );

    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-carga'));
    fireEvent.change(screen.getByTestId('login-rut-input'), {
      target: { value: '5.864.136-7' },
    });
    fireEvent.change(screen.getByTestId('login-clave-input'), { target: { value: '123456' } });
    await userEvent.click(screen.getByTestId('login-submit'));

    const link = await screen.findByTestId('needs-activation-go-activar');
    expect(link.getAttribute('href')).toContain('rut=5864136-7');
  });

  it('botón "Cambiar tipo de usuario" en form vuelve al selector', async () => {
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-transporte'));
    expect(screen.getByTestId('login-universal-form')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('login-back-to-selector'));
    expect(screen.getByTestId('login-universal-selector')).toBeInTheDocument();
  });

  it('ADR-093: tipo Booster → form correo + clave (no RUT)', async () => {
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-booster'));
    expect(screen.getByTestId('login-universal-email-form')).toBeInTheDocument();
    expect(screen.getByTestId('login-email-input')).toBeInTheDocument();
    expect(screen.getByTestId('login-password-input')).toBeInTheDocument();
    expect(screen.queryByTestId('login-rut-input')).not.toBeInTheDocument();
  });

  it('ADR-093: tipo Stakeholder → form correo + clave', async () => {
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-stakeholder'));
    expect(screen.getByTestId('login-universal-email-form')).toBeInTheDocument();
  });

  it('ADR-093: Booster login email → signInWithEmail + navigate /app', async () => {
    signInWithEmailMock.mockResolvedValueOnce({ uid: 'fb-1' });
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-booster'));
    await userEvent.type(screen.getByTestId('login-email-input'), 'gerencia@boosterchile.com');
    await userEvent.type(screen.getByTestId('login-password-input'), 'Secreta99');
    await userEvent.click(screen.getByTestId('login-submit'));
    await waitFor(() =>
      expect(signInWithEmailMock).toHaveBeenCalledWith('gerencia@boosterchile.com', 'Secreta99'),
    );
    expect(navigateMock).toHaveBeenCalledWith({ to: '/app' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

/**
 * Descubribilidad de la activación.
 *
 * `/login/conductor` existía en producción pero era **inalcanzable desde el
 * flujo principal**: el único enlace vivía en la pantalla legacy, y la otra
 * forma de llegar era fallar un login primero. Una pantalla a la que solo se
 * llega sabiendo la URL, o equivocándose, no existe.
 */
describe('LoginUniversal — la activación tiene que ser encontrable', () => {
  it('el conductor ve cómo activar SIN tener que fallar un login antes', async () => {
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-conductor'));

    const link = screen.getByTestId('login-link-activar-conductor');
    expect(link).toHaveAttribute('href', '/login/conductor');
    expect(link.textContent ?? '').toMatch(/activ/i);
    // Tiene que nombrar el PIN: es lo que el conductor tiene en la mano.
    expect(screen.getByText(/PIN/i)).toBeInTheDocument();
  });

  it('no se le ofrece a quien no es conductor', async () => {
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-carga'));
    expect(screen.queryByTestId('login-link-activar-conductor')).not.toBeInTheDocument();
  });
});

/**
 * acceso-usuarios-empresa-panel SC1 — la persona que Booster o su empresa dio
 * de alta (dueño, admin, despachador, visualizador) tiene un código de
 * activación, no un PIN de conductor. Su camino es `/activar`, no
 * `/login/conductor`. El 410 no dice qué tipo de cuenta es: la pantalla decide
 * con el tipo que eligió la persona y ofrece siempre el otro camino.
 */
describe('LoginUniversal — cuenta sin activar según el tipo elegido (SC1)', () => {
  async function loginSinActivar(tipo: string) {
    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse(410, {
        error: 'needs_activation',
        code: 'needs_activation',
        message:
          'Tu cuenta todavía no está activada. Usa el PIN de 6 dígitos que te dio tu empresa para activarla y crear tu clave.',
      }),
    );
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId(`login-tipo-${tipo}`));
    fireEvent.change(screen.getByTestId('login-rut-input'), {
      target: { value: '12.345.678-5' },
    });
    fireEvent.change(screen.getByTestId('login-clave-input'), { target: { value: '123456' } });
    await userEvent.click(screen.getByTestId('login-submit'));
    return screen.findByTestId('needs-activation-go-activar');
  }

  it.each(['carga', 'transporte'])(
    'tipo %s → «Activar mi cuenta» lleva a /activar con el RUT',
    async (tipo) => {
      const principal = await loginSinActivar(tipo);
      expect(principal).toHaveTextContent('Activar mi cuenta');
      expect(principal).toHaveAttribute('href', '/activar?rut=12345678-5');
      // Le habla del código que tiene en la mano, no del PIN del conductor.
      expect(document.body.textContent ?? '').toMatch(/código de activación/i);
    },
  );

  it.each(['carga', 'transporte'])(
    'tipo %s → ofrece también el camino del conductor',
    async (tipo) => {
      await loginSinActivar(tipo);
      const alternativa = screen.getByTestId('needs-activation-alternativa');
      expect(alternativa).toHaveTextContent('¿Eres conductor?');
      expect(alternativa).toHaveAttribute('href', '/login/conductor?rut=12345678-5');
    },
  );

  // Incidente 2026-08-03 con otro tipo: el conductor que elige «Generador de
  // carga» llega a `/activar`, pero su PIN sigue a un toque, con el RUT, y no
  // se le ofrece un método que nunca tuvo.
  it('tipo carga → el conductor tiene su camino a /login/conductor y no ve «Google» ni «método anterior»', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse(410, {
        error: 'needs_activation',
        code: 'needs_activation',
        message:
          'Tu cuenta todavía no está activada. Usa el PIN de 6 dígitos que te dio tu empresa.',
      }),
    );
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-carga'));
    fireEvent.change(screen.getByTestId('login-rut-input'), {
      target: { value: '5.864.136-7' },
    });
    fireEvent.change(screen.getByTestId('login-clave-input'), { target: { value: '123456' } });
    await userEvent.click(screen.getByTestId('login-submit'));

    await screen.findByTestId('needs-activation-go-activar');
    expect(screen.getByTestId('needs-activation-alternativa')).toHaveAttribute(
      'href',
      '/login/conductor?rut=5864136-7',
    );
    expect(screen.queryByTestId('needs-rotation-go-legacy')).not.toBeInTheDocument();
    const texto = document.body.textContent ?? '';
    expect(texto).not.toMatch(/Google/i);
    expect(texto).not.toMatch(/método anterior/i);
  });

  it('tipo conductor → sigue yendo a /login/conductor con el RUT', async () => {
    const principal = await loginSinActivar('conductor');
    expect(principal).toHaveTextContent('Activar mi cuenta');
    expect(principal).toHaveAttribute('href', '/login/conductor?rut=12345678-5');
  });

  it('tipo conductor → ofrece también el camino de quien dio de alta Booster o su empresa', async () => {
    await loginSinActivar('conductor');
    const alternativa = screen.getByTestId('needs-activation-alternativa');
    expect(alternativa).toHaveTextContent('¿Te dio de alta Booster o tu empresa?');
    expect(alternativa).toHaveAttribute('href', '/activar?rut=12345678-5');
  });
});

/**
 * acceso-usuarios-empresa-panel SC2 — quien no es conductor y tiene un código
 * de activación lo encuentra en el formulario, sin fallar un login antes.
 */
describe('LoginUniversal — aviso del código de activación en el formulario (SC2)', () => {
  it.each(['carga', 'transporte'])(
    'tipo %s → «¿Te dieron un código de activación? Activa tu cuenta» enlaza a /activar',
    async (tipo) => {
      render(<LoginUniversal />);
      await userEvent.click(screen.getByTestId(`login-tipo-${tipo}`));

      expect(screen.getByText(/¿Te dieron un código de activación\?/)).toBeInTheDocument();
      const link = screen.getByTestId('login-link-activar-codigo');
      expect(link).toHaveAttribute('href', '/activar');
      expect(link).toHaveTextContent('Activa tu cuenta');
      expect(screen.queryByTestId('login-link-activar-conductor')).not.toBeInTheDocument();
    },
  );

  it.each(['booster', 'stakeholder'])(
    'tipo %s (ADR-093) → form correo+clave sin aviso de código RUT',
    async (tipo) => {
      render(<LoginUniversal />);
      await userEvent.click(screen.getByTestId(`login-tipo-${tipo}`));
      expect(screen.getByTestId('login-universal-email-form')).toBeInTheDocument();
      expect(screen.queryByTestId('login-link-activar-codigo')).not.toBeInTheDocument();
    },
  );

  it('tipo conductor → mantiene el aviso del PIN y no muestra el del código', async () => {
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-conductor'));

    expect(screen.getByTestId('login-link-activar-conductor')).toHaveAttribute(
      'href',
      '/login/conductor',
    );
    expect(screen.queryByTestId('login-link-activar-codigo')).not.toBeInTheDocument();
  });
});

/**
 * restablecer-clave-panel — quien olvidó su clave encuentra el camino en el
 * formulario de RUT y clave, con el RUT que ya tecleó.
 */
describe('LoginUniversal — «¿Olvidaste tu clave?»', () => {
  it.each(['carga', 'transporte', 'conductor'])(
    'tipo %s → enlaza a /restablecer-clave',
    async (tipo) => {
      render(<LoginUniversal />);
      await userEvent.click(screen.getByTestId(`login-tipo-${tipo}`));

      expect(screen.getByText(/¿Olvidaste tu clave\?/)).toBeInTheDocument();
      const link = screen.getByTestId('login-link-restablecer-clave');
      expect(link).toHaveAttribute('href', '/restablecer-clave');
      expect(link).toHaveTextContent('Recupérala con un código en tu correo');
    },
  );

  it('lleva el RUT ya tecleado si es válido', async () => {
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-transporte'));
    await userEvent.type(screen.getByTestId('login-rut-input'), '12.345.678-5');

    expect(screen.getByTestId('login-link-restablecer-clave')).toHaveAttribute(
      'href',
      '/restablecer-clave?rut=12345678-5',
    );
  });

  it.each(['booster', 'stakeholder'])('tipo %s (correo y clave) → no lo muestra', async (tipo) => {
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId(`login-tipo-${tipo}`));

    expect(screen.queryByTestId('login-link-restablecer-clave')).not.toBeInTheDocument();
  });
});

/**
 * `.specs/mfa-admin-plataforma` SC13 — el personal Booster entra con correo,
 * clave y el código de su app autenticadora; por RUT + clave el api lo manda
 * al correo.
 */
describe('LoginUniversal — verificación en dos pasos', () => {
  const RESOLVER = { hints: [{ uid: 'f-totp', factorId: 'totp' }] };

  async function entrarConCorreoQuePideCodigo() {
    const errMfa = Object.assign(new Error('mfa'), { code: 'auth/multi-factor-auth-required' });
    signInWithEmailMock.mockRejectedValueOnce(errMfa);
    resolverSegundoFactorDeIngresoMock.mockImplementation((err) =>
      err === errMfa ? RESOLVER : null,
    );
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-booster'));
    await userEvent.type(screen.getByTestId('login-email-input'), 'gerencia@boosterchile.com');
    await userEvent.type(screen.getByTestId('login-password-input'), 'Secreta99');
    await userEvent.click(screen.getByTestId('login-submit'));
    await screen.findByTestId('login-mfa-form');
  }

  it('correo + clave de una cuenta con TOTP → pide el código de la app', async () => {
    await entrarConCorreoQuePideCodigo();
    expect(screen.getByText(/código de 6 dígitos de tu app autenticadora/)).toBeInTheDocument();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('código correcto → completa el ingreso con el resolver y navega a /app', async () => {
    completarIngresoTotpMock.mockResolvedValueOnce({ ok: true });
    await entrarConCorreoQuePideCodigo();
    fireEvent.change(screen.getByTestId('login-mfa-codigo'), { target: { value: '123456' } });
    await userEvent.click(screen.getByTestId('login-mfa-submit'));
    await waitFor(() =>
      expect(completarIngresoTotpMock).toHaveBeenCalledWith({
        resolver: RESOLVER,
        codigo: '123456',
      }),
    );
    expect(navigateMock).toHaveBeenCalledWith({ to: '/app' });
  });

  it('código incorrecto → mensaje y no navega', async () => {
    completarIngresoTotpMock.mockResolvedValueOnce({ ok: false, motivo: 'codigo_invalido' });
    await entrarConCorreoQuePideCodigo();
    fireEvent.change(screen.getByTestId('login-mfa-codigo'), { target: { value: '000000' } });
    await userEvent.click(screen.getByTestId('login-mfa-submit'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/código no es correcto/);
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('código que no son 6 dígitos → aviso sin llamar a Firebase', async () => {
    await entrarConCorreoQuePideCodigo();
    fireEvent.change(screen.getByTestId('login-mfa-codigo'), { target: { value: '12' } });
    await userEvent.click(screen.getByTestId('login-mfa-submit'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/6 dígitos/);
    expect(completarIngresoTotpMock).not.toHaveBeenCalled();
  });

  it('«Volver» regresa al formulario de correo', async () => {
    await entrarConCorreoQuePideCodigo();
    await userEvent.click(screen.getByTestId('login-mfa-volver'));
    expect(screen.getByTestId('login-universal-email-form')).toBeInTheDocument();
  });

  it('login-rut de una cuenta del personal → 403 admin_plataforma_usa_correo → manda al correo', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeJsonResponse(403, {
        error: 'admin_plataforma_usa_correo',
        code: 'admin_plataforma_usa_correo',
      }),
    );
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-transporte'));
    fireEvent.change(screen.getByTestId('login-rut-input'), { target: { value: '11.111.111-1' } });
    fireEvent.change(screen.getByTestId('login-clave-input'), { target: { value: '123456' } });
    await userEvent.click(screen.getByTestId('login-submit'));
    expect(await screen.findByText(/Entra con tu correo/)).toBeInTheDocument();
    expect(screen.getByTestId('usa-correo-ir')).toHaveAttribute('href', '/login?tipo=booster');
    expect(signInUniversalWithCustomTokenMock).not.toHaveBeenCalled();
  });

  it('otro 403 de login-rut → error inesperado, no el aviso del correo', async () => {
    fetchSpy.mockResolvedValueOnce(makeJsonResponse(403, { error: 'otro', code: 'otro' }));
    render(<LoginUniversal />);
    await userEvent.click(screen.getByTestId('login-tipo-transporte'));
    fireEvent.change(screen.getByTestId('login-rut-input'), { target: { value: '11.111.111-1' } });
    fireEvent.change(screen.getByTestId('login-clave-input'), { target: { value: '123456' } });
    await userEvent.click(screen.getByTestId('login-submit'));
    expect(await screen.findByText(/Error inesperado \(403\)/)).toBeInTheDocument();
    expect(screen.queryByTestId('usa-correo-ir')).toBeNull();
  });
});
