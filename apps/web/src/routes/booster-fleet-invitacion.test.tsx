import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let retornosDelMes: unknown;
vi.mock('../components/retornos/RetornosDelMes.js', async (original) => ({
  ...(await original<typeof import('../components/retornos/RetornosDelMes.js')>()),
  useRetornosDelMes: () => retornosDelMes,
}));
// La pantalla Flota tiene sus propias pruebas; aquí solo interesa la invitación.
vi.mock('./flota.js', () => ({ PantallaFlota: () => null }));

const { InvitacionSpot } = await import('./booster-fleet.js');

const RETORNOS = {
  mes: '2026-11',
  viajes_entregados: 9,
  retornos: { con_carga: 0, vacios: 7, por_resolver: 2 },
  km_vacios: 1840,
  km_evitados: 0,
  km_evitados_spot: 0,
  ventana_horas: 48,
};

beforeEach(() => {
  retornosDelMes = undefined;
});

describe('Inicio de Booster Fleet solo: invitación a Booster Spot (.specs/retornos-vacios)', () => {
  it('con retornos vacíos muestra el dato de la empresa y cómo sumar el servicio', () => {
    retornosDelMes = RETORNOS;
    render(<InvitacionSpot />);
    const tarjeta = screen.getByTestId('inicio-invitacion-spot');
    expect(tarjeta).toHaveTextContent('tus camiones volvieron vacíos 7 veces este mes');
    expect(screen.getByTestId('retornos-km-vacios')).toHaveTextContent('unos 1.840 km');
    expect(tarjeta).toHaveTextContent('Estimado');
    expect(screen.getByRole('link', { name: 'Escríbenos para sumarlo' })).toHaveAttribute(
      'href',
      'mailto:ventas@boosterchile.com',
    );
  });

  it('sin retornos vacíos el Inicio queda como estaba: no hay tarjeta ni «0 veces»', () => {
    retornosDelMes = { ...RETORNOS, retornos: { con_carga: 0, vacios: 0, por_resolver: 2 } };
    const { container } = render(<InvitacionSpot />);
    expect(container).toBeEmptyDOMElement();
  });

  it('sin respuesta del API tampoco hay tarjeta', () => {
    const { container } = render(<InvitacionSpot />);
    expect(container).toBeEmptyDOMElement();
  });
});
