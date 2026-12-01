import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  type DatosRetornosDelMes,
  InvitacionRetornos,
  RetornosConCarga,
} from './RetornosDelMes.js';

const datos = (extra: Partial<DatosRetornosDelMes> = {}): DatosRetornosDelMes => ({
  mes: '2026-11',
  viajes_entregados: 12,
  retornos: { con_carga: 4, vacios: 7, por_resolver: 1 },
  km_vacios: 1840,
  km_evitados: 310,
  km_evitados_spot: 120,
  ventana_horas: 48,
  ...extra,
});

describe('InvitacionRetornos (.specs/retornos-vacios, salida 3)', () => {
  it('dice cuántas veces y cuántos kilómetros, de dónde sale el dato y con el sello «Estimado»', () => {
    render(<InvitacionRetornos datos={datos()} />);
    const texto = screen.getByTestId('retornos-invitacion');
    expect(texto).toHaveTextContent(
      'Según los viajes registrados en Booster, tus camiones volvieron vacíos 7 veces este mes',
    );
    expect(screen.getByTestId('retornos-km-vacios')).toHaveTextContent('unos 1.840 km');
    expect(texto).toHaveTextContent('Estimado');
    expect(texto).not.toHaveTextContent('Medido');
    expect(texto).toHaveTextContent('Con Booster Spot recibes ofertas para esos retornos.');
  });

  it('un solo retorno vacío se escribe en singular', () => {
    render(
      <InvitacionRetornos
        datos={datos({ retornos: { con_carga: 0, vacios: 1, por_resolver: 0 } })}
      />,
    );
    expect(screen.getByTestId('retornos-vacios')).toHaveTextContent('1 vez');
  });

  it('sin retornos vacíos no dibuja nada: nunca «0 veces»', () => {
    const { container } = render(
      <InvitacionRetornos
        datos={datos({ retornos: { con_carga: 2, vacios: 0, por_resolver: 3 }, km_vacios: 0 })}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('sin respuesta del API tampoco dibuja nada', () => {
    const { container } = render(<InvitacionRetornos datos={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('RetornosConCarga (.specs/retornos-vacios, salida 4)', () => {
  it('muestra los retornos con carga, sus kilómetros y la parte de Booster Spot', () => {
    render(<RetornosConCarga datos={datos()} />);
    const bloque = screen.getByTestId('retornos-con-carga');
    expect(bloque).toHaveTextContent('Este mes 4 de tus viajes fueron retornos con carga');
    expect(screen.getByTestId('retornos-km-evitados')).toHaveTextContent('unos 310 km');
    expect(bloque).toHaveTextContent('que no hiciste vacío');
    expect(screen.getByTestId('retornos-km-evitados-spot')).toHaveTextContent('unos 120 km');
    expect(bloque).toHaveTextContent('vinieron de viajes de Booster Spot');
    expect(bloque).toHaveTextContent('Según los viajes registrados en Booster.');
    // Toda cifra de kilómetros lleva su sello.
    expect(bloque.querySelectorAll('[data-kind="estimated"]')).toHaveLength(2);
  });

  it('un solo retorno con carga se escribe en singular', () => {
    render(
      <RetornosConCarga
        datos={datos({ retornos: { con_carga: 1, vacios: 0, por_resolver: 0 } })}
      />,
    );
    expect(screen.getByTestId('retornos-con-carga-viajes')).toHaveTextContent(
      '1 de tus viajes fue un retorno con carga',
    );
  });

  it('si nada vino de Booster Spot, no escribe esa línea', () => {
    render(<RetornosConCarga datos={datos({ km_evitados_spot: 0 })} />);
    expect(screen.queryByTestId('retornos-km-evitados-spot')).toBeNull();
  });

  it('sin retornos con carga, o sin respuesta, no dibuja nada', () => {
    const sinCarga = render(
      <RetornosConCarga
        datos={datos({ retornos: { con_carga: 0, vacios: 5, por_resolver: 0 }, km_evitados: 0 })}
      />,
    );
    expect(sinCarga.container).toBeEmptyDOMElement();
    const sinDatos = render(<RetornosConCarga datos={undefined} />);
    expect(sinDatos.container).toBeEmptyDOMElement();
  });
});
