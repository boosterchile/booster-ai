import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';

/**
 * Tests del route `/app/conductor` (dashboard del conductor).
 *
 * Superficie principal del conductor logueado. Contiene:
 *   - Header con full name + ícono engranaje (navega a configuración).
 *   - Aviso de seguridad al pie, en tono de copiloto (frente 9).
 *   - Lista de servicios asignados con GPS reporter inline.
 *   - Empty state amable cuando el carrier no le ha asignado nada.
 *
 * Los tests de configuración (permisos, voice commands, autoplay) viven
 * en `conductor-configuracion.test.tsx`. Acá nos enfocamos en el flujo
 * operativo del driver.
 */

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;
type ProtectedContext =
  | { kind: 'onboarded'; me: MeOnboarded }
  | { kind: 'pre-onboarding'; me: Extract<MeResponse, { needs_onboarding: true }> }
  | { kind: 'unmanaged' };

let providedContext: ProtectedContext = { kind: 'unmanaged' };

// Las instrucciones de retiro tienen sus propios tests
// (components/instrucciones-retiro); acá solo importa que la tarjeta las monte.
vi.mock('../components/instrucciones-retiro/InstruccionesRetiroConductor.js', () => ({
  InstruccionesRetiroConductor: ({ tripId }: { tripId: string }) => (
    <div data-testid="instrucciones-retiro-conductor" data-trip-id={tripId} />
  ),
}));

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: ProtectedContext) => ReactNode }) => (
    <>{children(providedContext)}</>
  ),
}));

vi.mock('@tanstack/react-router', () => ({
  // `to` → `href`: sin esto el mock renderiza un `<a>` sin href, que para axe
  // tiene rol `generic` y hace ilegal su `aria-label`. En producción el Link de
  // TanStack sí emite href, así que era un falso positivo del mock.
  Link: ({
    children,
    to,
    params,
    ...props
  }: { children: ReactNode; to: string; params?: unknown }) => {
    void params;
    return (
      <a href={to} {...props}>
        {children}
      </a>
    );
  },
  Navigate: ({ to }: { to: string }) => <div data-testid="navigate" data-to={to} />,
}));

const queryDriverPermissionsSpy = vi.fn();
vi.mock('../services/driver-mode-permissions.js', () => ({
  queryDriverPermissions: (...args: unknown[]) => queryDriverPermissionsSpy(...args),
}));

// ADR-036 (Wave 5) — el banner del wake-word usa useFeatureFlags. Default
// flag OFF en tests para que el banner no aparezca y los assertions
// existentes pasen sin cambios.
// Mutable para poder encender el flag en un test puntual sin afectar al resto.
let wakeWordFlag = false;
vi.mock('../hooks/use-feature-flags.js', () => ({
  useFeatureFlags: () => ({
    flags: {
      auth_universal_v1_activated: false,
      get wake_word_voice_activated() {
        return wakeWordFlag;
      },
      matching_algorithm_v2_activated: false,
    },
    isLoading: false,
    isError: false,
  }),
}));

// Default mock para preference: wake-word OFF en localStorage.
let wakeWordPreferido = false;
vi.mock('../services/wake-word-preference.js', () => ({
  isWakeWordEnabled: () => wakeWordPreferido,
  setWakeWordEnabled: vi.fn(),
}));

// frente9-conductor: el reconocimiento de voz no existe en jsdom. Por defecto
// queda «no soportado» (la tarjeta de voz no se monta); una prueba puntual lo
// reemplaza por un reconocedor que puede «decir» comandos.
type Reconocedor = import('../services/voice-commands.js').VoiceCommandController;
type Comando = import('../services/voice-commands.js').RecognizedCommand;
let reconocedorDePrueba: Reconocedor | null = null;
vi.mock('../services/voice-commands.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/voice-commands.js')>();
  return {
    ...real,
    createVoiceCommandRecognizer: () => reconocedorDePrueba ?? real.createVoiceCommandRecognizer(),
  };
});

function reconocedorQueHabla() {
  const alComando = new Set<(c: Comando) => void>();
  const ctrl: Reconocedor = {
    start: vi.fn(),
    stop: vi.fn(),
    abort: vi.fn(),
    getState: () => 'idle',
    subscribe: (l) => {
      l('idle');
      return () => undefined;
    },
    onCommand: (l) => {
      alComando.add(l);
      return () => alComando.delete(l);
    },
    onUnrecognized: () => () => undefined,
  };
  return {
    ctrl,
    decir: (intent: Comando['intent']) => {
      for (const l of alComando) {
        l({ intent, transcript: intent, confidence: 1 });
      }
    },
  };
}

// El panel real usa una mutación de react-query; aquí solo importa que se abra.
vi.mock('../components/inicio/incidente-panel.js', () => ({
  IncidentePanel: () => <div data-testid="incidente-panel" />,
}));

// Igual que el panel: mutación y consulta de react-query, probadas en su archivo.
vi.mock('../components/conductor/AvisosDeUnToque.js', () => ({
  AvisosDeUnToque: ({ motivos }: { motivos: readonly string[] }) => (
    <div data-testid="avisos-de-un-toque" data-motivos={motivos.join(',')} />
  ),
}));
vi.mock('../components/conductor/ManejoDelViaje.js', () => ({
  ManejoDelViaje: ({ assignmentId }: { assignmentId: string }) => (
    <div data-testid="manejo-del-viaje" data-assignment={assignmentId} />
  ),
}));

const reporterStartSpy = vi.fn();
const reporterStopSpy = vi.fn();
const reporterFlushSpy = vi.fn(async () => ({ enviados: 0, restantes: 0 }));
type GeofenceLectura = import('../hooks/use-driver-position-reporter.js').GeofenceLectura;
let reporterState = {
  isWatching: false,
  lastPosition: null as { latitude: number; longitude: number; timestamp: string } | null,
  lastError: null as string | null,
  pointsSent: 0,
  lastGeofence: null as GeofenceLectura | null,
  queued: 0,
  enSegundoPlano: false,
  avisoPausa: false,
  start: reporterStartSpy,
  stop: reporterStopSpy,
  flush: reporterFlushSpy,
};

vi.mock('../hooks/use-driver-position-reporter.js', () => ({
  useDriverPositionReporter: () => reporterState,
}));

// Ruta eco de la asignación (Routes API): sus extremos son las coordenadas
// reales de origen y destino, que Google Maps sí entiende aunque la dirección
// en texto no («Ruta 5 Norte km 470» no la encuentra — reporte del PO).
let ecoRouteState: {
  data?: { polyline_encoded: string | null };
  isPending?: boolean;
} = {};
// viaje-por-fases §3.3: la llegada al destino. Por defecto, en el destino y detenido.
const llegadaState: { data?: unknown; isError: boolean; isPending: boolean } = {
  data: { estado: 'en_destino', distancia_m: 40, detenido: true, puede_confirmar: true },
  isError: false,
  isPending: false,
};
vi.mock('../hooks/use-llegada-destino.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/use-llegada-destino.js')>()),
  useLlegadaDestino: () => llegadaState,
}));

// Los mensajes cortos consultan al api con react-query; su test es propio.
vi.mock('../components/conductor/MensajesCortosConductor.js', () => ({
  MensajesCortosConductor: ({ assignmentId }: { assignmentId: string }) => (
    <div data-testid="mensajes-cortos-stub" data-assignment={assignmentId} />
  ),
}));

vi.mock('../hooks/use-assignment-eco-route.js', () => ({
  useAssignmentEcoRoute: () => ecoRouteState,
}));

vi.mock('../components/offers/EcoRouteMapPreview.js', () => ({
  EcoRouteMapPreview: ({
    polylineEncoded,
    posicion,
  }: {
    polylineEncoded: string;
    posicion?: { lat: number; lng: number } | null;
  }) => (
    <div
      data-testid="eco-route-map"
      data-posicion={posicion ? `${posicion.lat},${posicion.lng}` : ''}
    >
      {polylineEncoded}
    </div>
  ),
}));

vi.mock('../components/scoring/AssignmentEcoRouteCard.js', () => ({
  AssignmentEcoRouteCard: ({ assignmentId }: { assignmentId: string }) => (
    <section data-testid="assignment-eco-route-card">ruta eco de {assignmentId}</section>
  ),
}));

// T10-23: la card de sugerencia de ruta tiene su propio test; acá solo se
// verifica dónde se monta y con qué props.
vi.mock('../components/eco-routing/SugerenciaRutaCard.js', () => ({
  SugerenciaRutaCard: ({ assignmentId }: { assignmentId: string }) => (
    <div data-testid={`sugerencia-ruta-mock-${assignmentId}`} />
  ),
}));

vi.mock('../components/chat/ChatPanel.js', () => ({
  ChatPanel: (props: { assignmentId: string; title?: string; readOnly?: boolean }) => (
    <div
      data-testid="chat-panel"
      data-assignment-id={props.assignmentId}
      data-title={props.title ?? ''}
      data-readonly={String(props.readOnly ?? false)}
    />
  ),
}));

