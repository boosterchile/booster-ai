import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../lib/api-client.js';

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: () => ReactNode }) => <>{children()}</>,
}));
vi.mock('../components/admin/PlatformAdminFrame.js', () => ({
  PlatformAdminFrame: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const { PlatformAdminDesistimientosRoute } = await import('./platform-admin-desistimientos.js');

const fila = (parcial: Record<string, unknown>) => ({
  id: 'des-1',
  tracking_code: 'BOO-DES001',
  origen: 'Coquimbo',
  destino: 'La Serena',
  empresa: { id: 'emp-t', nombre: 'Transportes Uno' },
  desistido_en: '2026-12-01T13:00:00.000Z',
  tardio: true,
  no_presentacion: false,
  causa: 'corte_de_ruta',
  causa_detalle: 'Ruta 5 cortada',
  tiene_respaldo: true,
  resolucion: 'pendiente',
  resuelto_en: null,
  ...parcial,
});

function pagina() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <PlatformAdminDesistimientosRoute />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('panel de desistimientos', () => {
  it('sin nada que mostrar lo dice en las dos secciones', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ desistimientos: [], suspensiones: [] });
    pagina();
    expect(await screen.findByText('Ninguna empresa está suspendida.')).toBeInTheDocument();
    expect(
      screen.getByText(/No hay desistimientos tardíos ni causas declaradas/),
    ).toBeInTheDocument();
  });

  it('muestra las suspensiones y cada desistimiento con las acciones que le corresponden', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      desistimientos: [
        fila({}),
        fila({
          id: 'des-2',
          tracking_code: 'BOO-DES002',
          no_presentacion: true,
          causa: null,
          causa_detalle: null,
          tiene_respaldo: false,
          resolucion: null,
        }),
        fila({ id: 'des-3', tracking_code: 'BOO-DES003', resolucion: 'rechazada' }),
      ],
      suspensiones: [
        { empresa: { id: 'emp-s', nombre: 'Transportes Dos' }, hasta: '2026-12-08T15:00:00.000Z' },
      ],
    });
    pagina();
    expect(await screen.findByTestId('suspensiones')).toHaveTextContent(
      /Transportes Dos: sin cargas de Booster Spot hasta el 8 de diciembre(,| a las) 12:00/,
    );
    const [pendiente, noLlego, rechazada] = screen.getAllByTestId('fila-desistimiento');
    if (!pendiente || !noLlego || !rechazada) {
      throw new Error('faltan filas');
    }
    expect(pendiente).toHaveTextContent('Causa por resolver');
    expect(pendiente).toHaveTextContent('Ruta 5 cortada');
    expect(within(pendiente).getByRole('button', { name: /Acreditar la causa/ })).toBeEnabled();
    expect(within(pendiente).getByRole('button', { name: /Rechazar la causa/ })).toBeEnabled();
    expect(within(pendiente).getByRole('button', { name: /Ver el respaldo/ })).toBeEnabled();

    expect(noLlego).toHaveTextContent('No se presentó');
    expect(noLlego).toHaveTextContent('Cuenta dos');
    expect(
      within(noLlego).getByRole('button', { name: /Revertir la no presentación/ }),
    ).toBeEnabled();
    expect(within(noLlego).queryByRole('button', { name: /Acreditar/ })).not.toBeInTheDocument();

    expect(rechazada).toHaveTextContent('Causa rechazada: cuenta');
    expect(
      within(rechazada).queryByRole('button', { name: /Acreditar|Rechazar|Revertir/ }),
    ).toBeNull();
  });

  it('acreditar llama al api con la resolución y vuelve a leer la lista', async () => {
    const get = vi
      .spyOn(api, 'get')
      .mockResolvedValue({ desistimientos: [fila({})], suspensiones: [] });
    const post = vi.spyOn(api, 'post').mockResolvedValue({});
    pagina();
    fireEvent.click(await screen.findByRole('button', { name: /Acreditar la causa/ }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/admin/plataforma/desistimientos/des-1/resolver', {
        resolucion: 'acreditada',
      }),
    );
    expect(await screen.findByText('Quedó acreditada: no cuenta.')).toBeInTheDocument();
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(1));
  });

  it('si ya estaba resuelto lo dice', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ desistimientos: [fila({})], suspensiones: [] });
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(409, 'no_resoluble', null));
    pagina();
    fireEvent.click(await screen.findByRole('button', { name: /Rechazar la causa/ }));
    expect(await screen.findByText(/ya estaba resuelto/)).toBeInTheDocument();
  });
});
