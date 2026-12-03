import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../../lib/api-client.js';
import { RestablecerClave } from './RestablecerClave.js';

const EMITIDO = {
  codigo: '135790',
  expira_en: '2026-12-04T15:00:00.000Z',
  user_id: 'd30ae2e3-861b-48a5-b401-e80984586084',
  nombre: 'Gabriela Soto',
  rut: '8601693-1',
};

function emitir(rut = '8.601.693-1') {
  fireEvent.change(screen.getByTestId('restablecer-clave-rut'), { target: { value: rut } });
  fireEvent.click(screen.getByTestId('restablecer-clave-emitir'));
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('RestablecerClave (panel de plataforma)', () => {
  it('manda el RUT canónico y muestra el código, la persona y la dirección', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(EMITIDO);
    render(<RestablecerClave />);
    emitir();

    await waitFor(() => {
      expect(post).toHaveBeenCalledWith('/admin/usuarios/restablecer-clave', {
        rut: '8601693-1',
      });
    });
    const entrega = await screen.findByTestId('restablecer-clave-entrega');
    expect(entrega).toHaveTextContent('Gabriela Soto');
    expect(entrega).toHaveTextContent('8601693-1');
    expect(entrega).toHaveTextContent(`${window.location.origin}/restablecer-clave`);
    expect(screen.getByTestId('restablecer-clave-codigo')).toHaveTextContent('135790');
  });

  it('RUT inválido: no llama al API', () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(EMITIDO);
    render(<RestablecerClave />);
    emitir('no-es-rut');

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it.each([
    ['usuario_no_encontrado', 404, 'No hay una cuenta con ese RUT.'],
    ['cuenta_sin_activar', 409, /todavía no activa su cuenta/],
    ['cuenta_no_activa', 409, /no está activa/],
    ['cuenta_personal_booster', 409, /personal de Booster/],
  ])('%s → mensaje propio y sin código', async (code, status, mensaje) => {
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(status, code, null));
    render(<RestablecerClave />);
    emitir();

    expect(await screen.findByRole('alert')).toHaveTextContent(mensaje);
    expect(screen.queryByTestId('restablecer-clave-entrega')).not.toBeInTheDocument();
  });

  it('una falla sin código conocido muestra el mensaje genérico', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new Error('red caída'));
    render(<RestablecerClave />);
    emitir();

    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos emitir el código');
  });

  it('copia el código al portapapeles', async () => {
    vi.spyOn(api, 'post').mockResolvedValue(EMITIDO);
    const writeText = vi.fn(async (_t: string) => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<RestablecerClave />);
    emitir();

    fireEvent.click(await screen.findByRole('button', { name: /Copiar código/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('135790'));
    expect(await screen.findByRole('button', { name: /Copiado/ })).toBeInTheDocument();
  });
});
