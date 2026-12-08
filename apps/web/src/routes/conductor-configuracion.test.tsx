import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';

/**
 * Pruebas de `/app/conductor/configuracion`: «Tu Booster» (rediseño, frente 9;
 * `.specs/frente9-conductor/` salida 4). Letra, color, contraste y voz, los
 * permisos en frases cortas y el detalle plegado.
 */

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;
type ProtectedContext =
  | { kind: 'onboarded'; me: MeOnboarded }
  | { kind: 'pre-onboarding'; me: Extract<MeResponse, { needs_onboarding: true }> }
  | { kind: 'unmanaged' };

let providedContext: ProtectedContext = { kind: 'unmanaged' };

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: ProtectedContext) => ReactNode }) => (
    <>{children(providedContext)}</>
  ),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  Navigate: ({ to }: { to: string }) => <div data-testid="navigate" data-to={to} />,
}));

const queryDriverPermissionsSpy = vi.fn();
const requestMicrophonePermissionSpy = vi.fn();
const requestGeolocationPermissionSpy = vi.fn();

vi.mock('../services/driver-mode-permissions.js', () => ({
  queryDriverPermissions: (...args: unknown[]) => queryDriverPermissionsSpy(...args),
  requestMicrophonePermission: (...args: unknown[]) => requestMicrophonePermissionSpy(...args),
  requestGeolocationPermission: (...args: unknown[]) => requestGeolocationPermissionSpy(...args),
}));

const loadAutoplayPreferenceSpy = vi.fn();
const saveAutoplayPreferenceSpy = vi.fn();

const vozPlaySpy = vi.fn();
const crearVozSpy = vi.fn((_opts?: { rate?: number; pitch?: number }) => ({
  play: vozPlaySpy,
  stop: vi.fn(),
  getState: () => 'idle' as const,
  subscribe: () => () => undefined,
}));
vi.mock('../services/coaching-voice.js', () => ({
  loadAutoplayPreference: () => loadAutoplayPreferenceSpy(),
  saveAutoplayPreference: (v: boolean) => saveAutoplayPreferenceSpy(v),
  createCoachingVoice: (opts?: { rate?: number; pitch?: number }) => crearVozSpy(opts),
}));

// ADR-036 — la activación sin manos solo se muestra con la bandera
// encendida. Por defecto va apagada; la prueba dedicada la enciende.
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

const wakeWordEnabledMock = vi.fn(() => false);
const setWakeWordEnabledMock = vi.fn();
vi.mock('../services/wake-word-preference.js', () => ({
  isWakeWordEnabled: () => wakeWordEnabledMock(),
  setWakeWordEnabled: (v: boolean) => setWakeWordEnabledMock(v),
}));

// "Salir" del conductor: mismo `signOutUser` que usa el Sidebar del operador.
// ProtectedRoute redirige a /login cuando el user queda null, así que el
// botón solo necesita cerrar sesión (no navegar).
const signOutUserSpy = vi.fn(() => Promise.resolve());
vi.mock('../hooks/use-auth.js', () => ({
  signOutUser: () => signOutUserSpy(),
}));

const { ConductorConfiguracionRoute } = await import('./conductor-configuracion.js');
const { CLAVE_PREFERENCIAS, quitarPreferenciasConductor } = await import(
  '../services/preferencias-conductor.js'
);

function makeMe(): MeOnboarded {
  return {
    needs_onboarding: false,
    user: {
      id: 'u',
      email: 'felipe@boosterchile.com',
      full_name: 'Felipe Vicencio',
      phone: '+56912345678',
      whatsapp_e164: '+56912345678',
      rut: '12.345.678-9',
      is_platform_admin: false,
      status: 'activo',
    },
    memberships: [],
    active_membership: {
      id: 'm-1',
      role: 'conductor',
      status: 'activa',
      joined_at: null,
      empresa: {
        id: 'emp-c',
        legal_name: 'Transportes Demo Sur S.A.',
        rut: null,
        is_generador_carga: false,
        is_transportista: true,
        status: 'activa',
      },
    },
  } as unknown as MeOnboarded;
}

const html = () => document.documentElement;

function conBanderaDeVoz(encendida: boolean) {
  useFeatureFlagsMock.mockReturnValue({
    flags: {
      auth_universal_v1_activated: false,
      wake_word_voice_activated: encendida,
      matching_algorithm_v2_activated: false,
    },
    isLoading: false,
    isError: false,
  });
}