const resultadoSpy = vi.fn();
const descargarCertificadoSpy = vi.fn(async (_assignmentId: string) => undefined);
vi.mock('../services/assignment-resultado.js', () => ({
  getResultadoAsignacion: (...a: unknown[]) => resultadoSpy(...a),
  descargarCertificadoDeAsignacion: (id: string) => descargarCertificadoSpy(id),
}));

const apiGetSpy = vi.fn();
const apiPatchSpy = vi.fn();
const apiPostFormSpy = vi.fn();
vi.mock('../lib/api-client.js', async () => {
  const actual =
    await vi.importActual<typeof import('../lib/api-client.js')>('../lib/api-client.js');
  return {
    ...actual,
    api: {
      ...actual.api,
      get: (...args: unknown[]) => apiGetSpy(...args),
      patch: (...args: unknown[]) => apiPatchSpy(...args),
      postForm: (...args: unknown[]) => apiPostFormSpy(...args),
    },
  };
});

const { ConductorDashboardRoute } = await import('./conductor.js');
const { ApiError } = await import('../lib/api-client.js');

function makeMe(): MeOnboarded {
  return {
    needs_onboarding: false,
    user: {
      id: 'u',
      email: 'driver@boosterchile.invalid',
      full_name: 'Pedro Conductor',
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

const sampleAssignment = {
  id: 'asg-123-456',
  status: 'asignado',
  trip: {
    id: 'trip-1',
    tracking_code: 'BOO-ABC123',
    status: 'asignado',
    origin: { address_raw: 'Av. Pajaritos 1234, Maipú', region_code: 'XIII' },
    destination: { address_raw: 'Av. Brasil 2345, Valparaíso', region_code: 'V' },
    cargo_type: 'carga_seca',
    cargo_weight_kg: 5000,
    pickup_window_start: null,
    pickup_window_end: null,
  },
  carrier_empresa: { id: 'emp-c', legal_name: 'Transportes Demo Sur S.A.' },
  vehicle: { id: 'veh-1', plate: 'DEMO01', has_teltonika: false },
};

beforeEach(() => {
  vi.clearAllMocks();
  reporterState = {
    isWatching: false,
    lastPosition: null,
    lastError: null,
    pointsSent: 0,
    lastGeofence: null,
    queued: 0,
    enSegundoPlano: false,
    avisoPausa: false,
    start: reporterStartSpy,
    stop: reporterStopSpy,
    flush: reporterFlushSpy,
  };
  reporterFlushSpy.mockClear();
  resultadoSpy.mockReset();
  descargarCertificadoSpy.mockClear();
  queryDriverPermissionsSpy.mockResolvedValue({ mic: 'prompt', geo: 'prompt' });
  apiGetSpy.mockResolvedValue({ assignments: [] });
  ecoRouteState = {};
});

afterEach(() => {
  vi.restoreAllMocks();
  wakeWordFlag = false;
  wakeWordPreferido = false;
  reconocedorDePrueba = null;
});

describe('ConductorDashboardRoute', () => {
  it('contexto no onboarded → no renderiza dashboard', () => {
    providedContext = { kind: 'unmanaged' };
    const { container } = render(<ConductorDashboardRoute />);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('dueño con ficha del mismo RUT sí ve el panel', () => {
    const me = makeMe();
    (me as unknown as { active_membership: { role: string } }).active_membership.role = 'dueno';
    me.ficha_conductor_mismo_rut = true;
    providedContext = { kind: 'onboarded', me };
    render(<ConductorDashboardRoute />);
    expect(screen.queryByTestId('navigate')).not.toBeInTheDocument();
    expect(screen.getByTestId('saludo-conductor')).toHaveTextContent(/, Pedro$/);
  });

  it('gate por rol: un dueño onboarded NO ve el panel del conductor, va a /app', () => {
    const me = makeMe();
    (me as unknown as { active_membership: { role: string } }).active_membership.role = 'dueno';
    providedContext = { kind: 'onboarded', me };
    render(<ConductorDashboardRoute />);
    expect(screen.getByTestId('navigate')).toHaveAttribute('data-to', '/app');
    expect(screen.queryByText('Tu próximo viaje')).toBeNull();
  });

  it('la cabecera saluda por el nombre de pila, dice la empresa y enlaza a la configuración', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    render(<ConductorDashboardRoute />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      /^(Buenos días|Buenas tardes|Buenas noches), Pedro$/,
    );
    expect(screen.getByTestId('conductor-empresa')).toHaveTextContent('Transportes Demo Sur S.A.');
    const cogLink = screen.getByTestId('link-configuracion-conductor');
    // El mock ahora mapea `to` → `href`, como hace el Link real.
    expect(cogLink).toHaveAttribute('href', '/app/conductor/configuracion');
  });

  it('iOS PWA: el header del conductor reserva el inset superior (pt-safe)', () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    render(<ConductorDashboardRoute />);
    expect(screen.getByRole('banner')).toHaveClass('pt-safe');
  });

  it('el aviso de seguridad sigue presente, al pie y en tono de copiloto', () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    render(<ConductorDashboardRoute />);
    const pie = screen.getByTestId('pie-seguridad');
    expect(pie).toHaveAttribute('role', 'note');
    expect(pie).toHaveTextContent(
      'Con el camión en marcha, Booster te habla. El teléfono se queda quieto.',
    );
  });

  it('sin servicios → empty state amable, NO crash', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [] });
    render(<ConductorDashboardRoute />);
    expect(await screen.findByText('Camino despejado.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'No tienes viajes asignados. Cuando tu empresa te pase uno, aparece aquí y Booster te avisa.',
      ),
    ).toBeInTheDocument();
  });

  it('sin viajes: «Antes de salir», la voz de un toque y el enlace, sin nombrar «Oye Booster»', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [] });
    const { container } = render(<ConductorDashboardRoute />);
    await screen.findByText('Camino despejado.');
    expect(screen.getByTestId('antes-de-salir')).toHaveTextContent('Ubicación del teléfono');
    expect(screen.getByTestId('antes-de-salir')).toHaveTextContent('Avisos por audio');
    expect(screen.getByTestId('voz-con-un-toque')).toHaveTextContent(
      'La voz, por ahora, con un toque.',
    );
    expect(screen.getByTestId('enlace-letra-color-voz')).toHaveAttribute(
      'href',
      '/app/conductor/configuracion',
    );
    expect(container).not.toHaveTextContent(/oye,? booster/i);
    expect(screen.queryByTestId('cierre-del-dia')).toBeNull();
  });

  it('en ruta ofrece «Voy con demora» y «Falla mecánica» a un toque; por recoger, no', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    const { unmount } = render(<ConductorDashboardRoute />);
    await screen.findByText('Tu próximo viaje');
    expect(screen.queryByTestId('avisos-en-ruta')).toBeNull();
    unmount();

    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    render(<ConductorDashboardRoute />);
    const avisos = await screen.findByTestId('avisos-en-ruta');
    expect(avisos).toHaveTextContent('Si pasa algo, un toque');
    expect(within(avisos).getByTestId('avisos-de-un-toque')).toHaveAttribute(
      'data-motivos',
      'demora,falla_mecanica',
    );
    expect(screen.queryByTestId('cierre-del-dia')).toBeNull();
    expect(screen.queryByTestId('manejo-del-viaje')).toBeNull();
  });

  it('un servicio → muestra "Tu próximo servicio" (singular) con detalles', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    expect(await screen.findByText('Tu próximo viaje')).toBeInTheDocument();
    expect(screen.getByText('BOO-ABC123')).toBeInTheDocument();
    expect(screen.getByText(/Av\. Pajaritos 1234, Maipú/)).toBeInTheDocument();
    expect(screen.getByText(/Av\. Brasil 2345, Valparaíso/)).toBeInTheDocument();
    expect(screen.getByText('DEMO01')).toBeInTheDocument();
    // instrucciones-retiro: por recoger, la tarjeta monta las instrucciones del viaje.
    expect(screen.getByTestId('instrucciones-retiro-conductor')).toHaveAttribute(
      'data-trip-id',
      sampleAssignment.trip.id,
    );
  });

  // editar-anular-cargas §12-P4: contacto, notas y referencia del generador.
  it('muestra el contacto del destinatario y las notas del viaje', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({
      assignments: [
        {
          ...sampleAssignment,
          trip: {
            ...sampleAssignment.trip,
            consignee: { name: 'Bodega La Serena', phone_e164: '+56911111111' },
            notes: 'Andén 4',
            reference: 'PO-1',
          },
        },
      ],
    });
    render(<ConductorDashboardRoute />);
    expect(await screen.findByText('Recibe: Bodega La Serena')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Llamar \+56911111111/ })).toBeInTheDocument();
    expect(screen.getByText('Andén 4')).toBeInTheDocument();
  });

  it('sin ventana no inventa hora', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({
      assignments: [
        {
          ...sampleAssignment,
          trip: {
            ...sampleAssignment.trip,
            pickup_window_start: null,
            pickup_window_end: null,
          },
        },
      ],
    });
    render(<ConductorDashboardRoute />);
    expect(await screen.findByText('Tu próximo viaje')).toBeInTheDocument();
    expect(screen.getByText('Maipú → Valparaíso')).toBeInTheDocument();
    expect(screen.queryByText(/Ventana/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\d{1,2}:\d{2}/)).not.toBeInTheDocument();
  });

  it('múltiples servicios → muestra "Tus servicios asignados" (plural)', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({
      assignments: [
        sampleAssignment,
        {
          ...sampleAssignment,
          id: 'asg-999',
          trip: { ...sampleAssignment.trip, tracking_code: 'BOO-XYZ789' },
        },
      ],
    });
    render(<ConductorDashboardRoute />);
    expect(await screen.findByText('Después')).toBeInTheDocument();
    expect(screen.getByText('BOO-ABC123')).toBeInTheDocument();
    expect(screen.getByText('BOO-XYZ789')).toBeInTheDocument();
  });

  it('sin Teltonika y por recoger, sin permiso: no hay botón de GPS y explica que arranca al recoger', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    queryDriverPermissionsSpy.mockResolvedValue({ mic: 'prompt', geo: 'prompt' });
    render(<ConductorDashboardRoute />);
    await screen.findByTestId(`assignment-card-${sampleAssignment.id}`);
    // Antes: botón «Iniciar reporte GPS» deshabilitado + aviso de permisos. El
    // conductor no sabía si tocarlo o no (reporte del PO, 2026-09-14).
    expect(screen.queryByTestId('gps-start')).toBeNull();
    expect(
      screen.getByText(/Al confirmar la recogida, tu teléfono empezará a reportar/i),
    ).toBeInTheDocument();
    expect(reporterStartSpy).not.toHaveBeenCalled();
  });

  it('sin Teltonika, por recoger y permiso ya concedido: reporta solo (para el geofence), sin botón', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    queryDriverPermissionsSpy.mockResolvedValue({ mic: 'granted', geo: 'granted' });
    render(<ConductorDashboardRoute />);
    await screen.findByTestId(`assignment-card-${sampleAssignment.id}`);
    await waitFor(() => expect(reporterStartSpy).toHaveBeenCalledWith(sampleAssignment.id));
    expect(screen.queryByTestId('gps-start')).toBeNull();
  });

  it('reportando: muestra el contador y NO ofrece detener (para al confirmar la entrega)', async () => {
    reporterState = { ...reporterState, isWatching: true, pointsSent: 42 };
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    expect(await screen.findByText(/42 puntos enviados/)).toBeInTheDocument();
    expect(screen.getByText(/mientras esta pantalla está al frente/)).toBeInTheDocument();
    expect(screen.queryByTestId('gps-stop')).toBeNull();
  });

  it('tras Maps: dice que el reporte se pausó, no que venía enviando en vivo', async () => {
    reporterState = { ...reporterState, isWatching: true, pointsSent: 17, avisoPausa: true };
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    render(<ConductorDashboardRoute />);
    const degradada = await screen.findByTestId('posicion-degradada');
    expect(degradada).toHaveTextContent(
      /El reporte se pausó al salir de esta pantalla\. Ya volvió a enviar/,
    );
    expect(degradada).toHaveTextContent(/17 puntos enviados/);
    expect(screen.queryByTestId('posicion-en-vivo')).toBeNull();
    expect(screen.queryByText(/mientras esta pantalla está al frente/)).toBeNull();
    expect(screen.getByTestId('aviso-maps-pausa')).toHaveTextContent(/Si abres Maps/);
  });

  it('con la pantalla en segundo plano el estado dice que el reporte está pausado', async () => {
    reporterState = { ...reporterState, isWatching: true, pointsSent: 3, enSegundoPlano: true };
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    render(<ConductorDashboardRoute />);
    const degradada = await screen.findByTestId('posicion-degradada');
    expect(degradada).toHaveTextContent(/El reporte está pausado/);
    expect(degradada).toHaveTextContent(/última posición/);
    expect(screen.queryByTestId('posicion-en-vivo')).toBeNull();
  });

  it('con Teltonika: el camión reporta solo; ni botón ni watch del teléfono', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({
      assignments: [
        { ...sampleAssignment, vehicle: { id: 'veh-1', plate: 'JLKT54', has_teltonika: true } },
      ],
    });
    queryDriverPermissionsSpy.mockResolvedValue({ mic: 'granted', geo: 'granted' });
    render(<ConductorDashboardRoute />);
    expect(
      await screen.findByText('Tu camión reporta la posición solo. No tienes que hacer nada.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('gps-start')).toBeNull();
    expect(screen.queryByTestId('aviso-maps-pausa')).toBeNull();
    expect(reporterStartSpy).not.toHaveBeenCalled();
  });

  it('sin Teltonika: confirmar la recogida arranca el reporte del teléfono', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    apiPatchSpy.mockResolvedValue({ ok: true, already_picked_up: false });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByTestId('confirmar-recogida'));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));
    await waitFor(() => expect(reporterStartSpy).toHaveBeenCalledWith(sampleAssignment.id));
  });

  // editar-anular-cargas §9: con un cambio pendiente no se recoge; el conductor no ve qué cambia.
  it('con un cambio pendiente muestra el aviso y deshabilita iniciar el viaje', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({
      assignments: [
        {
          ...sampleAssignment,
          trip: {
            ...sampleAssignment.trip,
            cambio_pendiente: { existe: true, creado_en: '2026-11-09T15:00:00.000Z' },
          },
        },
      ],
    });
    render(<ConductorDashboardRoute />);
    expect(await screen.findByTestId('cambio-pendiente-conductor')).toHaveTextContent(
      'Hay un cambio pendiente. Espera la respuesta de tu transportista antes de recoger.',
    );
    expect(screen.getByTestId('confirmar-recogida')).toBeDisabled();
  });

  it('en ruta sin posición: avisa y ofrece reintentar la ubicación', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    render(<ConductorDashboardRoute />);
    const retry = await screen.findByTestId('gps-retry');
    expect(screen.getByText(/No estamos recibiendo tu posición/i)).toBeInTheDocument();
    reporterStartSpy.mockClear();
    fireEvent.click(retry);
    expect(reporterStartSpy).toHaveBeenCalledWith(sampleAssignment.id);
  });

  it('con cola pendiente muestra cuántas posiciones esperan señal', async () => {
    reporterState = { ...reporterState, isWatching: true, pointsSent: 3, queued: 4 };
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    render(<ConductorDashboardRoute />);
    expect(await screen.findByText(/4 pendientes de envío/)).toBeInTheDocument();
  });

  it('confirmar la entrega DRENA la cola antes del PATCH (las posiciones sin señal cuentan)', async () => {
    reporterState = { ...reporterState, isWatching: true, pointsSent: 3, queued: 2 };
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    const orden: string[] = [];
    reporterFlushSpy.mockImplementation(async () => {
      orden.push('flush');
      return { enviados: 2, restantes: 0 };
    });
    apiPatchSpy.mockImplementation(async () => {
      orden.push('patch');
      return { ok: true };
    });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /^Confirmar entrega$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));
    await waitFor(() => expect(apiPatchSpy).toHaveBeenCalled());
    expect(orden).toEqual(['flush', 'patch']);
  });

  // mapa-unico-viaje: un solo mapa por pantalla, desde la posición real.
  it('no monta la tarjeta de ruta sugerida: el único mapa es el de «Cómo llegar»', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    await screen.findByTestId(`assignment-card-${sampleAssignment.id}`);
    expect(screen.queryByTestId('assignment-eco-route-card')).not.toBeInTheDocument();
  });

  it('el mapa parte de la última posición del teléfono', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    ecoRouteState = { data: { polyline_encoded: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' } };
    reporterState.lastPosition = {
      latitude: -33.39,
      longitude: -70.661,
      timestamp: '2026-11-30T15:00:00.000Z',
    };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByTestId('navegar-origen'));
    expect(await screen.findByTestId('eco-route-map')).toHaveAttribute(
      'data-posicion',
      '-33.39,-70.661',
    );
    expect(screen.getAllByTestId('eco-route-map')).toHaveLength(1);
  });

  it('tras entregar muestra el resultado: huella, distancia, cobertura y línea de método (solo lectura)', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    apiPatchSpy.mockResolvedValue({ ok: true });
    resultadoSpy.mockResolvedValue({
      assignment: {
        id: sampleAssignment.id,
        status: 'entregado',
        picked_up_at: '2026-09-14T16:44:36Z',
        delivered_at: '2026-09-14T17:01:57Z',
      },
      trip: { id: 'trip-1', tracking_code: 'BOO-ABC123' },
      metrics: {
        distance_km_estimated: '500.00',
        distance_km_actual: '2.51',
        carbon_emissions_kgco2e_estimated: '33.475',
        carbon_emissions_kgco2e_actual: '2.691',
        precision_method: 'modelado',
        glec_version: '3.0',
        route_data_source: 'teltonika_gps',
        coverage_pct: '100.00',
        certification_level: 'secundario_modeled',
        linea_metodo:
          'Distancia medida por GPS del vehículo (cobertura 100 %) · Consumo modelado según GLEC v3.0',
        certificate_pdf_url: 'gs://x',
        certificate_sha256: 'abc',
        certificate_kms_key_version: '1',
        certificate_issued_at: '2026-09-14T21:40:40Z',
      },
      certificate: {
        issued_at: '2026-09-14T21:40:40Z',
        sha256: 'abc',
        verify_url: 'https://api.boosterchile.com/certificates/BOO-ABC123/verify',
      },
    });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /^Confirmar entrega$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));
    await screen.findByText(/kg CO₂e/);
    const panel = screen.getByTestId('resultado-viaje');
    expect(panel).toHaveTextContent('2,7 kg CO₂e');
    expect(panel).toHaveTextContent(/2,5 km|2.5 km/);
    expect(panel).toHaveTextContent(/100 %/);
    expect(panel).toHaveTextContent(/Distancia medida por GPS del vehículo/);
    // Solo lectura: ningún botón de acción sobre el viaje además de la descarga.
    expect(screen.queryByRole('button', { name: /Confirmar/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Descargar certificado/i }));
    await waitFor(() => expect(descargarCertificadoSpy).toHaveBeenCalledWith(sampleAssignment.id));
  });

  it('tras entregar, mientras el certificado se emite, lo dice y no ofrece descargar', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    apiPatchSpy.mockResolvedValue({ ok: true });
    resultadoSpy.mockResolvedValue({
      assignment: {
        id: sampleAssignment.id,
        status: 'entregado',
        picked_up_at: null,
        delivered_at: '2026-09-14T17:01:57Z',
      },
      trip: { id: 'trip-1', tracking_code: 'BOO-ABC123' },
      metrics: {
        distance_km_estimated: '500.00',
        distance_km_actual: null,
        carbon_emissions_kgco2e_estimated: '33.475',
        carbon_emissions_kgco2e_actual: null,
        precision_method: 'modelado',
        glec_version: '3.0',
        route_data_source: 'maps_directions',
        coverage_pct: '0.00',
        certification_level: 'secundario_modeled',
        linea_metodo:
          'Distancia estimada por ruta (Google Routes) · Consumo modelado según GLEC v3.0',
        certificate_pdf_url: null,
        certificate_sha256: null,
        certificate_kms_key_version: null,
        certificate_issued_at: null,
      },
      certificate: null,
    });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /^Confirmar entrega$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));
    await screen.findByText(/Certificado en proceso/i);
    const panel = screen.getByTestId('resultado-viaje');
    expect(panel).toHaveTextContent(/Certificado en proceso/i);
    expect(panel).toHaveTextContent(/estimad/i);
    expect(screen.queryByRole('button', { name: /Descargar certificado/i })).toBeNull();
  });

  it('confirmar la entrega detiene el reporte del teléfono', async () => {
    reporterState = { ...reporterState, isWatching: true, pointsSent: 7 };
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    apiPatchSpy.mockResolvedValue({ ok: true });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /^Confirmar entrega$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));
    await waitFor(() => expect(reporterStopSpy).toHaveBeenCalled());
  });

  it('error 404 de /me/assignments → mensaje amable, no stack trace', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    const { ApiError } = await import('../lib/api-client.js');
    apiGetSpy.mockRejectedValue(new ApiError(404, 'not_found', { code: 'not_found' }));
    render(<ConductorDashboardRoute />);
    expect(
      await screen.findByText(/No encontramos tu cuenta\. Vuelve a iniciar sesión/i),
    ).toBeInTheDocument();
  });

  it('vocabulario español neutro — no "tenés/elegí/acá/querés"', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [] });
    const { container } = render(<ConductorDashboardRoute />);
    await screen.findByText(/No tienes viajes asignados/i);
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/\btenés\b/i);
    expect(text).not.toMatch(/\belegí\b/i);
    expect(text).not.toMatch(/\bquerés\b/i);
    expect(text).not.toMatch(/\bacá\b/i);
  });

  it('vocabulario driver — usa "servicio" (no "oferta")', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    await screen.findByText('Tu próximo viaje');
    // El driver no negocia ofertas — la palabra "oferta" no debería aparecer en su superficie.
    expect(screen.queryByText(/\boferta(s)?\b/i)).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Auditoría 2026-08-01 — lo que el conductor necesita para hacer su trabajo
// ---------------------------------------------------------------------------
// El dashboard mostraba el servicio pero no dejaba operarlo: sin navegación al
// destino y sin forma de confirmar la entrega. La única salida era un link a
// `/app/asignaciones/$id`, pantalla del TRANSPORTISTA — el conductor pasa su
// gate (su empresa es transportista) y termina viendo herramientas de su jefe:
// "asignar conductor" y el factoring de Cobra hoy.
describe('ConductorDashboardRoute — acciones del servicio', () => {
  it('por recoger: ofrece ir al ORIGEN, no al destino', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    const nav = await screen.findByTestId('navegar-origen');
    // Antes de recoger, el conductor va al origen. «Navegar al destino» acá
    // confundía (reporte del PO, 2026-09-14). El botón principal se queda en
    // esta pantalla: Maps es el enlace secundario, con el aviso de pausa.
    expect(nav.tagName).toBe('BUTTON');
    expect(nav).not.toHaveAttribute('href');
    expect(screen.queryByTestId('navegar-destino')).toBeNull();
    const maps = screen.getByTestId('abrir-maps-origen');
    expect(maps.getAttribute('href') ?? '').toContain(encodeURIComponent('Av. Pajaritos 1234'));
    expect(maps).toHaveTextContent(/pausa el reporte GPS/);
  });

  it('en ruta monta la sugerencia de eco-routing (T10-23); antes de recoger no', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    render(<ConductorDashboardRoute />);
    expect(
      await screen.findByTestId(`sugerencia-ruta-mock-${sampleAssignment.id}`),
    ).toBeInTheDocument();
  });

  it('por recoger no muestra sugerencias de ruta', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'asignado' }] });
    render(<ConductorDashboardRoute />);
    await screen.findByTestId(`assignment-card-${sampleAssignment.id}`);
    expect(screen.queryByTestId(`sugerencia-ruta-mock-${sampleAssignment.id}`)).toBeNull();
  });

  it('«Ir al destino» abre la ruta en la pantalla y no sale a Maps', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    ecoRouteState = { data: { polyline_encoded: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' } };
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    render(<ConductorDashboardRoute />);
    const nav = await screen.findByTestId('navegar-destino');
    expect(nav.tagName).toBe('BUTTON');
    expect(nav).not.toHaveAttribute('href');
    expect(screen.queryByTestId('ruta-en-app')).toBeNull();
    fireEvent.click(nav);
    expect(open).not.toHaveBeenCalled();
    expect(await screen.findByTestId('ruta-en-app')).toBeInTheDocument();
    expect(screen.getByTestId('eco-route-map')).toHaveTextContent('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    const maps = screen.getByTestId('abrir-maps-destino');
    expect(maps).toHaveTextContent('Abrir en Maps (pausa el reporte GPS)');
    expect(screen.queryByRole('link', { name: /^Ir al destino$/ })).toBeNull();
  });

  it('la ruta en la pantalla no detiene el reporte del teléfono', async () => {
    reporterState = { ...reporterState, isWatching: true, pointsSent: 4 };
    ecoRouteState = { data: { polyline_encoded: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' } };
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByTestId('navegar-destino'));
    expect(await screen.findByTestId('ruta-en-app')).toHaveTextContent(
      /el teléfono sigue enviando la posición/,
    );
    expect(reporterStopSpy).not.toHaveBeenCalled();
    const vivo = screen.getByTestId('posicion-en-vivo');
    expect(vivo).toHaveTextContent(/mientras esta pantalla está al frente/);
    expect(vivo).toHaveTextContent(/4 puntos enviados/);
    expect(screen.getByTestId('navegar-destino').tagName).toBe('BUTTON');
    expect(screen.getByTestId('abrir-maps-destino')).toHaveTextContent(/pausa el reporte GPS/);
  });

  it('con ruta eco: Maps (secundario) va a las COORDENADAS del destino, no al texto', async () => {
    // Polyline de ejemplo de Google: (38.5,-120.2) → (40.7,-120.95) → (43.252,-126.453).
    ecoRouteState = { data: { polyline_encoded: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' } };
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    render(<ConductorDashboardRoute />);
    const maps = await screen.findByTestId('abrir-maps-destino');
    const href = maps.getAttribute('href') ?? '';
    expect(href).toContain(`destination=${encodeURIComponent('43.252,-126.453')}`);
    expect(href).not.toContain(encodeURIComponent('Av. Brasil 2345'));
    expect(href).toContain('travelmode=driving');
    expect(screen.getByTestId('navegar-destino').tagName).toBe('BUTTON');
  });

  it('con ruta eco: Maps del origen va a las coordenadas del origen', async () => {
    ecoRouteState = { data: { polyline_encoded: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' } };
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    const maps = await screen.findByTestId('abrir-maps-origen');
    expect(maps.getAttribute('href') ?? '').toContain(
      `destination=${encodeURIComponent('38.5,-120.2')}`,
    );
    expect(screen.getByTestId('navegar-origen').tagName).toBe('BUTTON');
  });

  it('sin ruta eco: Maps cae al texto de la dirección y el panel lo dice', async () => {
    ecoRouteState = { data: { polyline_encoded: null } };
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    const href = (await screen.findByTestId('abrir-maps-origen')).getAttribute('href') ?? '';
    expect(href).toContain(encodeURIComponent('Av. Pajaritos 1234'));
    expect(href).toContain('travelmode=driving');
    fireEvent.click(screen.getByTestId('navegar-origen'));
    const panel = await screen.findByTestId('ruta-en-app');
    expect(panel).toHaveTextContent('Av. Pajaritos 1234');
    expect(screen.getByTestId('ruta-en-app-sin-dibujo')).toHaveTextContent(
      'Todavía no hay un dibujo de la ruta.',
    );
    expect(screen.queryByTestId('eco-route-map')).toBeNull();
  });

  it('mientras carga la ruta, el panel no dice que no hay dibujo', async () => {
    ecoRouteState = { isPending: true };
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByTestId('navegar-origen'));
    expect(await screen.findByTestId('ruta-en-app-cargando')).toBeInTheDocument();
    expect(screen.queryByTestId('ruta-en-app-sin-dibujo')).toBeNull();
    expect(screen.queryByTestId('eco-route-map')).toBeNull();
  });

  it('en ruta: ofrece ir al destino dentro de la pantalla', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    render(<ConductorDashboardRoute />);
    const nav = await screen.findByTestId('navegar-destino');
    expect(nav.tagName).toBe('BUTTON');
    expect(nav).toHaveTextContent(/Ir al destino/);
    expect(screen.queryByTestId('navegar-origen')).toBeNull();
    const maps = screen.getByTestId('abrir-maps-destino');
    expect(maps.getAttribute('href') ?? '').toContain(encodeURIComponent('Av. Brasil 2345'));
    expect(maps).toHaveTextContent(/pausa el reporte GPS/);
  });

  it('con Teltonika: Maps no dice que pausa el GPS del teléfono', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({
      assignments: [
        {
          ...sampleAssignment,
          status: 'recogido',
          vehicle: { id: 'veh-1', plate: 'JLKT54', has_teltonika: true },
        },
      ],
    });
    render(<ConductorDashboardRoute />);
    const maps = await screen.findByTestId('abrir-maps-destino');
    expect(maps).toHaveTextContent('Abrir en Maps');
    expect(maps).not.toHaveTextContent(/pausa el reporte GPS/);
    expect(screen.getByTestId('navegar-destino').tagName).toBe('BUTTON');
  });

  it('permite confirmar la entrega desde su propia pantalla', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    apiPatchSpy.mockResolvedValue({ ok: true });

    render(<ConductorDashboardRoute />);

    const btn = await screen.findByRole('button', { name: /Confirmar entrega/i });
    fireEvent.click(btn);
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));

    await waitFor(() =>
      expect(apiPatchSpy).toHaveBeenCalledWith(
        `/assignments/${sampleAssignment.id}/confirmar-entrega`,
        expect.any(Object),
      ),
    );
  });

  it('pide confirmación inline antes de marcar la entrega; «No» cancela sin PATCH', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /^Confirmar entrega$/i })); // sin confirmar
    // Es una acción irreversible en la operación: no puede dispararse por un
    // toque accidental con el celular en el bolsillo. Y sin window.confirm:
    // en la PWA de iOS salía como diálogo del sistema, sin estilo ni control.
    const franja = await screen.findByTestId('confirmacion-inline');
    expect(franja).toHaveTextContent(/¿Confirmas que entregaste esta carga\?/);
    expect(apiPatchSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^No$/i }));
    expect(screen.queryByTestId('confirmacion-inline')).toBeNull();
    expect(apiPatchSpy).not.toHaveBeenCalled();
  });

  // Hallazgo del e2e contra API real (2026-08-02): con
  // REQUIRE_DOCUMENT_TO_CLOSE=true (default, config.ts) el cierre devuelve
  // 409 documento_requerido mientras el viaje no tenga guía/factura subida.
  // El conductor NO puede subirla —`requireWriteRole` exige dueno|admin|
  // despachador— así que un mensaje genérico lo deja golpeando el botón
  // contra una pared. La UI tiene que nombrar el bloqueo y a quién pedírselo.
  it('409 documento_requerido → dice qué falta y quién lo resuelve', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    apiPatchSpy.mockRejectedValue(new ApiError(409, 'documento_requerido', {}));

    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar entrega/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));

    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent ?? '').toMatch(/documento|guía|guia|factura/i);
    // Nunca culpar a la señal: el request llegó y el backend contestó.
    expect(alerta.textContent ?? '').not.toMatch(/señal|senal/i);
  });

  it('409 ted_no_decodificado → pide esperar, no reintentar a ciegas', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    apiPatchSpy.mockRejectedValue(new ApiError(409, 'ted_no_decodificado', {}));

    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar entrega/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));

    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent ?? '').toMatch(/procesando|minutos/i);
    expect(alerta.textContent ?? '').not.toMatch(/señal|senal/i);
  });

  it('caída de red sí culpa a la señal', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    apiPatchSpy.mockRejectedValue(new TypeError('Failed to fetch'));

    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar entrega/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));

    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent ?? '').toMatch(/señal|conexión/i);
  });

  it('403 not_assigned_driver → solo el conductor asignado, sin volver a ofrecer confirmar', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({
      assignments: [
        {
          ...sampleAssignment,
          status: 'recogido',
          vehicle: { id: 'veh-1', plate: 'TEST01', has_teltonika: true },
        },
      ],
    });
    apiPatchSpy.mockRejectedValue(
      new ApiError(403, 'not_assigned_driver', { code: 'not_assigned_driver' }),
    );

    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /^Confirmar entrega$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));

    const alerta = await screen.findByText(/solo el conductor asignado puede confirmar/i);
    expect(alerta.textContent ?? '').not.toMatch(/reintent|intenta de nuevo|señal/i);
    expect(screen.queryByRole('button', { name: /^Confirmar entrega$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reintentar/i })).not.toBeInTheDocument();
  });

  it('403 not_assigned_driver en por recoger no deja el enlace de entrega', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    apiPatchSpy.mockRejectedValue(
      new ApiError(403, 'not_assigned_driver', { code: 'not_assigned_driver' }),
    );

    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByTestId('entrega-sin-recogida'));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));

    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent ?? '').toMatch(/solo el conductor asignado puede confirmar/i);
    expect(screen.queryByTestId('entrega-sin-recogida')).not.toBeInTheDocument();
    expect(screen.getByTestId('confirmar-recogida')).toBeInTheDocument();
  });

  it('ya entregada (409 invalid_status) no queda como error del conductor', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    apiPatchSpy.mockRejectedValue(
      new ApiError(409, 'invalid_status', { current_status: 'entregado' }),
    );

    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar entrega/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));

    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent ?? '').toMatch(/ya .*(entregad|cerrad)/i);
  });

  // El paso `asignado → recogido` estaba modelado en la máquina de estados
  // desde 2026-06 y NADIE lo escribía. Sin él, la pantalla de Servicios del
  // despachador decía «Por recoger» para un camión ya en ruta, y el
  // consignatario no veía posición en su link de tracking.
  it('con el servicio asignado ofrece confirmar la recogida', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    apiPatchSpy.mockResolvedValue({ ok: true, already_picked_up: false });

    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar retiro/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));

    await waitFor(() =>
      expect(apiPatchSpy).toHaveBeenCalledWith(
        `/assignments/${sampleAssignment.id}/confirmar-recogida`,
      ),
    );
  });

  it('pide confirmación inline antes de marcar la recogida; «No» cancela sin PATCH', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar retiro/i })); // sin confirmar
    const franja = await screen.findByTestId('confirmacion-inline');
    expect(franja).toHaveTextContent(/¿Confirmas que ya cargaste esta carga en el camión\?/);
    expect(apiPatchSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^No$/i }));
    expect(screen.queryByTestId('confirmacion-inline')).toBeNull();
    expect(apiPatchSpy).not.toHaveBeenCalled();
  });

  it('ya recogido → no vuelve a ofrecerlo, y la entrega sigue disponible', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({
      assignments: [{ ...sampleAssignment, status: 'recogido' }],
    });
    render(<ConductorDashboardRoute />);
    await screen.findByTestId(`assignment-card-${sampleAssignment.id}`);

    expect(screen.queryByRole('button', { name: /Confirmar retiro/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Confirmar entrega/i })).toBeInTheDocument();
  });

  it('la entrega NO exige haber confirmado la recogida', async () => {
    // Bloquear el cierre por un botón olvidado castigaría al conductor en
    // terreno: llegaría a destino con la carga entregada y la app le diría
    // que no puede cerrar. La tabla de transiciones ya permite
    // asignado → entregado.
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    apiPatchSpy.mockResolvedValue({ ok: true });

    render(<ConductorDashboardRoute />);
    const entrega = await screen.findByRole('button', { name: /Confirmar entrega/i });
    expect(entrega).not.toBeDisabled();
    fireEvent.click(entrega);
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));

    await waitFor(() =>
      expect(apiPatchSpy).toHaveBeenCalledWith(
        `/assignments/${sampleAssignment.id}/confirmar-entrega`,
        expect.any(Object),
      ),
    );
  });

  // T9 (medicion-huella-segmento): disparo híbrido. El geofence del origen
  // (evaluado en el API con cada posición reportada) SUGIERE la recogida; el
  // conductor confirma con un tap y viaja `picked_up_at` = instante del cruce.
  it('dentro del geofence del origen → sugiere la recogida y el tap manda picked_up_at del cruce', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    apiPatchSpy.mockResolvedValue({ ok: true, already_picked_up: false });
    const cruce = '2026-08-02T09:30:00.000Z';
    reporterState = {
      ...reporterState,
      isWatching: true,
      pointsSent: 3,
      lastGeofence: { estado: 'dentro', distanciaM: 40, at: cruce },
    };

    render(<ConductorDashboardRoute />);

    const sugerencia = await screen.findByTestId('sugerencia-recogida');
    expect(sugerencia.textContent ?? '').toMatch(/punto de recogida/i);
    fireEvent.click(screen.getByRole('button', { name: /Confirmar retiro/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));

    await waitFor(() =>
      expect(apiPatchSpy).toHaveBeenCalledWith(
        `/assignments/${sampleAssignment.id}/confirmar-recogida`,
        { picked_up_at: cruce },
      ),
    );
  });

  it('origen sin geocodificar (sin_origen) → no sugiere, pero el tap manual sigue disponible sin body', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    apiPatchSpy.mockResolvedValue({ ok: true, already_picked_up: false });
    reporterState = {
      ...reporterState,
      isWatching: true,
      lastGeofence: { estado: 'sin_origen', distanciaM: null, at: '2026-08-02T09:30:00.000Z' },
    };

    render(<ConductorDashboardRoute />);
    await screen.findByTestId(`assignment-card-${sampleAssignment.id}`);

    expect(screen.queryByTestId('sugerencia-recogida')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar retiro/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));
    await waitFor(() =>
      expect(apiPatchSpy).toHaveBeenCalledWith(
        `/assignments/${sampleAssignment.id}/confirmar-recogida`,
      ),
    );
  });

  it('recogida fallida → mensaje accionable, sin culpar a la señal si el backend contestó', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    apiPatchSpy.mockRejectedValue(new ApiError(409, 'invalid_status', {}));

    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar retiro/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));

    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent ?? '').not.toMatch(/señal|senal/i);
  });

  it('NO manda al conductor a la pantalla del transportista', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    await screen.findByTestId(`assignment-card-${sampleAssignment.id}`);

    const links = Array.from(document.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links.some((h) => h?.includes('/app/asignaciones/'))).toBe(false);
  });
});

