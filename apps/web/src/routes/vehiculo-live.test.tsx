import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api-client.js';

type ProtectedContext = { kind: 'onboarded' | 'unmanaged' | 'pre-onboarding' };
let providedContext: ProtectedContext = { kind: 'onboarded' };

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: ProtectedContext) => ReactNode }) => (
    <>{children(providedContext)}</>
  ),
}));

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ id: 'veh-123' }),
}));

interface LiveProps {
  title: string;
  subtitle?: string;
  backTo: string;
  latitude: number | null;
  longitude: number | null;
  bottomExtra?: ReactNode;
}
let captured: LiveProps | null = null;
vi.mock('../components/map/LiveTrackingScreen.js', () => ({
  LiveTrackingScreen: (props: LiveProps) => {
    captured = props;
    return (
      <div data-testid="live-tracking" data-title={props.title} data-back={props.backTo}>
        <div data-testid="bottom-extra">{props.bottomExtra}</div>
      </div>
    );
  },
}));

const { VehiculoLiveRoute } = await import('./vehiculo-live.js');

function makeWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  captured = null;
  providedContext = { kind: 'onboarded' };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('VehiculoLiveRoute', () => {
  it('contexto no onboarded → no renderiza tracking', () => {
    providedContext = { kind: 'unmanaged' };
    const Wrapper = makeWrapper();
    const { container } = render(
      <Wrapper>
        <VehiculoLiveRoute />
      </Wrapper>,
    );
    expect(container.querySelector('[data-testid="live-tracking"]')).toBeNull();
  });

  it('happy: GET /vehiculos/:id/ubicacion + pasa props a LiveTrackingScreen', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      vehicle_id: 'veh-123',
      plate: 'ABCD12',
      teltonika_imei: '111222333',
      ubicacion: {
        timestamp_device: '2026-05-10T10:00:00Z',
        latitude: -33.45,
        longitude: -70.65,
        altitude_m: null,
        angle_deg: 90,
        satellites: 12,
        speed_kmh: 50,
        priority: 1,
        temperatura_c: null,
        temperatura_registrada_en: null,
        can_speed_kmh: null,
        rpm: null,
        fuel_pct: null,
      },
    });
    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <VehiculoLiveRoute />
      </Wrapper>,
    );
    await waitFor(() => expect(captured?.latitude).toBe(-33.45));
    expect(captured?.title).toBe('ABCD12 · En vivo');
    expect(captured?.subtitle).toBe('IMEI 111222333');
    expect(captured?.backTo).toBe('/app/vehiculos/veh-123');
  });

  it('sin Teltonika → subtitle "Sin Teltonika asociado"', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      vehicle_id: 'v',
      plate: 'PQR456',
      teltonika_imei: null,
      ubicacion: {
        timestamp_device: '2026-05-10T10:00:00Z',
        latitude: null,
        longitude: null,
        altitude_m: null,
        angle_deg: null,
        satellites: null,
        speed_kmh: null,
        priority: 1,
        temperatura_c: null,
        temperatura_registrada_en: null,
        can_speed_kmh: null,
        rpm: null,
        fuel_pct: null,
      },
    });
    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <VehiculoLiveRoute />
      </Wrapper>,
    );
    await waitFor(() => expect(captured?.subtitle).toBe('Sin Teltonika asociado'));
    expect(captured?.title).toBe('Vehículo en vivo');
  });

  describe('stat Temperatura (W3 — IO 72 Dallas)', () => {
    it('temperatura_c positivo → "X,X °C" + "hace Ns"', async () => {
      const registradaEn = new Date(Date.now() - 10_000).toISOString();
      vi.spyOn(api, 'get').mockResolvedValueOnce({
        vehicle_id: 'veh-123',
        plate: 'ABCD12',
        teltonika_imei: '111222333',
        ubicacion: {
          timestamp_device: '2026-05-10T10:00:00Z',
          latitude: -29.9027,
          longitude: -71.2519,
          altitude_m: 30,
          angle_deg: 90,
          satellites: 12,
          speed_kmh: 50,
          priority: 1,
          temperatura_c: 5.5,
          temperatura_registrada_en: registradaEn,
          can_speed_kmh: null,
          rpm: null,
          fuel_pct: null,
        },
      });
      const Wrapper = makeWrapper();
      render(
        <Wrapper>
          <VehiculoLiveRoute />
        </Wrapper>,
      );
      await waitFor(() => expect(screen.getByTestId('bottom-extra').textContent).toContain('°C'));
      const text = screen.getByTestId('bottom-extra').textContent ?? '';
      expect(text).toContain('5,5 °C');
      expect(text).toContain('hace 10s');
      // los 3 stats CAN (motor apagado en este mock) muestran "Sin dato", así
      // que ya no vale un `not.toContain('Sin dato')` global; el `5,5 °C`
      // prueba que la temperatura no cayó a "Sin dato".
    });

    it('temperatura_c negativo (cadena de frío) → "-X,X °C"', async () => {
      vi.spyOn(api, 'get').mockResolvedValueOnce({
        vehicle_id: 'veh-123',
        plate: 'ABCD12',
        teltonika_imei: '111222333',
        ubicacion: {
          timestamp_device: '2026-05-10T10:00:00Z',
          latitude: -29.9027,
          longitude: -71.2519,
          altitude_m: 30,
          angle_deg: 90,
          satellites: 12,
          speed_kmh: 50,
          priority: 1,
          temperatura_c: -20,
          temperatura_registrada_en: new Date(Date.now() - 5_000).toISOString(),
          can_speed_kmh: null,
          rpm: null,
          fuel_pct: null,
        },
      });
      const Wrapper = makeWrapper();
      render(
        <Wrapper>
          <VehiculoLiveRoute />
        </Wrapper>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('bottom-extra').textContent).toContain('-20,0 °C'),
      );
    });

    it('temperatura_c null → "Sin dato" explícito (no oculta el stat)', async () => {
      vi.spyOn(api, 'get').mockResolvedValueOnce({
        vehicle_id: 'veh-123',
        plate: 'ABCD12',
        teltonika_imei: '111222333',
        ubicacion: {
          timestamp_device: '2026-05-10T10:00:00Z',
          latitude: -29.9027,
          longitude: -71.2519,
          altitude_m: 30,
          angle_deg: 90,
          satellites: 12,
          speed_kmh: 50,
          priority: 1,
          temperatura_c: null,
          temperatura_registrada_en: null,
          can_speed_kmh: null,
          rpm: null,
          fuel_pct: null,
        },
      });
      const Wrapper = makeWrapper();
      render(
        <Wrapper>
          <VehiculoLiveRoute />
        </Wrapper>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('bottom-extra').textContent).toContain('Sin dato'),
      );
      expect(screen.getByTestId('bottom-extra')).toBeInTheDocument();
    });
  });

  describe('stats CAN (W4 — LVCAN 81 speed / 85 RPM / 89 fuel %)', () => {
    it('CAN presente (motor encendido) → fuel %, RPM y velocidad CAN renderizados', async () => {
      vi.spyOn(api, 'get').mockResolvedValueOnce({
        vehicle_id: 'veh-123',
        plate: 'PLFL57',
        teltonika_imei: '860693084796730',
        ubicacion: {
          timestamp_device: '2026-07-20T20:31:58Z',
          latitude: -33.4489,
          longitude: -70.6693,
          altitude_m: 500,
          angle_deg: 90,
          satellites: 10,
          speed_kmh: 0,
          priority: 0,
          temperatura_c: null,
          temperatura_registrada_en: null,
          can_speed_kmh: 40,
          rpm: 1800,
          fuel_pct: 75,
        },
      });
      const Wrapper = makeWrapper();
      render(
        <Wrapper>
          <VehiculoLiveRoute />
        </Wrapper>,
      );
      await waitFor(() => expect(screen.getByTestId('bottom-extra').textContent).toContain('75 %'));
      const text = screen.getByTestId('bottom-extra').textContent ?? '';
      expect(text).toContain('1800'); // RPM
      expect(text).toContain('40 km/h'); // velocidad CAN
    });

    it('CAN null (motor apagado) → "Sin dato" en los stats CAN (temperatura coexiste)', async () => {
      vi.spyOn(api, 'get').mockResolvedValueOnce({
        vehicle_id: 'veh-123',
        plate: 'PLFL57',
        teltonika_imei: '860693084796730',
        ubicacion: {
          timestamp_device: '2026-07-21T15:38:13Z',
          latitude: -33.4489,
          longitude: -70.6693,
          altitude_m: 500,
          angle_deg: 90,
          satellites: 10,
          speed_kmh: 0,
          priority: 0,
          temperatura_c: 10,
          temperatura_registrada_en: new Date(Date.now() - 3_000).toISOString(),
          can_speed_kmh: null,
          rpm: null,
          fuel_pct: null,
        },
      });
      const Wrapper = makeWrapper();
      render(
        <Wrapper>
          <VehiculoLiveRoute />
        </Wrapper>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('bottom-extra').textContent).toContain('10,0 °C'),
      );
      expect(screen.getByTestId('bottom-extra').textContent).toContain('Sin dato');
    });
  });

  describe('stat Motor (.specs/indicador-motor-en-vivo)', () => {
    function respuestaCon(motor: unknown) {
      return {
        vehicle_id: 'veh-123',
        plate: 'VFZH68',
        teltonika_imei: '863238075489155',
        ubicacion: {
          timestamp_device: '2026-12-01T14:19:15Z',
          latitude: -29.9027,
          longitude: -71.2519,
          altitude_m: 30,
          angle_deg: 115,
          satellites: 11,
          speed_kmh: 0,
          priority: 0,
          temperatura_c: null,
          temperatura_registrada_en: null,
          temperatura_sensor_sospechoso: false,
          can_speed_kmh: null,
          rpm: 0,
          fuel_pct: null,
          temperatura_ambiente_c: 20.7,
          ...(motor === undefined ? {} : { motor }),
        },
      };
    }

    async function renderMotor(motor: unknown) {
      vi.spyOn(api, 'get').mockResolvedValueOnce(respuestaCon(motor));
      const Wrapper = makeWrapper();
      render(
        <Wrapper>
          <VehiculoLiveRoute />
        </Wrapper>,
      );
      return await waitFor(() => screen.getByTestId('motor-stat'));
    }

    it.each([
      [{ estado: 'en_marcha', fuente: 'rpm', razon: null }, 'En marcha', 'según las RPM'],
      [{ estado: 'en_marcha', fuente: 'voltaje', razon: null }, 'En marcha', 'según el voltaje'],
      [
        { estado: 'en_marcha', fuente: 'movimiento', razon: null },
        'En marcha',
        'según la velocidad',
      ],
      [
        { estado: 'contacto_puesto', fuente: 'ignicion', razon: null },
        'Contacto puesto',
        'según la llave',
      ],
      [{ estado: 'apagado', fuente: 'ignicion', razon: null }, 'Apagado', 'según la llave'],
    ])('%o → «%s» y «%s»', async (motor, texto, fuente) => {
      const stat = await renderMotor(motor);
      expect(stat.textContent).toContain(texto);
      expect(stat.textContent).toContain(fuente);
    });

    it('en marcha → texto verde', async () => {
      const stat = await renderMotor({ estado: 'en_marcha', fuente: 'rpm', razon: null });
      expect(stat.innerHTML).toContain('text-success-700');
      expect(stat.innerHTML).toContain('bg-success-500');
    });

    it('contacto puesto → ámbar, sin punto verde', async () => {
      const stat = await renderMotor({
        estado: 'contacto_puesto',
        fuente: 'ignicion',
        razon: null,
      });
      expect(stat.innerHTML).toContain('text-amber-700');
      expect(stat.innerHTML).not.toContain('bg-success-500');
    });

    it('sin reporte reciente → «Sin dato reciente», sin fuente', async () => {
      const stat = await renderMotor({
        estado: 'sin_dato',
        fuente: null,
        razon: 'sin_reporte_reciente',
      });
      expect(stat.textContent).toBe('MotorSin dato reciente');
    });

    it('sin dato → «Sin dato»', async () => {
      const stat = await renderMotor({ estado: 'sin_dato', fuente: null, razon: null });
      expect(stat.textContent).toBe('MotorSin dato');
    });

    it('api anterior sin el campo motor → «Sin dato»', async () => {
      const stat = await renderMotor(undefined);
      expect(stat.dataset.estado).toBe('sin_dato');
      expect(stat.textContent).toBe('MotorSin dato');
    });
  });

  it('API error → captured props con title genérico', async () => {
    vi.spyOn(api, 'get').mockRejectedValueOnce(new Error('boom'));
    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <VehiculoLiveRoute />
      </Wrapper>,
    );
    // El queryFn captura el error y devuelve null → captured.title="Vehículo en vivo"
    await waitFor(() => expect(captured?.title).toBeDefined());
    expect(captured?.title).toBe('Vehículo en vivo');
    expect(captured?.latitude).toBeNull();
  });

  describe('sensor de temperatura — gating + sanity (migración 0051)', () => {
    const baseUbi = {
      timestamp_device: '2026-05-10T10:00:00Z',
      latitude: -33.44,
      longitude: -70.66,
      altitude_m: 30,
      angle_deg: 90,
      satellites: 10,
      speed_kmh: 0,
      priority: 1,
      can_speed_kmh: null,
      rpm: null,
      fuel_pct: null,
      temperatura_ambiente_c: null,
    };

    it('sin sensor (flag=false) → "Sin dato", sin hint de sospechoso', async () => {
      vi.spyOn(api, 'get').mockResolvedValueOnce({
        vehicle_id: 'veh-123',
        plate: 'ABCD12',
        teltonika_imei: '111',
        ubicacion: {
          ...baseUbi,
          temperatura_c: null, // gated
          temperatura_registrada_en: null,
          temperatura_sensor_sospechoso: false,
        },
      });
      const Wrapper = makeWrapper();
      render(
        <Wrapper>
          <VehiculoLiveRoute />
        </Wrapper>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('bottom-extra').textContent).toContain('Sin dato'),
      );
      expect(screen.queryByTestId('temp-sensor-sospechoso')).toBeNull();
    });

    it('sensor con 0 constante → "0,0 °C" válido + hint "⚠ revisar sensor"', async () => {
      vi.spyOn(api, 'get').mockResolvedValueOnce({
        vehicle_id: 'veh-123',
        plate: 'ABCD12',
        teltonika_imei: '111',
        ubicacion: {
          ...baseUbi,
          temperatura_c: 0, // 0°C válido, NO se nulea
          temperatura_registrada_en: new Date(Date.now() - 5_000).toISOString(),
          temperatura_sensor_sospechoso: true,
        },
      });
      const Wrapper = makeWrapper();
      render(
        <Wrapper>
          <VehiculoLiveRoute />
        </Wrapper>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('bottom-extra').textContent).toContain('0,0 °C'),
      );
      expect(screen.getByTestId('temp-sensor-sospechoso')).toBeInTheDocument();
      expect(screen.getByTestId('bottom-extra').textContent).toContain('revisar sensor');
    });
  });

  describe('temperatura ambiente (Google Weather)', () => {
    const baseUbi = {
      timestamp_device: '2026-05-10T10:00:00Z',
      latitude: -33.44,
      longitude: -70.66,
      altitude_m: 500,
      angle_deg: 90,
      satellites: 10,
      speed_kmh: 0,
      priority: 1,
      temperatura_c: null,
      temperatura_registrada_en: null,
      temperatura_sensor_sospechoso: false,
      can_speed_kmh: null,
      rpm: null,
      fuel_pct: null,
    };

    it('temperatura_ambiente_c presente → "X,X °C" + atribución Google obligatoria', async () => {
      vi.spyOn(api, 'get').mockResolvedValueOnce({
        vehicle_id: 'veh-123',
        plate: 'ABCD12',
        teltonika_imei: '111222333',
        ubicacion: { ...baseUbi, temperatura_ambiente_c: 17.5 },
      });
      const Wrapper = makeWrapper();
      render(
        <Wrapper>
          <VehiculoLiveRoute />
        </Wrapper>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('bottom-extra').textContent).toContain('17,5 °C'),
      );
      const text = screen.getByTestId('bottom-extra').textContent ?? '';
      expect(text).toContain('Temp. ambiente'); // distinta de "Temp. carga"
      expect(text).toContain('Temp. carga');
      expect(text).toContain('Powered by Google');
      expect(text).toContain('Includes weather data from Google');
    });

    it('temperatura_ambiente_c null → "Sin dato" pero la atribución sigue visible', async () => {
      vi.spyOn(api, 'get').mockResolvedValueOnce({
        vehicle_id: 'veh-123',
        plate: 'ABCD12',
        teltonika_imei: '111222333',
        ubicacion: { ...baseUbi, temperatura_ambiente_c: null },
      });
      const Wrapper = makeWrapper();
      render(
        <Wrapper>
          <VehiculoLiveRoute />
        </Wrapper>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('bottom-extra').textContent).toContain('Powered by Google'),
      );
      expect(screen.getByTestId('bottom-extra').textContent).toContain('Sin dato');
    });
  });
});
