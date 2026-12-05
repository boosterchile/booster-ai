import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../lib/api-client.js';
import { RestablecerClaveRoute } from './restablecer-clave.js';

function completar(over: { rut?: string; codigo?: string; clave?: string; repetir?: string } = {}) {
  fireEvent.change(screen.getByLabelText(/^RUT/i), {
    target: { value: over.rut ?? '8.601.693-1' },
  });
  fireEvent.change(screen.getByLabelText(/Código para restablecer/i), {
    target: { value: over.codigo ?? '135790' },
  });
  fireEvent.change(screen.getByLabelText(/^Clave nueva/i), {
    target: { value: over.clave ?? '482915' },
  });
  fireEvent.change(screen.getByLabelText(/Repite tu clave/i), {
    target: { value: over.repetir ?? over.clave ?? '482915' },
  });
}

function enviar() {
  fireEvent.click(screen.getByRole('button', { name: 'Cambiar mi clave' }));
}

beforeEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/restablecer-clave');
});

describe('Restablecer clave', () => {
  it('manda RUT canónico, código y clave nueva, y avisa que quedó cambiada', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    render(<RestablecerClaveRoute />);
    completar();
    enviar();

    await waitFor(() => {
      expect(post).toHaveBeenCalledWith('/auth/restablecer-clave', {
        rut: '8601693-1',
        codigo: '135790',
        clave_numerica: '482915',
      });
    });
    expect(await screen.findByText('Tu clave quedó cambiada')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir a iniciar sesión' })).toHaveAttribute(
      'href',
      '/login',
    );
  });

  it('las claves no coinciden: no llama al API', () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    render(<RestablecerClaveRoute />);
    completar({ repetir: '000000' });
    enviar();

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Las claves no coinciden');
  });

  it('clave de menos de 6 dígitos: no llama al API', () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    render(<RestablecerClaveRoute />);
    completar({ clave: '123' });
    enviar();

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('La clave tiene 6 números');
  });

  it('RUT inválido: no llama al API', () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    render(<RestablecerClaveRoute />);
    completar({ rut: 'no-es-rut' });
    enviar();

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('un rechazo muestra un solo mensaje, sin decir qué dato falló', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(401, 'invalid_credentials', null));
    render(<RestablecerClaveRoute />);
    completar();
    enviar();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No pudimos cambiar la clave. Revisa tu RUT y el código; si venció, pide uno nuevo a Booster.',
    );
    expect(screen.queryByText('Tu clave quedó cambiada')).not.toBeInTheDocument();
  });

  it('429 → pide esperar', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(429, 'rate_limited', null));
    render(<RestablecerClaveRoute />);
    completar();
    enviar();

    expect(await screen.findByRole('alert')).toHaveTextContent('Demasiados intentos');
  });

  it('precarga el RUT de la URL solo si es válido', () => {
    window.history.replaceState({}, '', '/restablecer-clave?rut=8601693-1');
    const { unmount } = render(<RestablecerClaveRoute />);
    expect(screen.getByLabelText(/^RUT/i)).toHaveValue('8601693-1');
    unmount();

    window.history.replaceState({}, '', '/restablecer-clave?rut=%3Cscript%3E');
    render(<RestablecerClaveRoute />);
    expect(screen.getByLabelText(/^RUT/i)).toHaveValue('');
  });
});