describe('ConductorDashboardRoute — chat in-app del viaje', () => {
  it('con servicio asignado ofrece chat con el generador (mismo ChatPanel)', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    const btn = await screen.findByTestId('abrir-chat-viaje');
    expect(btn).toHaveAttribute('aria-label', 'Abrir chat con el generador de carga');
    fireEvent.click(btn);
    const panel = screen.getByTestId('chat-panel');
    expect(panel).toHaveAttribute('data-assignment-id', sampleAssignment.id);
    expect(panel).toHaveAttribute('data-readonly', 'false');
  });

  it('tras entregar el chat queda read-only', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({
      assignments: [{ ...sampleAssignment, status: 'recogido' }],
    });
    apiPatchSpy.mockResolvedValue({});
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByTestId('confirmar-entrega'));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));
    await waitFor(() => expect(apiPatchSpy).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('abrir-chat-viaje'));
    expect(screen.getByTestId('chat-panel')).toHaveAttribute('data-readonly', 'true');
  });

  it('sin servicios no hay chat', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [] });
    render(<ConductorDashboardRoute />);
    await screen.findByText(/No tienes viajes asignados/i);
    expect(screen.queryByTestId('abrir-chat-viaje')).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Auditoría 2026-08-01 — P1 del dashboard
// ---------------------------------------------------------------------------
describe('ConductorDashboardRoute — mantenerse al día', () => {
  it('ofrece actualizar la lista sin recargar la app', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [] });
    render(<ConductorDashboardRoute />);
    await screen.findByText(/No tienes viajes asignados/i);

    // Un servicio despachado con la pantalla abierta no aparecía nunca: el
    // fetch era único en mount y el conductor tenía que saber recargar.
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    fireEvent.click(screen.getByRole('button', { name: /Actualizar/i }));

    expect(await screen.findByTestId(`assignment-card-${sampleAssignment.id}`)).toBeInTheDocument();
  });

  it('un fallo del servidor se explica en lenguaje del conductor', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    const { ApiError } = await import('../lib/api-client.js');
    apiGetSpy.mockRejectedValue(new ApiError(500, 'boom', null));
    render(<ConductorDashboardRoute />);

    const alerta = await screen.findByRole('alert');
    // Antes mostraba `Error 500: boom` — ruido inútil para quien está en ruta.
    expect(alerta.textContent ?? '').not.toMatch(/Error 500|boom/);
    expect(alerta.textContent ?? '').toMatch(/intenta|señal|nuevamente/i);
  });

  it('si no se puede leer el permiso de GPS, no queda un botón muerto: explica que arranca al recoger', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    queryDriverPermissionsSpy.mockRejectedValue(new Error('permissions API no disponible'));
    render(<ConductorDashboardRoute />);
    expect(
      await screen.findByText(/Al confirmar la recogida, tu teléfono empezará a reportar/i),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('gps-start')).toBeNull();
  });

  it('mientras actualiza, el botón lo dice (no parece muerto)', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [] });
    render(<ConductorDashboardRoute />);
    await screen.findByText(/No tienes viajes asignados/i);
    let resolver: ((v: unknown) => void) | undefined;
    apiGetSpy.mockReturnValueOnce(
      new Promise((r) => {
        resolver = r;
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /^Actualizar$/i }));
    // El PO tocó «Actualizar» y «no funcionó»: sí recargaba, pero sin ninguna
    // señal visible (7 GET /me/assignments en el log, 2026-09-14).
    expect(await screen.findByRole('button', { name: /Actualizando/i })).toBeDisabled();
    resolver?.({ assignments: [] });
    expect(await screen.findByRole('button', { name: /^Actualizar$/i })).not.toBeDisabled();
  });
});

