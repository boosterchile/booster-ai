import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../lib/api-client.js';
import { RestablecerClaveRoute } from './restablecer-clave.js';

const MENSAJE_PEDIDO =
  /Si tu RUT tiene una cuenta con correo, te enviamos un código\. Vence en 30 minutos\./;

function escribirRut(rut = '8.601.693-1') {
  fireEvent.change(screen.getByLabelText(/^RUT/i), { target: { value: rut } });
}

function yaTengoCodigo() {
  fireEvent.click(screen.getByRole('button', { name: 'Ya tengo un código' }));
}

function completar(over: { codigo?: string; clave?: string; repetir?: string } = {}) {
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

function cambiar() {
  fireEvent.click(screen.getByRole('button', { name: 'Cambiar mi clave' }));
}

beforeEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/restablecer-clave');
});

describe('Recuperar clave — pedir el código', () => {
  it('parte pidiendo el RUT, sin el formulario del código', () => {
    render(<RestablecerClaveRoute />);

    expect(screen.getByRole('heading', { name: 'Recupera tu clave' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Código para restablecer/i)).not.toBeInTheDocument();
  });

  it('pide el código con el RUT canónico y pasa al formulario con el mensaje único', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    render(<RestablecerClaveRoute />);
    escribirRut();
    fireEvent.click(screen.getByRole('button', { name: 'Enviarme un código' }));

    await waitFor(() => {
      expect(post).toHaveBeenCalledWith('/auth/restablecer-clave/codigo', { rut: '8601693-1' });
    });
    expect(await screen.findByText(MENSAJE_PEDIDO)).toBeInTheDocument();
    expect(screen.getByLabelText(/Código para restablecer/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^RUT/i)).toHaveValue('8601693-1');
  });

  it('RUT inválido: no llama al API', () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    render(<RestablecerClaveRoute />);
    escribirRut('no-es-rut');
    fireEvent.click(screen.getByRole('button', { name: 'Enviarme un código' }));

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('429 → pide esperar una hora y se queda en el primer paso', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(429, 'rate_limited', null));
    render(<RestablecerClaveRoute />);
    escribirRut();
    fireEvent.click(screen.getByRole('button', { name: 'Enviarme un código' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Ya pediste varios códigos. Espera una hora e intenta de nuevo.',
    );
    expect(screen.queryByLabelText(/Código para restablecer/i)).not.toBeInTheDocument();
  });

  it('otra falla → mensaje genérico', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new Error('red caída'));
    render(<RestablecerClaveRoute />);
    escribirRut();
    fireEvent.click(screen.getByRole('button', { name: 'Enviarme un código' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos pedir el código');
  });

  it('«Ya tengo un código» lleva al formulario sin pedir uno ni mostrar el mensaje', () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    render(<RestablecerClaveRoute />);
    escribirRut();
    yaTengoCodigo();

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Código para restablecer/i)).toBeInTheDocument();
    expect(screen.queryByText(MENSAJE_PEDIDO)).not.toBeInTheDocument();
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

describe('Recuperar clave — elegir la clave nueva', () => {
  function abrirFormulario() {
    render(<RestablecerClaveRoute />);
    escribirRut();
    yaTengoCodigo();
  }

  it('manda RUT canónico, código y clave nueva, y avisa que quedó cambiada', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    abrirFormulario();
    completar();
    cambiar();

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
    abrirFormulario();
    completar({ repetir: '000000' });
    cambiar();

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Las claves no coinciden');
  });

  it('clave de menos de 6 dígitos: no llama al API', () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    abrirFormulario();
    completar({ clave: '123' });
    cambiar();

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('La clave tiene 6 números');
  });

  it('un rechazo muestra un solo mensaje, sin decir qué dato falló', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(401, 'invalid_credentials', null));
    abrirFormulario();
    completar();
    cambiar();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No pudimos cambiar la clave. Revisa tu RUT y el código; si venció, pide otro.',
    );
    expect(screen.queryByText('Tu clave quedó cambiada')).not.toBeInTheDocument();
  });

  it('429 → pide esperar', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(429, 'rate_limited', null));
    abrirFormulario();
    completar();
    cambiar();

    expect(await screen.findByRole('alert')).toHaveTextContent('Demasiados intentos');
  });

  it('«Pedir otro código» vuelve al primer paso con el RUT', () => {
    abrirFormulario();
    fireEvent.click(screen.getByRole('button', { name: 'Pedir otro código' }));

    expect(screen.getByRole('heading', { name: 'Recupera tu clave' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^RUT/i)).toHaveValue('8.601.693-1');
  });

  it('dice qué hacer si el correo no llega', () => {
    abrirFormulario();

    expect(screen.getByText(/¿No te llega el correo\?/)).toHaveTextContent(
      'soporte@boosterchile.com',
    );
  });
});
