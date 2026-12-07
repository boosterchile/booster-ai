import { type PendientePanel, TIPOS_PENDIENTE_PANEL } from '@booster-ai/shared-schemas';
import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `.specs/frente10-panel-pendientes` criterios 3 y 5: el Inicio del panel
 * muestra un contador por cada tipo de pendiente con su antigüedad, y una
 * solicitud nueva aparece en menos de cinco minutos sin recargar.
 */
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...rest }: { children: ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

const get = vi.fn();
vi.mock('../../lib/api-client.js', () => ({ api: { get: (ruta: string) => get(ruta) } }));

const { INTERVALO_PENDIENTES_MS, PendientesPanel, antiguedadDePendiente } = await import(
  './PendientesPanel.js'
);

const AHORA = '2026-12-07T15:00:00.000Z';
const hace = (dias: number, horas = 0) =>
  new Date(new Date(AHORA).getTime() - dias * 86_400_000 - horas * 3_600_000).toISOString();
const en = (dias: number) => new Date(new Date(AHORA).getTime() + dias * 86_400_000).toISOString();

function respuesta(parciales: Partial<Record<PendientePanel['tipo'], Partial<PendientePanel>>>) {
  return {
    calculado_en: AHORA,
    pendientes: TIPOS_PENDIENTE_PANEL.map((tipo) => ({
      tipo,
      cantidad: 0,
      desde: null,
      vence_en: null,
      origen_proximo: null,
      ...parciales[tipo],
    })),
  };
}

const CON_PENDIENTES = respuesta({
  solicitudes_acceso: { cantidad: 2, desde: hace(89) },
  invitaciones_por_vencer: { cantidad: 1, vence_en: en(6), origen_proximo: 'codigo_empresa' },
  camiones_sin_lectura: { cantidad: 6, desde: hace(12) },
  equipos_sin_vehiculo: { cantidad: 1, desde: hace(0, 5) },
  solicitudes_booster: { cantidad: 3, desde: hace(2) },
  desistimientos_por_resolver: { cantidad: 1, desde: hace(1) },
  desviaciones_por_revisar: { cantidad: 4, desde: hace(0, 0) },
});

describe('PendientesPanel', () => {
  beforeEach(() => {
    get.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('un contador por cada tipo de pendiente, con su antigüedad y dónde se atiende', async () => {
    get.mockResolvedValue(CON_PENDIENTES);
    render(<PendientesPanel />);

    expect(await screen.findByTestId('pendientes-resumen')).toHaveTextContent(
      '18 pendientes esperan a alguien de Booster.',
    );
    expect(get).toHaveBeenCalledWith('/admin/plataforma/pendientes');

    const esperado: Array<[PendientePanel['tipo'], string, string, string, string]> = [
      [
        'solicitudes_acceso',
        '2 solicitudes de acceso',
        'La más antigua espera hace 89 días.',
        'Atender',
        '/app/platform-admin/signup-requests',
      ],
      [
        'invitaciones_por_vencer',
        '1 invitación por vencer',
        'Vence en 6 días sin haberse usado.',
        'Reenviar',
        '/app/platform-admin/empresas',
      ],
      [
        'camiones_sin_lectura',
        '6 camiones sin lectura de combustible',
        'Tienen equipo; el más antiguo no envía combustible hace 12 días.',
        'Abrir Flota',
        '/app/platform-admin/flota',
      ],
      [
        'equipos_sin_vehiculo',
        '1 equipo conectado sin vehículo',
        'Se conectó por primera vez hace 5 horas.',
        'Asociar',
        '/app/platform-admin/teltonika',
      ],
      [
        'solicitudes_booster',
        '3 solicitudes a Booster',
        'La más antigua espera hace 2 días.',
        'Atender',
        '/app/platform-admin/solicitudes',
      ],
      [
        'desistimientos_por_resolver',
        '1 desistimiento por resolver',
        'Espera resolución hace 1 día.',
        'Resolver',
        '/app/platform-admin/desistimientos',
      ],
      [
        'desviaciones_por_revisar',
        '4 desviaciones de combustible por revisar',
        'La más antigua ocurrió hace menos de una hora.',
        'Revisar',
        '/app/platform-admin/combustible',
      ],
    ];
    for (const [tipo, titulo, antiguedad, accion, destino] of esperado) {
      const tarjeta = screen.getByTestId(`pendiente-${tipo}`);
      expect(tarjeta).toHaveTextContent(titulo);
      expect(tarjeta).toHaveTextContent('Por atender');
      expect(screen.getByTestId(`pendiente-${tipo}-antiguedad`)).toHaveTextContent(antiguedad);
      const enlace = screen.getByTestId(`pendiente-${tipo}-enlace`);
      expect(enlace).toHaveTextContent(accion);
      expect(enlace).toHaveAttribute('href', destino);
    }
  });

  it('sin pendientes: cada tipo dice «Al día» y no ofrece enlace', async () => {
    get.mockResolvedValue(respuesta({}));
    render(<PendientesPanel />);

    expect(await screen.findByTestId('pendientes-resumen')).toHaveTextContent(
      'Nada espera a alguien de Booster.',
    );
    for (const tipo of TIPOS_PENDIENTE_PANEL) {
      const tarjeta = screen.getByTestId(`pendiente-${tipo}`);
      expect(tarjeta).toHaveTextContent('Al día');
      expect(tarjeta).toHaveTextContent(/Ningun[ao]\./);
      expect(screen.queryByTestId(`pendiente-${tipo}-enlace`)).toBeNull();
    }
  });

  it('un solo pendiente se resume en singular', async () => {
    get.mockResolvedValue(respuesta({ solicitudes_acceso: { cantidad: 1, desde: hace(3) } }));
    render(<PendientesPanel />);
    expect(await screen.findByTestId('pendientes-resumen')).toHaveTextContent(
      '1 pendiente espera a alguien de Booster.',
    );
    expect(screen.getByTestId('pendiente-solicitudes_acceso')).toHaveTextContent(
      '1 solicitud de acceso',
    );
    expect(screen.getByTestId('pendiente-solicitudes_acceso-antiguedad')).toHaveTextContent(
      'Espera respuesta hace 3 días.',
    );
  });

  it('la invitación se reenvía donde se emitió', async () => {
    const destinos = {
      enlace_alta: '/app/platform-admin/signup-requests',
      codigo_personal: '/app/platform-admin/personal',
      correo_personal: '/app/platform-admin/personal',
      correo_stakeholder: '/app/platform-admin/stakeholders',
    } as const;
    for (const [origen, destino] of Object.entries(destinos)) {
      get.mockResolvedValue(
        respuesta({
          invitaciones_por_vencer: {
            cantidad: 2,
            vence_en: en(2),
            origen_proximo: origen as keyof typeof destinos,
          },
        }),
      );
      const { unmount } = render(<PendientesPanel />);
      expect(await screen.findByTestId('pendiente-invitaciones_por_vencer-enlace')).toHaveAttribute(
        'href',
        destino,
      );
      expect(screen.getByTestId('pendiente-invitaciones_por_vencer-antiguedad')).toHaveTextContent(
        'La próxima vence en 2 días.',
      );
      unmount();
    }
  });

  it('un pendiente sin fecha lo dice en vez de inventar una antigüedad', async () => {
    get.mockResolvedValue(
      respuesta({
        solicitudes_booster: { cantidad: 2, desde: null },
        invitaciones_por_vencer: { cantidad: 1, vence_en: null },
      }),
    );
    render(<PendientesPanel />);
    expect(await screen.findByTestId('pendiente-solicitudes_booster-antiguedad')).toHaveTextContent(
      'Sin fecha registrada.',
    );
    expect(screen.getByTestId('pendiente-invitaciones_por_vencer-antiguedad')).toHaveTextContent(
      'Sin fecha registrada.',
    );
    // Sin origen, la invitación lleva a Solicitudes.
    expect(screen.getByTestId('pendiente-invitaciones_por_vencer-enlace')).toHaveAttribute(
      'href',
      '/app/platform-admin/signup-requests',
    );
  });

  it('una solicitud nueva aparece en menos de cinco minutos sin recargar la página', async () => {
    vi.useFakeTimers();
    get.mockResolvedValue(respuesta({}));
    render(<PendientesPanel />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId('pendiente-solicitudes_acceso')).toHaveAttribute(
      'data-cantidad',
      '0',
    );

    // Llega una solicitud: la próxima lectura del API ya la trae.
    const llegoEn = Date.now();
    get.mockResolvedValue(
      respuesta({ solicitudes_acceso: { cantidad: 1, desde: new Date(AHORA).toISOString() } }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(INTERVALO_PENDIENTES_MS);
    });

    expect(screen.getByTestId('pendiente-solicitudes_acceso')).toHaveAttribute(
      'data-cantidad',
      '1',
    );
    expect(screen.getByTestId('pendiente-solicitudes_acceso')).toHaveTextContent(
      '1 solicitud de acceso',
    );
    expect(Date.now() - llegoEn).toBeLessThan(5 * 60_000);
    expect(INTERVALO_PENDIENTES_MS).toBeLessThan(5 * 60_000);
  });

  it('si una actualización falla, queda la última lectura con su aviso', async () => {
    vi.useFakeTimers();
    get.mockResolvedValueOnce(CON_PENDIENTES);
    get.mockRejectedValueOnce(new Error('sin red'));
    get.mockResolvedValueOnce({ pendientes: 'x' });
    render(<PendientesPanel />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    for (const _ of [1, 2]) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(INTERVALO_PENDIENTES_MS);
      });
      expect(screen.getByTestId('pendiente-solicitudes_acceso')).toHaveTextContent(
        '2 solicitudes de acceso',
      );
      expect(screen.getByRole('status')).toHaveTextContent(
        'No se pudo actualizar; se muestra la última lectura.',
      );
    }
  });

  it('si la primera lectura falla, muestra el error', async () => {
    get.mockRejectedValueOnce(new Error('No autorizado'));
    const { unmount } = render(<PendientesPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No autorizado');
    unmount();

    get.mockRejectedValueOnce('algo');
    const segundo = render(<PendientesPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No se pudieron leer los pendientes.',
    );
    segundo.unmount();

    get.mockResolvedValueOnce({ organizations: [] });
    render(<PendientesPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'La respuesta de los pendientes no es válida.',
    );
  });

  it('deja de actualizar al salir de la pantalla', async () => {
    vi.useFakeTimers();
    get.mockResolvedValue(respuesta({}));
    const { unmount } = render(<PendientesPanel />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * INTERVALO_PENDIENTES_MS);
    });
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe('antiguedadDePendiente', () => {
  it('usa el reloj del servidor, no el del navegador', () => {
    const p: PendientePanel = {
      tipo: 'solicitudes_acceso',
      cantidad: 3,
      desde: hace(10),
      vence_en: null,
      origen_proximo: null,
    };
    expect(antiguedadDePendiente(p, new Date(AHORA))).toBe('La más antigua espera hace 10 días.');
  });
});
