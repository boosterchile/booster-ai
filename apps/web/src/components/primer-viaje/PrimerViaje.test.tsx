import type { PrimerViajeRespuesta } from '@booster-ai/shared-schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...props }: { children: ReactNode; to?: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

const apiGetSpy = vi.fn();
vi.mock('../../lib/api-client.js', async () => {
  const actual =
    await vi.importActual<typeof import('../../lib/api-client.js')>('../../lib/api-client.js');
  return { ...actual, api: { ...actual.api, get: (...args: unknown[]) => apiGetSpy(...args) } };
});

const { PrimerViaje, PrimerViajeVista } = await import('./PrimerViaje.js');

const TRANSPORTISTA: PrimerViajeRespuesta = {
  tipo: 'transportista',
  pasos: [
    { clave: 'camion', hecho: true },
    { clave: 'conductor', hecho: false },
    { clave: 'viaje', hecho: false },
    { clave: 'certificado', hecho: false },
  ],
  completo: false,
};

const GENERADOR: PrimerViajeRespuesta = {
  tipo: 'generador',
  pasos: [
    { clave: 'carga', hecho: true },
    { clave: 'tomada', hecho: true },
    { clave: 'certificado', hecho: false },
  ],
  completo: false,
};

function conQuery(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  apiGetSpy.mockReset();
});

describe('PrimerViajeVista', () => {
  it('la transportista ve sus cuatro pasos en orden, con forma y palabra de estado', async () => {
    const { container } = render(<PrimerViajeVista datos={TRANSPORTISTA} />);
    const bloque = screen.getByTestId('primer-viaje');
    expect(within(bloque).getByRole('heading', { name: 'Tu primer viaje' })).toBeInTheDocument();
    expect(bloque).toHaveTextContent('1 de 4 pasos listos');
    const pasos = within(bloque).getAllByRole('listitem');
    expect(pasos.map((p) => p.dataset.testid)).toEqual([
      'primer-viaje-paso-camion',
      'primer-viaje-paso-conductor',
      'primer-viaje-paso-viaje',
      'primer-viaje-paso-certificado',
    ]);
    const camion = screen.getByTestId('primer-viaje-paso-camion');
    expect(camion).toHaveAttribute('data-hecho', 'true');
    expect(camion).toHaveTextContent('Hecho');
    const conductor = screen.getByTestId('primer-viaje-paso-conductor');
    expect(conductor).toHaveAttribute('data-hecho', 'false');
    expect(conductor).toHaveTextContent('Pendiente');
    expect(screen.getByRole('link', { name: /Registra un camión/ })).toHaveAttribute(
      'href',
      '/app/vehiculos/nuevo',
    );
    expect(screen.getByRole('link', { name: /Suma a quien conduce/ })).toHaveAttribute(
      'href',
      '/app/conductores/nuevo',
    );
    expect(screen.getByRole('link', { name: /Crea un viaje/ })).toHaveAttribute(
      'href',
      '/app/viajes-propios/nuevo',
    );
    expect(screen.getByRole('link', { name: /recibe su certificado/ })).toHaveAttribute(
      'href',
      '/app/viajes',
    );
    expect((await axe(container)).violations).toEqual([]);
  });

  it('el generador ve sus tres pasos con sus pantallas', () => {
    render(<PrimerViajeVista datos={GENERADOR} />);
    expect(screen.getByRole('link', { name: /Publica una carga/ })).toHaveAttribute(
      'href',
      '/app/cargas/nueva',
    );
    expect(screen.getByRole('link', { name: /Un transportista la toma/ })).toHaveAttribute(
      'href',
      '/app/cargas',
    );
    expect(screen.getByRole('link', { name: /Recibe la carga y su certificado/ })).toHaveAttribute(
      'href',
      '/app/certificados',
    );
    expect(screen.getByTestId('primer-viaje')).toHaveTextContent('2 de 3 pasos listos');
  });

  it('con el último paso hecho no dibuja nada', () => {
    const { container } = render(
      <PrimerViajeVista
        datos={{
          ...GENERADOR,
          pasos: GENERADOR.pasos.map((p) => ({ ...p, hecho: true })),
          completo: true,
        }}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('sin respuesta todavía no dibuja nada', () => {
    const { container } = render(<PrimerViajeVista datos={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PrimerViaje', () => {
  it('pide GET /me/primer-viaje y muestra el bloque', async () => {
    apiGetSpy.mockResolvedValue(TRANSPORTISTA);
    conQuery(<PrimerViaje habilitado />);
    expect(await screen.findByTestId('primer-viaje')).toBeInTheDocument();
    expect(apiGetSpy).toHaveBeenCalledWith('/me/primer-viaje', expect.anything());
  });

  it('deshabilitado no pide nada ni dibuja nada', () => {
    const { container } = conQuery(<PrimerViaje habilitado={false} />);
    expect(container).toBeEmptyDOMElement();
    expect(apiGetSpy).not.toHaveBeenCalled();
  });
});
