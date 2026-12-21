import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../lib/api-client.js';

type ProtectedContext = { kind: 'onboarded' | 'unmanaged' | 'pre-onboarding' };
let providedContext: ProtectedContext = { kind: 'onboarded' };

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: ProtectedContext) => ReactNode }) => (
    <>{children(providedContext)}</>
  ),
}));

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ id: 'veh-123' }),
  Link: ({ children }: { children: ReactNode }) => <a href="#stub">{children}</a>,
}));

// Capturar los points pasados al mapa (evita cargar Google Maps en jsdom).
let capturedPoints: Array<{ lat: number; lng: number }> | null = null;
vi.mock('../components/map/TrazaMapPreview.js', () => ({
  TrazaMapPreview: (props: { points: Array<{ lat: number; lng: number }> }) => {
    capturedPoints = props.points;
    return <div data-testid="traza-map" data-count={props.points.length} />;
  },
}));

// El archivo no se entrega de verdad: se anota con qué nombre se habría guardado.
const entregarAlNavegador = vi.fn();
vi.mock('../lib/subir-documento.js', () => ({
  entregarAlNavegador: (blob: Blob, nombre: string) => entregarAlNavegador(blob, nombre),
}));

const { VehiculoHistorialRoute } = await import('./vehiculo-historial.js');

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const trazaConCan = {
  vehicle_id: 'veh-123',
  plate: 'PLFL57',
  desde: '2026-07-14T00:00:00Z',
  hasta: '2026-07-22T23:59:59Z',
  puntos: [
    { t: '2026-07-14T10:00:00Z', lat: -33.4, lng: -70.6 },
    { t: '2026-07-20T18:00:00Z', lat: -33.5, lng: -70.62 },
  ],
  puntos_total: 9497,
  puntos_devueltos: 2,
  resumen: { distancia_km: 12.3, duracion_min: 125, litros_consumidos: 391.5, km_can: 993.8 },
};

