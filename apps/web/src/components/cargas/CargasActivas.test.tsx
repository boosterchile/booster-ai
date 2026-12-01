import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    params,
    to: _to,
    ...resto
  }: { children: ReactNode; params: { id: string }; to: string }) => (
    <a href={`/app/cargas/${params.id}`} {...resto}>
      {children}
    </a>
  ),
}));

const { CargasActivas } = await import('./CargasActivas.js');
type Carga = Parameters<typeof CargasActivas>[0]['cargas'][number];

/** Martes 1 de diciembre de 2026, 12:00 en Santiago. */
const AHORA = new Date('2026-12-01T15:00:00.000Z');
const en = (horas: number) => new Date(AHORA.getTime() + horas * 3_600_000).toISOString();

function carga(parcial: Partial<Carga>): Carga {
  return {
    id: 'c-1',
    tracking_code: 'BOO-AAA111',
    status: 'ofertas_enviadas',
    origin_address_raw: 'Miraflores 475, Coquimbo',
    destination_address_raw: 'Av. Balmaceda 1111, La Serena',
    created_at: en(-1),
    pickup_window_start: en(21),
    pickup_window_end: en(25),
    forma_asignacion: 'automatica',
    plazo_eleccion_hasta: null,
    postulantes: 0,
    ofertas_pendientes: 2,
    transportista_nombre: null,
    retirado_en: null,
    ...parcial,
  };
}

const LISTA = [
  carga({
    id: 'c-asignada',
    tracking_code: 'BOO-ASIG01',
    status: 'asignado',
    transportista_nombre: 'Transportes del Norte',
  }),
  carga({
    id: 'c-elegir',
    tracking_code: 'BOO-ELEG01',
    status: 'esperando_eleccion',
    forma_asignacion: 'elijo_yo',
    postulantes: 2,
    plazo_eleccion_hasta: en(3),
  }),
  carga({ id: 'c-buscando', tracking_code: 'BOO-BUSC01' }),
];

describe('CargasActivas', () => {
  it('la que espera una elección va primero, destacada y con su acción', () => {
    render(<CargasActivas cargas={LISTA} ahora={AHORA} />);
    const filas = screen.getAllByTestId('carga-activa');
    expect(filas.map((f) => f.getAttribute('data-tono'))).toEqual([
      'te_toca',
      'en_curso',
      'espera',
    ]);
    const primera = within(filas[0] as HTMLElement);
    expect(primera.getByRole('rowheader')).toHaveTextContent('Coquimbo → La Serena');
    expect(primera.getByRole('rowheader')).toHaveTextContent('BOO-ELEG01');
    expect(primera.getByTestId('carga-etiqueta')).toHaveTextContent('Te toca a ti');
    expect(
      primera.getByText(/2 transportistas postularon\. Puedes elegir hasta hoy/),
    ).toBeVisible();
    expect(primera.getByText('Por elegir')).toBeInTheDocument();
    const elegir = primera.getByRole('link', { name: 'Elegir transportista: BOO-ELEG01' });
    expect(elegir).toHaveAttribute('href', '/app/cargas/c-elegir');
    expect(elegir).toHaveTextContent('Elegir transportista');
  });

  it('cada fila dice qué pasa, quién la lleva y lleva a su detalle', () => {
    render(<CargasActivas cargas={LISTA} ahora={AHORA} />);
    const [, asignada, buscando] = screen.getAllByTestId('carga-activa') as HTMLElement[];
    expect(
      within(asignada as HTMLElement).getByText('El retiro es mañana a las 09:00.'),
    ).toBeVisible();
    expect(within(asignada as HTMLElement).getByText('Transportes del Norte')).toBeInTheDocument();
    expect(
      within(buscando as HTMLElement).getByText(/La están evaluando 2 transportistas\./),
    ).toBeVisible();
    expect(
      within(buscando as HTMLElement).getByRole('link', { name: 'Ver: BOO-BUSC01' }),
    ).toHaveAttribute('href', '/app/cargas/c-buscando');
  });

  it('la tabla tiene sus cinco columnas con nombre', () => {
    render(<CargasActivas cargas={LISTA} ahora={AHORA} />);
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Carga',
      'Estado',
      'Qué pasa ahora',
      'Transportista',
      'Acción',
    ]);
  });

  it('en el teléfono, la misma información en tarjetas y en el mismo orden', () => {
    render(<CargasActivas cargas={LISTA} ahora={AHORA} />);
    const tarjetas = screen.getAllByTestId('carga-activa-movil');
    expect(tarjetas).toHaveLength(3);
    expect(tarjetas[0]).toHaveTextContent('Te toca a ti');
    expect(tarjetas[0]).toHaveTextContent('2 transportistas postularon');
    expect(within(tarjetas[0] as HTMLElement).getByRole('link')).toHaveTextContent(
      'Elegir transportista',
    );
  });

  it('con un api anterior, sin los campos nuevos, no falla y dice el estado', () => {
    const vieja = {
      id: 'c-vieja',
      tracking_code: 'BOO-VIEJA1',
      status: 'esperando_eleccion',
      origin_address_raw: 'Calle Uno 1',
      destination_address_raw: 'Calle Dos 2',
      created_at: en(-1),
      pickup_window_start: null,
      pickup_window_end: null,
    };
    render(<CargasActivas cargas={[vieja]} ahora={AHORA} />);
    const fila = within(screen.getByTestId('carga-activa'));
    expect(fila.getByText('Hay transportistas esperando tu elección.')).toBeVisible();
    expect(fila.getByRole('rowheader')).toHaveTextContent('Calle Uno 1 → Calle Dos 2');
  });
});
