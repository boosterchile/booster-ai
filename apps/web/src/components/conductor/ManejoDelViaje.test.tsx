import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api-client.js';
import { ManejoDelViaje } from './ManejoDelViaje.js';

function montar() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ManejoDelViaje assignmentId="a1" />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ManejoDelViaje (frente9-conductor salida 8)', () => {
  it('muestra el mensaje que el API generó tras la entrega', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      trip_id: 't1',
      message: 'Frenaste con calma todo el viaje. Sigue así.',
      focus: 'felicitacion',
      source: 'plantilla',
      model: null,
      generated_at: '2026-12-07T15:00:00Z',
      status: 'disponible',
    });
    montar();
    const bloque = await screen.findByTestId('manejo-del-viaje');
    expect(get).toHaveBeenCalledWith('/assignments/a1/coaching');
    expect(bloque).toHaveTextContent('Tu manejo en este viaje');
    expect(bloque).toHaveTextContent('Frenaste con calma todo el viaje. Sigue así.');
    expect(bloque).not.toHaveTextContent(/coaching/i);
  });

  it('sin mensaje, el bloque no existe', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      trip_id: 't1',
      message: null,
      focus: null,
      source: null,
      status: 'no_disponible',
      reason: 'sin_score_o_no_entregado',
    });
    const { container } = montar();
    await waitFor(() => expect(get).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('si la consulta falla, tampoco promete nada', async () => {
    const get = vi.spyOn(api, 'get').mockRejectedValue(new Error('sin red'));
    const { container } = montar();
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
