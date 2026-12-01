import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OfferPayload } from '../../hooks/use-offers.js';
import { ApiError, api } from '../../lib/api-client.js';
import { PostulacionCard } from './PostulacionCard.js';

const oferta: OfferPayload = {
  id: 'o9',
  status: 'postulada',
  score: 0.9,
  proposed_price_clp: 180_000,
  suggested_vehicle_id: null,
  sent_at: '2026-12-01T10:00:00Z',
  expires_at: '2026-12-02T18:00:00Z',
  responded_at: '2026-12-01T11:00:00Z',
  rejection_reason: null,
  trip_request: {
    id: 'tr9',
    tracking_code: 'BOO-ELIJO1',
    status: 'esperando_eleccion',
    origin_address_raw: 'Miraflores 475, Coquimbo',
    origin_region_code: 'IV',
    destination_address_raw: 'Av. Balmaceda 1111, La Serena',
    destination_region_code: 'IV',
    cargo_type: 'carga_seca',
    cargo_weight_kg: 10000,
    pickup_window_start: '2026-12-04T12:00:00Z',
    pickup_window_end: '2026-12-04T16:00:00Z',
    forma_asignacion: 'elijo_yo',
    plazo_eleccion_hasta: '2026-12-02T18:00:00.000Z',
  },
};

function renderCard(puedeDecidir = true) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PostulacionCard offer={oferta} puedeDecidir={puedeDecidir} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PostulacionCard', () => {
  it('dice que postuló, hasta cuándo elige el generador y cuánto recibe', () => {
    renderCard();
    const tarjeta = screen.getByTestId('postulacion');
    expect(tarjeta).toHaveTextContent('BOO-ELIJO1');
    expect(tarjeta).toHaveTextContent('Miraflores 475, Coquimbo → Av. Balmaceda 1111, La Serena');
    expect(tarjeta).toHaveTextContent(
      /Postulaste\. El generador todavía no elige; tiene hasta el miércoles, 2 de diciembre, 15:00/,
    );
    expect(tarjeta).toHaveTextContent('$180.000');
  });

  it('retirar pide confirmar y llama a la ruta', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValueOnce({
      offer: { id: 'o9', status: 'retirada' },
    });
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Retirar postulación' }));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Sí, retirar' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/offers/o9/retirar', {}));
  });

  it('si el generador ya decidió, lo explica en vez de retirar', async () => {
    vi.spyOn(api, 'post').mockRejectedValueOnce(
      new ApiError(409, 'no_postulada', { status: 'elegida' }),
    );
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Retirar postulación' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sí, retirar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('El generador ya decidió');
  });

  it('sin permiso para decidir no ofrece retirar', () => {
    renderCard(false);
    expect(screen.queryByRole('button', { name: 'Retirar postulación' })).not.toBeInTheDocument();
  });
});