describe('ConductorDashboardRoute — voz honesta y orden del Inicio (frente 9)', () => {
  beforeEach(() => {
    providedContext = { kind: 'onboarded', me: makeMe() };
  });

  it('con la activación por voz apagada, el Inicio no nombra «Oye Booster»: sin viaje y con viaje', async () => {
    const { unmount } = render(<ConductorDashboardRoute />);
    await screen.findByText('Camino despejado.');
    expect(document.body.textContent).not.toMatch(/oye booster/i);
    unmount();

    reconocedorDePrueba = reconocedorQueHabla().ctrl;
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    await screen.findByTestId('voz-conductor');
    expect(document.body.textContent).not.toMatch(/oye booster/i);
    expect(screen.queryByTestId('wake-word-active-banner')).toBeNull();
  });

  it('con la bandera encendida y la preferencia apagada, tampoco la nombra', async () => {
    wakeWordFlag = true;
    render(<ConductorDashboardRoute />);
    await screen.findByText('Camino despejado.');
    expect(document.body.textContent).not.toMatch(/oye booster/i);
  });

  it('lo primero es el saludo y enseguida el viaje; la voz y el aviso van después', async () => {
    reconocedorDePrueba = reconocedorQueHabla().ctrl;
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    const bloque = await screen.findByTestId('bloque-fase');
    const saludo = screen.getByTestId('saludo-conductor');
    const sigue = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(saludo.compareDocumentPosition(bloque) & sigue).toBeTruthy();
    expect(
      bloque.compareDocumentPosition(screen.getByTestId('voz-conductor')) & sigue,
    ).toBeTruthy();
    // El primer texto de la pantalla es la línea de la empresa o el saludo.
    const primerTexto = document.body.textContent?.trim() ?? '';
    expect(primerTexto.startsWith('Transportes Demo Sur S.A. · DEMO01')).toBe(true);
    expect(screen.getByTestId('conductor-empresa').nextElementSibling).toBe(saludo);
  });

  it('el saludo sigue la fase: «Buen camino» al retirar', async () => {
    apiGetSpy.mockResolvedValue({ assignments: [{ ...sampleAssignment, status: 'recogido' }] });
    render(<ConductorDashboardRoute />);
    await screen.findByTestId('bloque-fase');
    // El saludo se entera de la fase en un efecto posterior al render del viaje.
    await waitFor(() =>
      expect(screen.getByTestId('saludo-conductor')).toHaveTextContent('Buen camino, Pedro'),
    );
  });

  it('decir «confirmar retiro» abre la confirmación y no confirma por sí solo', async () => {
    const reconocedor = reconocedorQueHabla();
    reconocedorDePrueba = reconocedor.ctrl;
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    await screen.findByTestId('voz-conductor');
    act(() => reconocedor.decir('confirmar_retiro'));
    expect(await screen.findByTestId('confirmacion-inline')).toHaveTextContent(
      '¿Confirmas que ya cargaste esta carga en el camión?',
    );
    expect(apiPatchSpy).not.toHaveBeenCalled();
  });

  it('decir «incidente» abre el panel y «repetir» dice a dónde va el viaje', async () => {
    const reconocedor = reconocedorQueHabla();
    reconocedorDePrueba = reconocedor.ctrl;
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    await screen.findByTestId('voz-conductor');
    act(() => reconocedor.decir('marcar_incidente'));
    expect(await screen.findByTestId('incidente-panel')).toBeInTheDocument();
    act(() => reconocedor.decir('repetir'));
    expect(screen.getByTestId('voz-conductor-aviso')).toHaveTextContent(
      'Tu próximo viaje va a Av. Brasil 2345, Valparaíso.',
    );
  });
});

