import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api-client.js';
import { AvisarAlConductor } from './AvisarAlConductor.js';

describe('AvisarAlConductor', () => {
  it('quien recibe ve sus frases y envía solo el código', async () => {
    const enviar = vi.fn(async () => ({ ok: true }));
    render(<AvisarAlConductor remitente="destinatario" enviar={enviar} />);
    expect(screen.getByText(/Booster se lo lee por audio/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Recibo por el portón de atrás' }));
    await waitFor(() => expect(enviar).toHaveBeenCalledWith({ codigo: 'porton_trasero' }));
    expect(await screen.findByTestId('mensaje-corto-enviado-porton_trasero')).toHaveTextContent(
      'Enviado',
    );
  });

  it('el generador ve las suyas; «hasta las…» manda la hora elegida', async () => {
    const enviar = vi.fn(async () => ({ ok: true }));
    render(<AvisarAlConductor remitente="generador" enviar={enviar} />);
    expect(screen.getByRole('button', { name: 'Recibimos por el portón de atrás' })).toBeVisible();
    fireEvent.change(screen.getByTestId('mensaje-corto-hora-recibo_hasta'), {
      target: { value: '17:30' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Hoy recibimos hasta las…' }));
    await waitFor(() =>
      expect(enviar).toHaveBeenCalledWith({ codigo: 'recibo_hasta', hora: '17:30' }),
    );
  });

  it('no hay ningún campo de texto libre', () => {
    render(<AvisarAlConductor remitente="destinatario" enviar={vi.fn()} />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it.each([
    ['limite_mensajes', 429, 'Espera unos minutos'],
    ['viaje_cerrado', 409, 'El viaje ya terminó'],
    [undefined, 500, 'No pudimos enviar el mensaje'],
  ])('error %s: lo explica y no marca enviado', async (code, status, texto) => {
    const enviar = vi.fn(async () => {
      throw new ApiError(status as number, code as string | undefined, null);
    });
    render(<AvisarAlConductor remitente="destinatario" enviar={enviar} />);
    fireEvent.click(screen.getByTestId('mensaje-corto-preguntar_al_llegar'));
    expect(await screen.findByRole('alert')).toHaveTextContent(texto as string);
    expect(screen.queryByTestId('mensaje-corto-enviado-preguntar_al_llegar')).toBeNull();
  });
});
