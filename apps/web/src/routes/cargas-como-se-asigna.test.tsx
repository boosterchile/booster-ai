import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ComoSeAsigna } from './cargas.js';

/**
 * «Cómo se asigna» con la forma «Directa» (ADR-095 §1 y decisión 5;
 * `.specs/asignacion-el-generador-elige`, frente 5).
 */
type Props = ComponentProps<typeof ComoSeAsigna>;

const FORMAS: NonNullable<Props['formas']> = {
  modalidad: 'programada',
  formas: ['automatica', 'elijo_yo', 'directa'],
  por_defecto: 'elijo_yo',
  plazo_por_defecto_minutos: 24 * 60,
  invitados_por_defecto: 5,
  si_no_acepta: { formas: ['automatica', 'elijo_yo'], por_defecto: 'elijo_yo' },
};
const CONOCIDOS = [
  { empresa_id: 'emp-a', nombre: 'Transportes del Norte', viajes_entregados: 4 },
  { empresa_id: 'emp-b', nombre: 'Fletes Sur', viajes_entregados: 1 },
];

function pintar(parcial: Partial<Props> = {}) {
  const props: Props = {
    formas: FORMAS,
    forma: 'automatica',
    plazoMinutos: '',
    invitados: '',
    onForma: vi.fn(),
    onPlazo: vi.fn(),
    onInvitados: vi.fn(),
    conocidos: CONOCIDOS,
    transportista: '',
    siNoAcepta: '',
    onTransportista: vi.fn(),
    onSiNoAcepta: vi.fn(),
    ...parcial,
  };
  render(<ComoSeAsigna {...props} />);
  return props;
}

describe('ComoSeAsigna con «Directa»', () => {
  it('ofrece las tres formas y elegir «Directa» lo avisa', () => {
    const props = pintar();
    expect(screen.getByRole('radio', { name: /Automática/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Elijo yo/ })).toBeInTheDocument();
    const directa = screen.getByRole('radio', { name: /Directa/ });
    expect(directa).toBeEnabled();
    expect(screen.queryByTestId('asignacion-directa')).not.toBeInTheDocument();
    fireEvent.click(directa);
    expect(props.onForma).toHaveBeenCalledWith('directa');
  });

  it('con «Directa» marcada pide a quién invitar, el plazo y a qué forma pasa', () => {
    const props = pintar({ forma: 'directa' });
    const quien = screen.getByLabelText(/A quién invitas/);
    expect(quien).toHaveTextContent('Transportes del Norte · 4 viajes entregados');
    expect(quien).toHaveTextContent('Fletes Sur · 1 viaje entregado');
    fireEvent.change(quien, { target: { value: 'emp-b' } });
    expect(props.onTransportista).toHaveBeenCalledWith('emp-b');

    expect(screen.getByLabelText('Plazo para responder')).toHaveTextContent(
      'Por defecto: 24 horas',
    );
    const siguiente = screen.getByLabelText('Si no acepta, la carga pasa a');
    expect(siguiente).toHaveTextContent('Por defecto: Elijo yo');
    fireEvent.change(siguiente, { target: { value: 'automatica' } });
    expect(props.onSiNoAcepta).toHaveBeenCalledWith('automatica');
    // Los invitados son de «Elijo yo»: acá no aparecen.
    expect(screen.queryByLabelText('A cuántos transportistas invitar')).not.toBeInTheDocument();
  });

  it('muestra el error cuando falta elegir al transportista', () => {
    pintar({ forma: 'directa', errorTransportista: 'Elige a qué transportista invitas' });
    expect(screen.getByLabelText(/A quién invitas/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Elige a qué transportista invitas')).toBeInTheDocument();
  });

  it('sin transportistas conocidos, «Directa» queda deshabilitada y dice por qué', () => {
    pintar({ conocidos: [] });
    expect(screen.getByRole('radio', { name: /Directa/ })).toBeDisabled();
    expect(
      screen.getByText('Todavía no tienes transportistas con viajes entregados para invitar.'),
    ).toBeInTheDocument();
  });

  it('con el retiro encima solo se puede pasar a la automática y el plazo es la mitad del tiempo', () => {
    pintar({
      forma: 'directa',
      formas: {
        ...FORMAS,
        modalidad: 'inmediata',
        formas: ['automatica', 'directa'],
        por_defecto: 'automatica',
        plazo_por_defecto_minutos: null,
        si_no_acepta: { formas: ['automatica'], por_defecto: 'automatica' },
      },
    });
    expect(screen.getByLabelText('Plazo para responder')).toHaveTextContent(
      'Por defecto: la mitad del tiempo hasta el retiro',
    );
    const siguiente = screen.getByLabelText('Si no acepta, la carga pasa a');
    expect(siguiente).toHaveTextContent('Por defecto: Automática');
    expect(siguiente.querySelectorAll('option')).toHaveLength(2);
  });

  it('si el api no ofrece «Directa», la opción no existe', () => {
    pintar({ formas: { ...FORMAS, formas: ['automatica', 'elijo_yo'] } });
    expect(screen.queryByRole('radio', { name: /Directa/ })).not.toBeInTheDocument();
  });
});