function montar() {
  providedContext = { kind: 'onboarded', me: makeMe() };
  return render(<ConductorConfiguracionRoute />);
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  quitarPreferenciasConductor();
  conBanderaDeVoz(false);
  wakeWordEnabledMock.mockReturnValue(false);
  loadAutoplayPreferenceSpy.mockReturnValue(false);
  queryDriverPermissionsSpy.mockResolvedValue({ mic: 'prompt', geo: 'prompt' });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ConductorConfiguracionRoute — «Tu Booster»', () => {
  it('contexto no onboarded → no renderiza', () => {
    providedContext = { kind: 'unmanaged' };
    const { container } = render(<ConductorConfiguracionRoute />);
    expect(container.querySelector('h1')).toBeNull();
  });

  it('gate por rol: un dueño onboarded no entra a la configuración del conductor, va a /app', () => {
    const me = makeMe();
    (me as unknown as { active_membership: { role: string } }).active_membership.role = 'dueno';
    providedContext = { kind: 'onboarded', me };
    render(<ConductorConfiguracionRoute />);
    expect(screen.getByTestId('navigate')).toHaveAttribute('data-to', '/app');
    expect(screen.queryByTestId('letra-card')).toBeNull();
  });

  it('se llama «Tu Booster», dice que se guarda en el teléfono y vuelve al viaje', () => {
    montar();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Tu Booster');
    expect(screen.getByText('Se guarda en este teléfono.')).toBeInTheDocument();
    expect(screen.getByRole('banner')).toHaveClass('pt-safe');
    expect(screen.getByRole('link', { name: 'Volver a tu viaje' })).toHaveAttribute(
      'href',
      '/app/conductor',
    );
  });

  it('ofrece tres tamaños de letra; elegir uno lo aplica y lo guarda', () => {
    montar();
    const tarjeta = within(screen.getByTestId('letra-card'));
    expect(tarjeta.getAllByRole('radio').map((r) => r.getAttribute('value'))).toEqual([
      'normal',
      'grande',
      'muy-grande',
    ]);
    expect(tarjeta.getByRole('radio', { name: 'Normal' })).toBeChecked();
    fireEvent.click(tarjeta.getByRole('radio', { name: 'Muy grande' }));
    expect(tarjeta.getByRole('radio', { name: 'Muy grande' })).toBeChecked();
    expect(html().getAttribute('data-letra-conductor')).toBe('muy-grande');
    expect(JSON.parse(window.localStorage.getItem(CLAVE_PREFERENCIAS) ?? '{}').letra).toBe(
      'muy-grande',
    );
  });

  it('al volver a entrar, la letra guardada sigue elegida y aplicada', () => {
    const primera = montar();
    fireEvent.click(screen.getByRole('radio', { name: 'Grande' }));
    primera.unmount();
    expect(html().hasAttribute('data-letra-conductor')).toBe(false);
    montar();
    expect(screen.getByRole('radio', { name: 'Grande' })).toBeChecked();
    expect(html().getAttribute('data-letra-conductor')).toBe('grande');
  });

  it('ofrece siete colores con nombre, el verde Booster elegido; cambiarlo se aplica y se guarda', () => {
    montar();
    const tarjeta = within(screen.getByTestId('color-card'));
    const colores = tarjeta.getAllByRole('radio');
    expect(colores).toHaveLength(7);
    expect(tarjeta.getByRole('radio', { name: 'Verde Booster' })).toBeChecked();
    expect(html().hasAttribute('data-color-conductor')).toBe(false);
    fireEvent.click(tarjeta.getByRole('radio', { name: 'Azul' }));
    expect(html().getAttribute('data-color-conductor')).toBe('azul-led');
    expect(JSON.parse(window.localStorage.getItem(CLAVE_PREFERENCIAS) ?? '{}').color).toBe(
      'azul-led',
    );
    fireEvent.click(tarjeta.getByRole('radio', { name: 'Verde Booster' }));
    expect(html().hasAttribute('data-color-conductor')).toBe(false);
  });

  it('«Contraste alto, para el sol» se enciende y se apaga', () => {
    montar();
    const casilla = screen.getByRole('checkbox', { name: 'Contraste alto, para el sol' });
    expect(casilla).not.toBeChecked();
    fireEvent.click(casilla);
    expect(html().getAttribute('data-contraste-conductor')).toBe('alto');
    fireEvent.click(casilla);
    expect(html().hasAttribute('data-contraste-conductor')).toBe(false);
  });

  it('«Avisos por audio» parte de lo guardado y persiste el cambio', () => {
    loadAutoplayPreferenceSpy.mockReturnValue(true);
    montar();
    const casilla = screen.getByRole('checkbox', { name: 'Avisos por audio' });
    expect(casilla).toBeChecked();
    fireEvent.click(casilla);
    expect(saveAutoplayPreferenceSpy).toHaveBeenCalledWith(false);
  });

  it('elegir una voz la guarda y la hace sonar con su ritmo y su tono', () => {
    montar();
    expect(screen.getByRole('radio', { name: 'Voz 1 · tranquila' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Voz 2 · animada' }));
    expect(JSON.parse(window.localStorage.getItem(CLAVE_PREFERENCIAS) ?? '{}').voz).toBe('animada');
    expect(crearVozSpy).toHaveBeenLastCalledWith({ rate: 1.05, pitch: 1.2 });
    expect(vozPlaySpy).toHaveBeenCalledWith('Hola, soy Booster. Así te voy a hablar.');
  });

  it('permisos en frases cortas: ubicación «Lista» y micrófono «Solo cuando lo tocas»', async () => {
    queryDriverPermissionsSpy.mockResolvedValue({ mic: 'prompt', geo: 'granted' });
    montar();
    expect(await screen.findByTestId('geo-granted-pill')).toHaveTextContent('Lista');
    expect(screen.queryByTestId('geo-request-btn')).toBeNull();
    expect(screen.getByTestId('mic-status')).toHaveTextContent('Solo cuando lo tocas');
    expect(requestMicrophonePermissionSpy).not.toHaveBeenCalled();
  });

  it('con la ubicación sin decidir ofrece «Permitir» y refleja la respuesta', async () => {
    requestGeolocationPermissionSpy.mockResolvedValue('granted');
    montar();
    fireEvent.click(await screen.findByTestId('geo-request-btn'));
    expect(requestGeolocationPermissionSpy).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('geo-granted-pill')).toBeInTheDocument();
  });

  it('con la ubicación bloqueada dice cómo activarla', async () => {
    queryDriverPermissionsSpy.mockResolvedValue({ mic: 'prompt', geo: 'denied' });
    montar();
    expect(await screen.findByTestId('geo-denied-help')).toHaveTextContent(
      'Actívala en los ajustes del navegador',
    );
    expect(screen.getByText('Bloqueada')).toBeInTheDocument();
  });

  it('si no se puede leer el permiso, ofrece «Permitir»', async () => {
    queryDriverPermissionsSpy.mockRejectedValue(new Error('sin permisos API'));
    montar();
    expect(await screen.findByTestId('geo-request-btn')).toBeInTheDocument();
  });

  it('el detalle técnico y legal va plegado, y no habla de ofertas ni de «coaching»', () => {
    montar();
    const detalle = screen.getByTestId('how-it-works-card');
    expect(detalle.tagName).toBe('DETAILS');
    expect(detalle).not.toHaveAttribute('open');
    expect(within(detalle).getByText('Cómo funciona Booster contigo')).toBeInTheDocument();
    expect(detalle).toHaveTextContent('Ley 18.290');
    expect(document.body.textContent).not.toMatch(/coaching|oferta/i);
  });

  it('con la activación por voz apagada no la anuncia: ni «Oye Booster» ni «Próximamente»', () => {
    montar();
    expect(screen.queryByTestId('wake-word-card')).toBeNull();
    expect(document.body.textContent).not.toMatch(/oye booster|próximamente/i);
  });

  it('con la bandera encendida ofrece activarla, la persiste y el micrófono lo dice', () => {
    conBanderaDeVoz(true);
    montar();
    const casilla = screen.getByRole('checkbox', { name: 'Activar con la voz, sin tocar' });
    expect(casilla).not.toBeChecked();
    expect(screen.getByTestId('wake-word-card')).toHaveTextContent('Di “Oye Booster”');
    fireEvent.click(casilla);
    expect(setWakeWordEnabledMock).toHaveBeenCalledWith(true);
    expect(screen.getByTestId('mic-status')).toHaveTextContent('Con el camión detenido');
  });

  it('«Salir de la cuenta» cierra la sesión', async () => {
    montar();
    fireEvent.click(screen.getByRole('button', { name: 'Salir de la cuenta' }));
    await waitFor(() => expect(signOutUserSpy).toHaveBeenCalledTimes(1));
  });

  it('si el teléfono no deja guardar, lo avisa', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError');
    });
    montar();
    fireEvent.click(screen.getByRole('radio', { name: 'Grande' }));
    expect(screen.getByRole('alert')).toHaveTextContent('no dejó guardar el cambio');
  });

  it('no tiene faltas de accesibilidad (vitest-axe)', async () => {
    const { axe } = await import('vitest-axe');
    const { baseElement } = montar();
    await screen.findByTestId('geo-request-btn');
    expect((await axe(baseElement)).violations).toEqual([]);
  });
});
