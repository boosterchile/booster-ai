import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MoneyPair } from './money-pair.js';

// .specs/defectos-recorrido-2026-12-08 SC2: en pantalla angosta «Regla
// pendiente» se salía de su columna y tapaba el rótulo de la columna vecina.
describe('MoneyPair', () => {
  it('el rótulo deja pasar el distintivo a la línea siguiente y el distintivo no se parte', () => {
    render(
      <MoneyPair
        regla
        izquierda={{ label: 'Gasto diciembre', valor: null, detalle: null }}
        derecha={{ label: 'Huella diciembre', valor: '1,2 t', detalle: null }}
      />,
    );
    const distintivo = screen.getByText('regla pendiente');
    expect(distintivo).toHaveClass('whitespace-nowrap');
    const rotulo = distintivo.parentElement;
    expect(rotulo).toHaveClass('flex-wrap');
    expect(rotulo?.parentElement).toHaveClass('min-w-0');
  });

  it('con valor no muestra el distintivo', () => {
    render(
      <MoneyPair
        regla
        izquierda={null}
        derecha={{ label: 'Huella diciembre', valor: '1,2 t', detalle: 'medido' }}
      />,
    );
    expect(screen.queryByText('regla pendiente')).not.toBeInTheDocument();
    expect(screen.getByText('medido')).toBeInTheDocument();
  });

  it('sin regla y sin valor muestra la raya', () => {
    render(
      <MoneyPair
        regla={false}
        izquierda={{ label: 'Gasto diciembre', valor: null, detalle: null }}
        derecha={null}
      />,
    );
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByText('regla pendiente')).not.toBeInTheDocument();
  });
});