beforeEach(() => {
  vi.clearAllMocks();
  capturedPoints = null;
  providedContext = { kind: 'onboarded' };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('VehiculoHistorialRoute', () => {
  it('contexto no onboarded → no renderiza la traza', () => {
    providedContext = { kind: 'unmanaged' };
    const Wrapper = makeWrapper();
    const { container } = render(
      <Wrapper>
        <VehiculoHistorialRoute />
      </Wrapper>,
    );
    expect(container.querySelector('[data-testid="traza-map"]')).toBeNull();
  });

  it('con traza + CAN → resumen (distancia, litros, km, duración) + points al mapa', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce(trazaConCan);
    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <VehiculoHistorialRoute />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('traza-resumen').textContent).toContain('12.3 km'),
    );
    const text = screen.getByTestId('traza-resumen').textContent ?? '';
    expect(text).toContain('391.5 L'); // litros (Δ83)
    expect(text).toContain('993.8 km'); // km CAN (Δ87)
    expect(text).toContain('2 h 5 min'); // 125 min
    await waitFor(() => expect(capturedPoints).toHaveLength(2));
    expect(capturedPoints?.[0]).toEqual({ lat: -33.4, lng: -70.6 });
  });

  it('filtros son datetime-local y la query respeta la hora (no solo el día)', async () => {
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue(trazaConCan);
    const Wrapper = makeWrapper();
    const { container } = render(
      <Wrapper>
        <VehiculoHistorialRoute />
      </Wrapper>,
    );
    await waitFor(() => expect(getSpy).toHaveBeenCalled());

    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]');
    expect(inputs).toHaveLength(2); // Desde + Hasta, con hora

    // Cambiar "Desde" a una hora concreta → la query lleva esa hora exacta.
    const desde = inputs[0];
    if (!desde) {
      throw new Error('input Desde no encontrado');
    }
    fireEvent.change(desde, { target: { value: '2026-07-15T08:30' } });
    // Round-trip con el mismo `new Date` que usa el componente → TZ-agnóstico.
    const esperadoIso = new Date('2026-07-15T08:30').toISOString();
    await waitFor(() =>
      expect(
        getSpy.mock.calls.some(
          ([u]) => typeof u === 'string' && u.includes(encodeURIComponent(esperadoIso)),
        ),
      ).toBe(true),
    );
    // La hora 08:30 no es medianoche → prueba que no se cayó a granularidad de día.
    expect(esperadoIso).not.toContain('T00:00:00');
  });

  it('resumen etiqueta la duración como "En movimiento" (no span)', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce(trazaConCan);
    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <VehiculoHistorialRoute />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('traza-resumen').textContent).toContain('12.3 km'),
    );
    expect(screen.getByTestId('traza-resumen').textContent).toContain('En movimiento');
  });

  it('sin CAN → combustible y km "Sin dato"', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      ...trazaConCan,
      resumen: { distancia_km: 5.0, duracion_min: 30, litros_consumidos: null, km_can: null },
    });
    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <VehiculoHistorialRoute />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('traza-resumen').textContent).toContain('5.0 km'),
    );
    expect(screen.getByTestId('traza-resumen').textContent).toContain('Sin dato');
  });

  it('error del endpoint → mensaje de error, no rompe', async () => {
    vi.spyOn(api, 'get').mockRejectedValueOnce(new Error('boom'));
    const Wrapper = makeWrapper();
    render(
      <Wrapper>
        <VehiculoHistorialRoute />
      </Wrapper>,
    );
    await waitFor(() => expect(screen.getByTestId('traza-error')).toBeInTheDocument());
  });

  describe('descargar informe', () => {
    function inputs(container: HTMLElement): [HTMLInputElement, HTMLInputElement] {
      const [desde, hasta] = container.querySelectorAll<HTMLInputElement>(
        'input[type="datetime-local"]',
      );
      if (!desde || !hasta) {
        throw new Error('faltan los campos de fecha');
      }
      return [desde, hasta];
    }

    /** El botón se activa cuando la pantalla ya conoce la patente. */
    async function botonListo(): Promise<HTMLElement> {
      const boton = screen.getByTestId('descargar-informe-recorrido');
      await waitFor(() => expect(boton).not.toBeDisabled());
      return boton;
    }

    function montar() {
      vi.spyOn(api, 'get').mockResolvedValue(trazaConCan);
      const Wrapper = makeWrapper();
      return render(
        <Wrapper>
          <VehiculoHistorialRoute />
        </Wrapper>,
      );
    }

    it('pide el informe con el rango elegido y entrega el archivo con patente y día', async () => {
      const pdf = new Blob(['%PDF-'], { type: 'application/pdf' });
      const getBlob = vi.spyOn(api, 'getBlob').mockResolvedValue(pdf);
      const { container } = montar();
      const [desde, hasta] = inputs(container);
      fireEvent.change(desde, { target: { value: '2026-09-09T00:00' } });
      fireEvent.change(hasta, { target: { value: '2026-09-10T00:00' } });
      await waitFor(() =>
        expect(screen.getByTestId('traza-resumen').textContent).toContain('12.3 km'),
      );

      fireEvent.click(screen.getByTestId('descargar-informe-recorrido'));
      await waitFor(() => expect(entregarAlNavegador).toHaveBeenCalledTimes(1));

      const desdeIso = encodeURIComponent(new Date('2026-09-09T00:00').toISOString());
      const hastaIso = encodeURIComponent(new Date('2026-09-10T00:00').toISOString());
      expect(getBlob).toHaveBeenCalledWith(
        `/vehiculos/veh-123/informe-recorrido?desde=${desdeIso}&hasta=${hastaIso}`,
      );
      // El día del nombre es el de «Desde» en hora de Chile, como en el api.
      const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(
        new Date('2026-09-09T00:00'),
      );
      expect(entregarAlNavegador).toHaveBeenCalledWith(pdf, `informe-recorrido-PLFL57-${dia}.pdf`);
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('el rango por defecto, de 7 días, se puede descargar', async () => {
      montar();
      await waitFor(() =>
        expect(screen.getByTestId('descargar-informe-recorrido')).not.toBeDisabled(),
      );
      expect(screen.queryByTestId('aviso-rango-informe')).toBeNull();
    });

    it('con más de 7 días el botón queda desactivado y una frase dice por qué', async () => {
      const getBlob = vi.spyOn(api, 'getBlob');
      const { container } = montar();
      const [desde, hasta] = inputs(container);
      fireEvent.change(hasta, { target: { value: '2026-09-10T00:00' } });
      fireEvent.change(desde, { target: { value: '2026-09-01T00:00' } });

      const boton = screen.getByTestId('descargar-informe-recorrido');
      await waitFor(() => expect(boton).toBeDisabled());
      expect(screen.getByTestId('aviso-rango-informe').textContent).toBe(
        'El informe cubre hasta 7 días. Acorta el rango para descargarlo.',
      );
      fireEvent.click(boton);
      expect(getBlob).not.toHaveBeenCalled();
    });

    it('el máximo admite el día de 25 horas y ni un minuto más', async () => {
      const { container } = montar();
      const [desde, hasta] = inputs(container);
      const boton = screen.getByTestId('descargar-informe-recorrido');
      // Hora local → instante con el mismo `new Date` del componente.
      const local = (ms: number) => {
        const d = new Date(ms);
        const p2 = (n: number) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
      };
      const inicio = new Date('2026-07-01T00:00').getTime();
      fireEvent.change(hasta, { target: { value: local(inicio + 169 * 3_600_000) } });
      fireEvent.change(desde, { target: { value: local(inicio) } });
      await waitFor(() => expect(boton).not.toBeDisabled());
      fireEvent.change(hasta, { target: { value: local(inicio + 169 * 3_600_000 + 60_000) } });
      await waitFor(() => expect(boton).toBeDisabled());
      expect(screen.getByTestId('aviso-rango-informe')).toBeInTheDocument();
    });

    it('con «Desde» igual a «Hasta» el botón queda desactivado, sin la frase del máximo', async () => {
      const { container } = montar();
      const [desde, hasta] = inputs(container);
      fireEvent.change(hasta, { target: { value: '2026-09-09T00:00' } });
      fireEvent.change(desde, { target: { value: '2026-09-09T00:00' } });
      await waitFor(() => expect(screen.getByTestId('descargar-informe-recorrido')).toBeDisabled());
      expect(screen.queryByTestId('aviso-rango-informe')).toBeNull();
    });

    it('la patente del archivo no se pierde mientras carga un rango nuevo', async () => {
      const pdf = new Blob(['%PDF-']);
      vi.spyOn(api, 'getBlob').mockResolvedValue(pdf);
      // La primera consulta responde; la del rango nuevo queda cargando.
      vi.spyOn(api, 'get')
        .mockResolvedValueOnce(trazaConCan)
        .mockReturnValue(new Promise(() => undefined));
      const Wrapper = makeWrapper();
      const { container } = render(
        <Wrapper>
          <VehiculoHistorialRoute />
        </Wrapper>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('traza-resumen').textContent).toContain('12.3 km'),
      );
      const [desde, hasta] = inputs(container);
      fireEvent.change(hasta, { target: { value: '2026-09-10T12:00' } });
      fireEvent.change(desde, { target: { value: '2026-09-09T12:00' } });
      fireEvent.click(screen.getByTestId('descargar-informe-recorrido'));
      await waitFor(() => expect(entregarAlNavegador).toHaveBeenCalledTimes(1));
      expect(entregarAlNavegador.mock.calls[0]?.[1]).toMatch(/^informe-recorrido-PLFL57-/);
    });

    it('dentro de «Entrar como un usuario», sin el permiso de quien entró, lo dice', async () => {
      vi.spyOn(api, 'getBlob').mockRejectedValueOnce(new ApiError(403, 'permiso_requerido', null));
      montar();
      fireEvent.click(await botonListo());
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Tu rol no permite descargar el informe de recorrido.',
      );
      expect(entregarAlNavegador).not.toHaveBeenCalled();
    });

    it('el error de una descarga se va al cambiar el rango', async () => {
      vi.spyOn(api, 'getBlob').mockRejectedValueOnce(new ApiError(500, undefined, null));
      const { container } = montar();
      fireEvent.click(await botonListo());
      await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
      const [desde] = inputs(container);
      fireEvent.change(desde, { target: { value: '2026-12-14T00:00' } });
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });

    it('mientras se prepara, el botón lo dice y no se puede volver a pulsar', async () => {
      let resolver: (blob: Blob) => void = () => undefined;
      const getBlob = vi.spyOn(api, 'getBlob').mockReturnValue(
        new Promise<Blob>((resolve) => {
          resolver = resolve;
        }),
      );
      montar();
      const boton = await botonListo();
      fireEvent.click(boton);
      await waitFor(() => expect(boton.textContent).toContain('Preparando el informe…'));
      expect(boton).toBeDisabled();
      fireEvent.click(boton);
      expect(getBlob).toHaveBeenCalledTimes(1);

      resolver(new Blob(['%PDF-']));
      await waitFor(() => expect(boton.textContent).toContain('Descargar informe'));
      expect(boton).not.toBeDisabled();
    });

    it('si la descarga falla, lo dice y deja reintentar', async () => {
      vi.spyOn(api, 'getBlob').mockRejectedValueOnce(new ApiError(500, undefined, null));
      montar();
      const boton = await botonListo();
      fireEvent.click(boton);
      await waitFor(() =>
        expect(screen.getByRole('alert').textContent).toBe(
          'No se pudo descargar el informe. Inténtalo de nuevo.',
        ),
      );
      expect(boton).not.toBeDisabled();
      expect(entregarAlNavegador).not.toHaveBeenCalled();
    });

    it('si el api rechaza el rango por amplio, muestra la frase del máximo', async () => {
      vi.spyOn(api, 'getBlob').mockRejectedValueOnce(
        new ApiError(400, 'rango_muy_amplio', { max_dias: 7 }),
      );
      montar();
      fireEvent.click(await botonListo());
      await waitFor(() =>
        expect(screen.getByRole('alert').textContent).toBe(
          'El informe cubre hasta 7 días. Acorta el rango para descargarlo.',
        ),
      );
    });
  });
});