describe('ConductorDashboardRoute — el wake-word no miente sobre el micrófono', () => {
  it('con el flag ON y la preferencia activa, NO afirma que está escuchando', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [] });
    wakeWordFlag = true;
    wakeWordPreferido = true;

    render(<ConductorDashboardRoute />);
    const banner = await screen.findByTestId('wake-word-active-banner');

    // El controller es un stub declarado (`services/wake-word.ts`): no toca el
    // micrófono. Decirle al conductor "Escuchando" es una afirmación falsa
    // sobre su privacidad — la peor clase de placebo.
    expect(banner.textContent ?? '').not.toMatch(/escuchando/i);
    expect(banner.textContent ?? '').toMatch(/pronto|disponible|preparando/i);
  });
});

describe('ConductorDashboardRoute — accesibilidad', () => {
  it('no tiene violaciones de a11y con un servicio asignado (vitest-axe)', async () => {
    const { axe } = await import('vitest-axe');
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });

    const { baseElement } = render(<ConductorDashboardRoute />);
    await screen.findByTestId(`assignment-card-${sampleAssignment.id}`);

    // color-contrast off: jsdom no computa layout/canvas (lo cubre ui-tokens).
    const results = await axe(baseElement, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});

// ruta-parada-servicio parte 6 (spec §4.8): la hoja de ruta del conductor.
describe('ConductorDashboardRoute — hoja de ruta', () => {
  const parada = (
    orden: number,
    tipo: 'recogida' | 'entrega',
    asignacionId: string,
    codigo: string,
    cambios: Record<string, unknown> = {},
  ) => ({
    orden,
    tipo,
    resuelta_en: null,
    asignacion_id: asignacionId,
    cancelado: false,
    codigo_seguimiento: codigo,
    direccion: tipo === 'recogida' ? `Bodega ${codigo}` : `Cliente ${codigo}`,
    ventana: tipo === 'recogida' ? { desde: null, hasta: null } : null,
    contacto:
      tipo === 'entrega' ? { nombre: `Recibe ${codigo}`, telefono_e164: '+56911111111' } : null,
    notas: null,
    referencia: null,
    tipo_carga: 'carga_seca',
    peso_kg: 1000,
    ...cambios,
  });
  const otro = {
    ...sampleAssignment,
    id: 'asg-999',
    ruta_id: 'ruta-1',
    trip: { ...sampleAssignment.trip, id: 'trip-999', tracking_code: 'BOO-XYZ789' },
  };
  const primero = { ...sampleAssignment, ruta_id: 'ruta-1' };
  const A = sampleAssignment.id;
  const HOJA = {
    id: 'ruta-1',
    estado: 'en_curso',
    paradas: [
      parada(0, 'recogida', 'asg-999', 'BOO-XYZ789', { resuelta_en: '2026-11-12T13:00:00.000Z' }),
      parada(1, 'recogida', A, 'BOO-ABC123'),
      parada(2, 'entrega', 'asg-999', 'BOO-XYZ789'),
      parada(3, 'entrega', A, 'BOO-ABC123'),
    ],
  };

  it('con varias cargas en la ruta, muestra las paradas en orden y cuál sigue', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [primero, otro], rutas: [HOJA] });
    render(<ConductorDashboardRoute />);

    const hoja = await screen.findByRole('region', { name: 'Hoja de ruta' });
    const items = within(hoja).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^1.*Recoger.*BOO-XYZ789.*Bodega BOO-XYZ789.*Hecha/),
      expect.stringMatching(/^2.*Recoger.*BOO-ABC123.*Bodega BOO-ABC123.*Sigue/),
      expect.stringMatching(/^3.*Entregar.*BOO-XYZ789.*Cliente BOO-XYZ789.*Recibe BOO-XYZ789/),
      expect.stringMatching(/^4.*Entregar.*BOO-ABC123/),
    ]);
    expect(within(hoja).getByText('4 paradas · 1 hecha')).toBeInTheDocument();
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[0]).not.toHaveAttribute('aria-current');
  });

  it('la tarjeta destacada es la carga de la parada que sigue, no la más reciente', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    // La API entrega primero la más reciente (asg-999); en la ruta sigue la otra.
    apiGetSpy.mockResolvedValue({ assignments: [otro, primero], rutas: [HOJA] });
    render(<ConductorDashboardRoute />);
    await screen.findByRole('region', { name: 'Hoja de ruta' });
    const tarjetas = screen.getAllByTestId(/^assignment-card-/);
    expect(tarjetas.map((t) => t.getAttribute('data-testid'))).toEqual([
      `assignment-card-${A}`,
      'assignment-card-asg-999',
    ]);
  });

  it('una parada de una carga cancelada se muestra tachada y no cuenta como la que sigue', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    const hoja = {
      ...HOJA,
      paradas: [
        parada(0, 'recogida', 'asg-999', 'BOO-XYZ789', { cancelado: true }),
        parada(1, 'recogida', A, 'BOO-ABC123'),
        parada(2, 'entrega', 'asg-999', 'BOO-XYZ789', { cancelado: true }),
        parada(3, 'entrega', A, 'BOO-ABC123'),
      ],
    };
    apiGetSpy.mockResolvedValue({ assignments: [primero], rutas: [hoja] });
    render(<ConductorDashboardRoute />);
    const region = await screen.findByRole('region', { name: 'Hoja de ruta' });
    const items = within(region).getAllByRole('listitem');
    expect(items[0]?.textContent).toMatch(/Cancelada/);
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(within(region).getByText('2 paradas · 0 hechas')).toBeInTheDocument();
  });

  it('con una sola carga en la ruta no hay hoja de ruta: la pantalla queda como siempre', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({
      assignments: [primero],
      rutas: [
        {
          ...HOJA,
          paradas: [parada(0, 'recogida', A, 'BOO-ABC123'), parada(1, 'entrega', A, 'BOO-ABC123')],
        },
      ],
    });
    render(<ConductorDashboardRoute />);
    await screen.findByTestId(`assignment-card-${A}`);
    expect(screen.queryByRole('region', { name: 'Hoja de ruta' })).toBeNull();
  });

  it('una respuesta sin rutas (API anterior) no rompe la pantalla', async () => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    await screen.findByTestId(`assignment-card-${A}`);
    expect(screen.queryByRole('region', { name: 'Hoja de ruta' })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// viaje-por-fases (rediseño, frente 3)
// ---------------------------------------------------------------------------
describe('ConductorDashboardRoute — el viaje por fases', () => {
  const EN_DESTINO = {
    estado: 'en_destino',
    distancia_m: 40,
    detenido: true,
    puede_confirmar: true,
  };
  const enRuta = {
    ...sampleAssignment,
    status: 'recogido',
    picked_up_at: '2026-11-24T18:12:00.000Z',
    trip: {
      ...sampleAssignment.trip,
      status: 'en_proceso',
      consignee: { name: 'Marta Rojas', phone_e164: null },
    },
  };

  beforeEach(() => {
    providedContext = { kind: 'onboarded', me: makeMe() };
    llegadaState.data = EN_DESTINO;
    llegadaState.isError = false;
    llegadaState.isPending = false;
    apiPatchSpy.mockResolvedValue({ ok: true, delivered_at: '2026-11-24T19:48:00.000Z' });
    resultadoSpy.mockResolvedValue({
      assignment: {
        id: enRuta.id,
        status: 'entregado',
        picked_up_at: enRuta.picked_up_at,
        delivered_at: '2026-11-24T19:48:00.000Z',
        evidencia_entrega: {
          estado: 'lejos',
          distancia_m: 12400,
          con_evidencia_posicion: false,
          receptor_nombre: 'Marta Rojas',
        },
      },
      trip: { id: enRuta.trip.id, tracking_code: enRuta.trip.tracking_code },
      metrics: null,
      certificate: null,
    });
  });

  it('el bloque de la fase abre la pantalla, antes del aviso de seguridad', async () => {
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    const bloque = await screen.findByTestId('bloque-fase');
    expect(bloque).toHaveAttribute('data-fase', 'proximo');
    expect(bloque).toHaveTextContent('Tu próximo viaje');
    expect(bloque).toHaveTextContent('Maipú → Valparaíso');
    const aviso = screen.getByTestId('pie-seguridad');
    expect(bloque.compareDocumentPosition(aviso) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('el botón del retiro se llama «Confirmar retiro» y al confirmarlo el bloque pasa a «En camino»', async () => {
    apiGetSpy.mockResolvedValue({ assignments: [sampleAssignment] });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar retiro' }));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));
    await waitFor(() =>
      expect(screen.getByTestId('bloque-fase')).toHaveAttribute('data-fase', 'en_camino'),
    );
    expect(screen.getByTestId('bloque-fase')).toHaveTextContent('Vas a Valparaíso');
  });

  it('en camino muestra la hora del retiro y deja avisar un incidente', async () => {
    apiGetSpy.mockResolvedValue({ assignments: [enRuta] });
    render(<ConductorDashboardRoute />);
    const bloque = await screen.findByTestId('bloque-fase');
    expect(bloque).toHaveAttribute('data-fase', 'en_camino');
    expect(bloque).toHaveTextContent('En camino · retiraste a las 15:12');
    // El panel de incidente tiene sus propios tests; acá basta con que se ofrezca en camino.
    expect(screen.getByRole('button', { name: 'Incidente' })).toBeEnabled();
  });

  it('lejos del destino: «Confirmar entrega» queda inactivo y lo explica', async () => {
    llegadaState.data = {
      estado: 'lejos',
      distancia_m: 12400,
      detenido: true,
      puede_confirmar: false,
    };
    apiGetSpy.mockResolvedValue({ assignments: [enRuta] });
    render(<ConductorDashboardRoute />);
    expect(await screen.findByTestId('confirmar-entrega')).toBeDisabled();
    expect(screen.getByTestId('entrega-espera-llegada')).toHaveTextContent(
      'Se activa cuando llegues y el camión esté detenido.',
    );
  });

  it('mientras llega la primera respuesta, espera; si la consulta falla, el botón queda activo', async () => {
    llegadaState.data = undefined;
    llegadaState.isPending = true;
    apiGetSpy.mockResolvedValue({ assignments: [enRuta] });
    const { unmount } = render(<ConductorDashboardRoute />);
    expect(await screen.findByTestId('confirmar-entrega')).toBeDisabled();
    expect(screen.getByTestId('entrega-espera-llegada')).toHaveTextContent('Comprobando');
    unmount();

    llegadaState.isPending = false;
    llegadaState.isError = true;
    render(<ConductorDashboardRoute />);
    expect(await screen.findByTestId('confirmar-entrega')).toBeEnabled();
    expect(screen.queryByTestId('entregar-sin-destino')).not.toBeInTheDocument();
  });

  it('entregar sin estar en el destino avisa que queda sin evidencia, y el resultado ocupa el bloque', async () => {
    llegadaState.data = {
      estado: 'lejos',
      distancia_m: 12400,
      detenido: true,
      puede_confirmar: false,
    };
    apiGetSpy.mockResolvedValue({ assignments: [enRuta] });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByTestId('entregar-sin-destino'));
    expect(screen.getByTestId('confirmacion-inline')).toHaveTextContent(
      'Quedará sin evidencia de posición',
    );
    // Quién recibe viene propuesto desde el destinatario de la carga.
    expect(screen.getByTestId('receptor-entrega')).toHaveValue('Marta Rojas');
    fireEvent.click(screen.getByRole('button', { name: /Sí, confirmar/i }));

    await waitFor(() =>
      expect(apiPatchSpy).toHaveBeenCalledWith(`/assignments/${enRuta.id}/confirmar-entrega`, {
        receptor_nombre: 'Marta Rojas',
      }),
    );
    const bloque = await screen.findByTestId('bloque-fase');
    await waitFor(() => expect(bloque).toHaveAttribute('data-fase', 'entregado'));
    expect(bloque).toHaveTextContent('Entregado · 24 nov a las 16:48');
    expect(bloque).toHaveTextContent('Entrega confirmada. ¡Gracias!');
    expect(within(bloque).getByTestId('resultado-viaje')).toBeInTheDocument();
    // frente9-conductor salida 8: su manejo y, sin más viajes, el cierre del día.
    expect(within(bloque).getByTestId('manejo-del-viaje')).toHaveAttribute(
      'data-assignment',
      enRuta.id,
    );
    expect(screen.getByTestId('cierre-del-dia')).toHaveTextContent('Por hoy, eso es todo.');
    expect(screen.queryByTestId('avisos-en-ruta')).toBeNull();
    await waitFor(() =>
      expect(within(bloque).getByTestId('bloque-fase-detalle')).toHaveTextContent(
        'Recibió Marta Rojas. Entrega sin evidencia de posición.',
      ),
    );
  });

  it('sin Teltonika manda la última posición del teléfono con la entrega', async () => {
    reporterState.lastPosition = {
      latitude: -33.201,
      longitude: -70.675,
      timestamp: '2026-11-24T19:47:50.000Z',
    };
    apiGetSpy.mockResolvedValue({
      assignments: [{ ...enRuta, trip: { ...enRuta.trip, consignee: null } }],
    });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByTestId('confirmar-entrega'));
    fireEvent.click(await screen.findByRole('button', { name: /Sí, confirmar/i }));
    await waitFor(() =>
      expect(apiPatchSpy).toHaveBeenCalledWith(`/assignments/${enRuta.id}/confirmar-entrega`, {
        posicion: {
          latitude: -33.201,
          longitude: -70.675,
          timestamp_device: '2026-11-24T19:47:50.000Z',
        },
      }),
    );
  });

  // foto-entrega: la foto es opcional y no detiene la entrega.
  it('con foto: la sube antes de confirmar la entrega', async () => {
    apiPostFormSpy.mockResolvedValue({ ok: true });
    apiGetSpy.mockResolvedValue({ assignments: [enRuta] });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByTestId('confirmar-entrega'));
    const archivo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'entrega.jpg', {
      type: 'image/jpeg',
    });
    fireEvent.change(screen.getByTestId('foto-entrega'), { target: { files: [archivo] } });
    fireEvent.click(screen.getByRole('button', { name: /Sí, confirmar/i }));

    await waitFor(() => expect(apiPatchSpy).toHaveBeenCalled());
    expect(apiPostFormSpy).toHaveBeenCalledWith(
      `/assignments/${enRuta.id}/evidencia-entrega/foto`,
      expect.any(FormData),
    );
    const form = apiPostFormSpy.mock.calls[0]?.[1] as FormData;
    expect(form.get('file')).toBe(archivo);
    expect(apiPostFormSpy.mock.invocationCallOrder[0]).toBeLessThan(
      apiPatchSpy.mock.invocationCallOrder[0] ?? 0,
    );
    expect(screen.queryByTestId('foto-no-subida')).not.toBeInTheDocument();
  });

  it('si la foto no sube, la entrega se confirma igual y la pantalla lo dice', async () => {
    apiPostFormSpy.mockRejectedValue(new Error('503'));
    apiGetSpy.mockResolvedValue({ assignments: [enRuta] });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByTestId('confirmar-entrega'));
    fireEvent.change(screen.getByTestId('foto-entrega'), {
      target: { files: [new File(['x'], 'entrega.jpg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: /Sí, confirmar/i }));

    await waitFor(() => expect(apiPatchSpy).toHaveBeenCalled());
    expect(await screen.findByTestId('foto-no-subida')).toHaveTextContent(
      'no pudimos guardar la foto',
    );
  });

  it('sin foto no hay subida', async () => {
    apiPostFormSpy.mockClear();
    apiGetSpy.mockResolvedValue({ assignments: [enRuta] });
    render(<ConductorDashboardRoute />);
    fireEvent.click(await screen.findByTestId('confirmar-entrega'));
    fireEvent.click(screen.getByRole('button', { name: /Sí, confirmar/i }));
    await waitFor(() => expect(apiPatchSpy).toHaveBeenCalled());
    expect(apiPostFormSpy).not.toHaveBeenCalled();
  });
});
