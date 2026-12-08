import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { api } from '../../lib/api-client.js';
import { IncidentePanel } from '../inicio/incidente-panel.js';
import { AvisosDeUnToque, MOTIVOS_DE_INCIDENTE } from './AvisosDeUnToque.js';

function montar(nodo: ReactNode) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{nodo}</QueryClientProvider>);
}

const RESPUESTA = { ok: true, trip_event_id: 'e1', recorded_at: '2026-12-07T15:00:00Z' };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AvisosDeUnToque (frente9-conductor salida 5)', () => {
  it('«Voy con demora» registra el incidente con un toque y dice que quedó avisado', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(RESPUESTA);
    montar(<AvisosDeUnToque assignmentId="a1" motivos={['demora', 'falla_mecanica']} />);
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(screen.getByTestId('aviso-toque-estado')).toBeEmptyDOMElement();

    fireEvent.click(screen.getByRole('button', { name: 'Voy con demora' }));

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/assignments/a1/incidents', { incident_type: 'demora' }),
    );
    expect(post).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByTestId('aviso-toque-estado')).toHaveTextContent(
        'Quedó avisado: voy con demora. El viaje sigue.',
      ),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('«Falla mecánica» manda su propio tipo', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(RESPUESTA);
    montar(<AvisosDeUnToque assignmentId="a1" motivos={['demora', 'falla_mecanica']} />);
    fireEvent.click(screen.getByTestId('aviso-toque-falla_mecanica'));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/assignments/a1/incidents', {
        incident_type: 'falla_mecanica',
      }),
    );
  });

  it('si el aviso no sale, lo dice y no afirma que quedó avisado', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new Error('sin red'));
    montar(<AvisosDeUnToque assignmentId="a1" motivos={['demora']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Voy con demora' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No pudimos avisar. Revisa tu señal e intenta de nuevo.',
    );
    expect(screen.getByTestId('aviso-toque-estado')).toBeEmptyDOMElement();
  });
});

describe('IncidentePanel (frente9-conductor salida 6)', () => {
  it('muestra los cinco motivos de un toque y el enlace al 133, sin formulario', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(RESPUESTA);
    const onClose = vi.fn();
    const { container } = montar(<IncidentePanel assignmentId="a1" onClose={onClose} />);
    const panel = screen.getByTestId('incidente-panel');
    for (const nombre of [
      'Voy con demora',
      'Falla mecánica',
      'Problema con la carga',
      'Accidente',
      'Otra cosa',
    ]) {
      expect(screen.getByRole('button', { name: nombre })).toBeInTheDocument();
    }
    expect(MOTIVOS_DE_INCIDENTE).toHaveLength(5);
    expect(panel.querySelector('select, input, textarea')).toBeNull();
    expect(screen.getByRole('link', { name: 'Emergencia: llamar al 133' })).toHaveAttribute(
      'href',
      'tel:133',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Accidente' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/assignments/a1/incidents', {
        incident_type: 'accidente',
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('aviso-toque-estado')).toHaveTextContent(
        'Quedó avisado: accidente. El viaje sigue.',
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect((await axe(container)).violations).toEqual([]);
  });
});
