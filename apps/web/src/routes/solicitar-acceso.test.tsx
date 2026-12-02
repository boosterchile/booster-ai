import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../lib/api-client.js';

const { SolicitarAccesoRoute } = await import('./solicitar-acceso.js');

// `.specs/frente4-alta-primer-viaje` §1 y criterio 6: la pantalla pide qué
// haces, nombre, empresa, correo y teléfono, no envía sin los cinco y manda
// los cinco al API. El éxito es neutro (anti-enumeración SC-1.2.5).
const SUCCESS_MESSAGE =
  /Recibimos tu solicitud\. Cuando la revisemos, te escribimos a tu correo con tu enlace para entrar\./;

const BOTON = { name: /Pedir acceso/ };

function llenar(
  valores: Partial<{
    tipo: 'Envío carga' | 'Transporto carga' | null;
    nombre: string;
    empresa: string;
    correo: string;
    telefono: string;
  }> = {},
) {
  const v = {
    tipo: 'Transporto carga' as const,
    nombre: 'Ana Pérez',
    empresa: 'Transportes del Sur',
    correo: 'ana@transportes.cl',
    telefono: '+56 9 1234 5678',
    ...valores,
  };
  if (v.tipo) {
    fireEvent.click(screen.getByLabelText(v.tipo));
  }
  fireEvent.change(screen.getByLabelText(/^Tu nombre/), { target: { value: v.nombre } });
  fireEvent.change(screen.getByLabelText(/^Empresa/), { target: { value: v.empresa } });
  fireEvent.change(screen.getByLabelText(/^Correo/), { target: { value: v.correo } });
  fireEvent.change(screen.getByLabelText(/^Teléfono/), { target: { value: v.telefono } });
}

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('SolicitarAccesoRoute — render inicial', () => {
  it('dice qué obtiene cada uno y pide los cinco datos', () => {
    render(<SolicitarAccesoRoute />);
    expect(screen.getByText('Si envías carga')).toBeInTheDocument();
    expect(screen.getByText('Si transportas')).toBeInTheDocument();
    expect(screen.getByText('Si recibes')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pide tu acceso' })).toBeInTheDocument();
    expect(
      screen.getByText('Te escribimos a tu correo con tu enlace para entrar.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /¿Qué haces\?/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Envío carga')).toBeInTheDocument();
    expect(screen.getByLabelText('Transporto carga')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Tu nombre/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Empresa/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Correo/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Teléfono/)).toBeInTheDocument();
    expect(screen.getByRole('button', BOTON)).toBeInTheDocument();
  });

  it('«Ya tengo cuenta» lleva a /login', () => {
    render(<SolicitarAccesoRoute />);
    const link = screen.getByTestId('solicitar-acceso-link-login');
    expect(link).toHaveAttribute('href', '/login');
    expect(link).toHaveTextContent('Ya tengo cuenta');
  });
});

describe('SolicitarAccesoRoute — no envía sin los cinco datos (criterio 6)', () => {
  it.each([
    ['qué haces', { tipo: null }, /Elige qué haces/],
    ['nombre', { nombre: '' }, /Ingresa tu nombre/],
    ['empresa', { empresa: '   ' }, /Ingresa el nombre de tu empresa/],
    ['correo', { correo: 'no-es-un-correo' }, /Ingresa un correo válido/],
    ['teléfono', { telefono: '123' }, /Ingresa un teléfono válido/],
  ] as const)('sin %s → error en el campo, NO llama al API', async (_campo, faltante, error) => {
    const postSpy = vi.spyOn(api, 'post');
    render(<SolicitarAccesoRoute />);
    llenar(faltante);
    fireEvent.click(screen.getByRole('button', BOTON));
    expect(await screen.findByText(error)).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('correo > 320 caracteres → error en el campo, NO llama al API', async () => {
    const postSpy = vi.spyOn(api, 'post');
    render(<SolicitarAccesoRoute />);
    llenar({ correo: `${'a'.repeat(64)}@${'b'.repeat(255)}.cl` });
    fireEvent.click(screen.getByRole('button', BOTON));
    expect(await screen.findByText(/Ingresa un correo válido/)).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();
  });
});

describe('SolicitarAccesoRoute — envío', () => {
  it('manda los cinco datos al API, con el teléfono normalizado, y muestra el éxito neutro', async () => {
    const postSpy = vi.spyOn(api, 'post').mockResolvedValueOnce({ ok: true });
    render(<SolicitarAccesoRoute />);
    llenar({ empresa: '  Transportes del Sur  ' });
    fireEvent.click(screen.getByRole('button', BOTON));

    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith('/api/v1/signup-request', {
        tipoSolicitante: 'transporta_carga',
        nombreCompleto: 'Ana Pérez',
        empresa: 'Transportes del Sur',
        email: 'ana@transportes.cl',
        telefono: '+56912345678',
      }),
    );
    expect(await screen.findByText(SUCCESS_MESSAGE)).toBeInTheDocument();
  });

  it('«Envío carga» manda envia_carga', async () => {
    const postSpy = vi.spyOn(api, 'post').mockResolvedValueOnce({ ok: true });
    render(<SolicitarAccesoRoute />);
    llenar({ tipo: 'Envío carga' });
    fireEvent.click(screen.getByRole('button', BOTON));
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/v1/signup-request',
        expect.objectContaining({ tipoSolicitante: 'envia_carga' }),
      ),
    );
  });

  it('mismo mensaje de éxito aunque el correo ya exista (202 idéntico)', async () => {
    vi.spyOn(api, 'post').mockResolvedValueOnce({ ok: true });
    render(<SolicitarAccesoRoute />);
    llenar({ correo: 'existente@cliente.cl' });
    fireEvent.click(screen.getByRole('button', BOTON));
    expect(await screen.findByText(SUCCESS_MESSAGE)).toBeInTheDocument();
    expect(
      screen.queryByText(/ya existe|ya está registrado|already exists/i),
    ).not.toBeInTheDocument();
  });
});

