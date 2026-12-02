import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../lib/api-client.js';

/**
 * equipo-de-la-empresa Fase A — pantalla de activación.
 *
 * La usa alguien que su empresa dio de alta: llega con un código de un solo
 * uso y sale con SU clave, que nadie más conoce. Es el punto donde el
 * principio de identidad deja de ser una frase de la spec y se vuelve algo que
 * la persona hace con sus manos.
 */

const navigateMock = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

const signInWithCustomTokenMock = vi.fn(async (_token: string) => undefined);
vi.mock('../lib/firebase.js', () => ({ firebaseAuth: {} }));
vi.mock('firebase/auth', () => ({
  signInWithCustomToken: (_auth: unknown, token: string) => signInWithCustomTokenMock(token),
}));

const { ActivarRoute } = await import('./activar.js');

function completar(
  overrides: { rut?: string; codigo?: string; clave?: string; repetir?: string } = {},
) {
  fireEvent.change(screen.getByLabelText(/^RUT/i), {
    target: { value: overrides.rut ?? '8.601.693-1' },
  });
  fireEvent.change(screen.getByLabelText(/Código/i), {
    target: { value: overrides.codigo ?? '135790' },
  });
  fireEvent.change(screen.getByLabelText(/^Clave numérica/i), {
    target: { value: overrides.clave ?? '482915' },
  });
  fireEvent.change(screen.getByLabelText(/Repite tu clave/i), {
    target: { value: overrides.repetir ?? overrides.clave ?? '482915' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Activar cuenta', () => {
  it('pide RUT, código y la clave que la persona elige', () => {
    render(<ActivarRoute />);
    expect(screen.getByLabelText(/^RUT/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Código/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Clave numérica/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Repite tu clave/i)).toBeInTheDocument();
  });

  it('activa, firma la sesión y entra a la app', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      activated: true,
      custom_token: 'ct-activacion',
    } as never);

    render(<ActivarRoute />);
    completar();
    fireEvent.click(screen.getByRole('button', { name: /Activar mi cuenta/i }));

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/auth/activar', {
        rut: '8601693-1',
        codigo: '135790',
        clave_numerica: '482915',
      }),
    );
    await waitFor(() => expect(signInWithCustomTokenMock).toHaveBeenCalledWith('ct-activacion'));
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/app' }));
  });

  it('no envía nada si las dos claves no coinciden', async () => {
    const post = vi.spyOn(api, 'post');

    render(<ActivarRoute />);
    completar({ clave: '482915', repetir: '482916' });
    fireEvent.click(screen.getByRole('button', { name: /Activar mi cuenta/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/no coinciden/i));
    expect(post).not.toHaveBeenCalled();
  });

  it('un rechazo del backend se muestra sin revelar qué falló', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(
      Object.assign(new Error('unauthorized'), { code: 'invalid_credentials', status: 401 }),
    );

    render(<ActivarRoute />);
    completar();
    fireEvent.click(screen.getByRole('button', { name: /Activar mi cuenta/i }));

    // El backend colapsa rut-inexistente / código-malo / vencido en una sola
    // respuesta; la UI no debe inventar un diagnóstico que el backend evita dar.
    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent(/revisa.*rut.*código|código.*no.*válido/i);
    expect(alerta.textContent ?? '').not.toMatch(/no existe|ya (fue|está) activad|vencid/i);
  });

  it('el rechazo invita a pedir un código nuevo desde la misma pantalla', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(
      Object.assign(new Error('unauthorized'), { code: 'invalid_credentials', status: 401 }),
    );

    render(<ActivarRoute />);
    completar();
    fireEvent.click(screen.getByRole('button', { name: /Activar mi cuenta/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /si venció o no te llegó, pide uno nuevo/i,
    );
    expect(
      screen.getByRole('button', { name: 'No me llegó el código: pedir uno nuevo' }),
    ).toBeInTheDocument();
  });

  it('si la activación funciona pero no llega la sesión, guía al login', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({ ok: true, activated: true } as never);

    render(<ActivarRoute />);
    completar();
    fireEvent.click(screen.getByRole('button', { name: /Activar mi cuenta/i }));

    // La cuenta quedó activa: entra con su RUT y la clave que acaba de crear.
    expect(await screen.findByText(/ya puedes entrar/i)).toBeInTheDocument();
    expect(signInWithCustomTokenMock).not.toHaveBeenCalled();
  });
});

/**
 * acceso-usuarios-empresa-panel SC3 — a `/activar` llega gente que dio de alta
 * Booster o su empresa, a veces desde `/login` con su RUT ya tecleado.
 */
describe('Activar cuenta — RUT precargado y textos (SC3)', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('precarga el RUT que llega en ?rut=', () => {
    window.history.replaceState({}, '', '/activar?rut=12345678-5');
    render(<ActivarRoute />);
    expect(screen.getByLabelText(/^RUT/i)).toHaveValue('12345678-5');
  });

  it('normaliza el RUT de ?rut= antes de precargarlo', () => {
    window.history.replaceState({}, '', '/activar?rut=12.345.678-5');
    render(<ActivarRoute />);
    expect(screen.getByLabelText(/^RUT/i)).toHaveValue('12345678-5');
  });

  it('no precarga un ?rut= que no es un RUT válido', () => {
    window.history.replaceState({}, '', '/activar?rut=no-es-rut');
    render(<ActivarRoute />);
    expect(screen.getByLabelText(/^RUT/i)).toHaveValue('');
  });

  it('sin ?rut= el campo parte vacío', () => {
    render(<ActivarRoute />);
    expect(screen.getByLabelText(/^RUT/i)).toHaveValue('');
  });

  it('dice que el código lo entrega Booster o la empresa', () => {
    render(<ActivarRoute />);
    expect(screen.getByText(/Booster o tu empresa te dio de alta/i)).toBeInTheDocument();
    expect(screen.getByText(/Los 6 dígitos que te dio Booster o tu empresa/i)).toBeInTheDocument();
  });
});

