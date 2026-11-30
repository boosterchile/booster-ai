import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api-client.js';
import { FotoEntrega } from './FotoEntrega.js';

const RUTA = '/assignments/a-1/evidencia-entrega/foto';

beforeEach(() => {
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: vi.fn(() => 'blob:foto-1'),
    revokeObjectURL: vi.fn(),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('FotoEntrega', () => {
  it('no descarga nada hasta que se pide; al pedirla muestra la imagen', async () => {
    const espia = vi
      .spyOn(api, 'getBlob')
      .mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    render(<FotoEntrega ruta={RUTA} />);
    expect(espia).not.toHaveBeenCalled();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ver foto' }));
    const img = await screen.findByRole('img');
    expect(espia).toHaveBeenCalledWith(RUTA);
    expect(img).toHaveAttribute('src', 'blob:foto-1');
    expect(img).toHaveAccessibleName(/Foto tomada por quien condujo/);
  });

  it('si la carga falla lo dice y deja reintentar', async () => {
    vi.spyOn(api, 'getBlob').mockRejectedValue(new Error('sin red'));
    render(<FotoEntrega ruta={RUTA} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ver foto' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos cargar la foto');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ver foto' })).toBeEnabled());
  });

  it('libera la imagen al desmontar', async () => {
    vi.spyOn(api, 'getBlob').mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    const { unmount } = render(<FotoEntrega ruta={RUTA} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ver foto' }));
    await screen.findByRole('img');
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:foto-1');
  });
});