describe('SolicitarAccesoRoute — errores del API', () => {
  beforeEach(() => {
    render(<SolicitarAccesoRoute />);
    llenar();
  });

  it('429 → «Demasiados intentos, espera unos minutos»', async () => {
    vi.spyOn(api, 'post').mockRejectedValueOnce(new ApiError(429, 'rate_limited', null));
    fireEvent.click(screen.getByRole('button', BOTON));
    expect(await screen.findByText(/Demasiados intentos, espera unos minutos/)).toBeInTheDocument();
  });

  it.each([400, 422])('%s sin issues mapeables → mensaje de validación', async (status) => {
    vi.spyOn(api, 'post').mockRejectedValueOnce(new ApiError(status, undefined, null));
    fireEvent.click(screen.getByRole('button', BOTON));
    expect(await screen.findByText(/Revisa los datos ingresados/)).toBeInTheDocument();
  });

  it('503 → mensaje genérico de reintento', async () => {
    vi.spyOn(api, 'post').mockRejectedValueOnce(
      new ApiError(503, 'service_unavailable', { error: 'service_unavailable' }),
    );
    fireEvent.click(screen.getByRole('button', BOTON));
    expect(
      await screen.findByText(/No pudimos procesar tu solicitud, intenta más tarde/),
    ).toBeInTheDocument();
  });

  it('error de red → mensaje genérico de reintento', async () => {
    vi.spyOn(api, 'post').mockRejectedValueOnce(new Error('network down'));
    fireEvent.click(screen.getByRole('button', BOTON));
    expect(
      await screen.findByText(/No pudimos procesar tu solicitud, intenta más tarde/),
    ).toBeInTheDocument();
  });

  it.each([
    ['email', /Ingresa un correo válido/],
    ['telefono', /Ingresa un teléfono válido/],
    ['empresa', /Ingresa el nombre de tu empresa/],
  ])('400 con issue en %s → error en ese campo, sin banner', async (campo, copy) => {
    vi.spyOn(api, 'post').mockRejectedValueOnce(
      new ApiError(400, undefined, {
        success: false,
        error: { issues: [{ path: [campo], message: 'Invalid', code: 'x' }], name: 'ZodError' },
      }),
    );
    fireEvent.click(screen.getByRole('button', BOTON));
    expect(await screen.findByText(copy)).toBeInTheDocument();
    expect(screen.queryByText(/Revisa los datos ingresados/)).not.toBeInTheDocument();
  });

  it('400 con un campo que no es del formulario → banner genérico', async () => {
    vi.spyOn(api, 'post').mockRejectedValueOnce(
      new ApiError(400, undefined, {
        success: false,
        error: { issues: [{ path: ['otroCampo'], message: 'algo raro' }], name: 'ZodError' },
      }),
    );
    fireEvent.click(screen.getByRole('button', BOTON));
    expect(await screen.findByText(/Revisa los datos ingresados/)).toBeInTheDocument();
  });
});