/**
 * acceso-usuarios-empresa-panel SC1 — el conductor que en `/login` eligió otro
 * tipo llega acá con su PIN, que solo sirve en `/login/conductor`. Esta
 * pantalla le ofrece ese camino, con el RUT que ya tecleó.
 */
describe('Activar cuenta — camino del conductor (SC1)', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('ofrece activar con el PIN en /login/conductor, con el RUT que llegó en ?rut=', () => {
    window.history.replaceState({}, '', '/activar?rut=5864136-7');
    render(<ActivarRoute />);
    const link = screen.getByTestId('activar-link-conductor');
    expect(link).toHaveTextContent('¿Eres conductor?');
    expect(link).toHaveAttribute('href', '/login/conductor?rut=5864136-7');
  });

  it('arrastra el RUT que la persona escribe en el campo', () => {
    render(<ActivarRoute />);
    fireEvent.change(screen.getByLabelText(/^RUT/i), { target: { value: '5.864.136-7' } });
    expect(screen.getByTestId('activar-link-conductor')).toHaveAttribute(
      'href',
      '/login/conductor?rut=5864136-7',
    );
  });

  it('sin un RUT válido el enlace va a /login/conductor sin RUT', () => {
    render(<ActivarRoute />);
    fireEvent.change(screen.getByLabelText(/^RUT/i), { target: { value: '123' } });
    expect(screen.getByTestId('activar-link-conductor')).toHaveAttribute(
      'href',
      '/login/conductor',
    );
  });

  it('el rechazo también le recuerda el camino del conductor', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(
      Object.assign(new Error('unauthorized'), { code: 'invalid_credentials', status: 401 }),
    );

    render(<ActivarRoute />);
    completar({ rut: '5.864.136-7' });
    fireEvent.click(screen.getByRole('button', { name: /Activar mi cuenta/i }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByTestId('activar-link-conductor')).toHaveAttribute(
      'href',
      '/login/conductor?rut=5864136-7',
    );
  });
});

/**
 * Frente 4 §4 — la pantalla sigue la maqueta `PublicoActivar` y permite pedir
 * un código nuevo. El mensaje es el mismo exista o no una activación
 * pendiente: la pantalla no sabe más que el API, que tampoco lo dice.
 */
describe('Activar cuenta — pasos y código nuevo (frente 4 §4)', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  const MENSAJE = 'Si tu RUT tiene una activación pendiente, te enviamos un código nuevo.';

  function abrirPedido() {
    fireEvent.click(screen.getByRole('button', { name: 'No me llegó el código: pedir uno nuevo' }));
  }

  it('muestra los tres pasos de la maqueta y el enlace a quien ya tiene cuenta', () => {
    render(<ActivarRoute />);
    const lista = screen.getByRole('list', { name: 'Cómo activas tu cuenta' });
    expect(
      within(lista)
        .getAllByRole('listitem')
        .map((p) => p.textContent),
    ).toEqual([
      '1Te llegó un códigoPor correo o por WhatsApp, desde Booster.',
      '2Eliges tu claveSeis dígitos. Solo tú la conoces.',
      '3EntrasY te mostramos por dónde partir.',
    ]);
    expect(screen.getByRole('heading', { name: 'Activa tu cuenta' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ya tengo cuenta' })).toHaveAttribute('href', '/login');
  });

  it('pide un código nuevo con el RUT y muestra el mensaje único', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true } as never);
    window.history.replaceState({}, '', '/activar?rut=8601693-1');

    render(<ActivarRoute />);
    abrirPedido();
    expect(screen.getByRole('heading', { name: 'Pide un código nuevo' })).toBeInTheDocument();
    // Arrastra el RUT que ya estaba en el formulario.
    expect(screen.getByLabelText(/^RUT/i)).toHaveValue('8601693-1');
    fireEvent.click(screen.getByRole('button', { name: 'Pedir un código nuevo' }));

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/auth/activar/codigo-nuevo', { rut: '8601693-1' }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent(MENSAJE);
  });

  it('normaliza el RUT tecleado y no envía un RUT inválido', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true } as never);

    render(<ActivarRoute />);
    abrirPedido();
    fireEvent.change(screen.getByLabelText(/^RUT/i), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pedir un código nuevo' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/^RUT/i), { target: { value: '8.601.693-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pedir un código nuevo' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/auth/activar/codigo-nuevo', { rut: '8601693-1' }),
    );
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(MENSAJE));
  });

  it('el límite de pedidos se explica sin decir nada de la cuenta', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(429, 'too_many_attempts', null));

    render(<ActivarRoute />);
    abrirPedido();
    fireEvent.change(screen.getByLabelText(/^RUT/i), { target: { value: '8601693-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pedir un código nuevo' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/espera una hora/i);
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('un fallo del servicio pide intentar de nuevo', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(503, 'service_unavailable', null));

    render(<ActivarRoute />);
    abrirPedido();
    fireEvent.change(screen.getByLabelText(/^RUT/i), { target: { value: '8601693-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pedir un código nuevo' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/intenta de nuevo en unos minutos/i);
  });

  it('vuelve al formulario de activación con el RUT tecleado', () => {
    render(<ActivarRoute />);
    abrirPedido();
    fireEvent.change(screen.getByLabelText(/^RUT/i), { target: { value: '8601693-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ya tengo el código: activar mi cuenta' }));

    expect(screen.getByRole('heading', { name: 'Activa tu cuenta' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^RUT/i)).toHaveValue('8601693-1');
  });
});
