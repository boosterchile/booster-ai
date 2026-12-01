import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ComoSeAsigna, formDesdeDetalle } from './cargas.js';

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

describe('ComoSeAsigna con «Pido ofertas» (ADR-095 §3, frente 6)', () => {
  const CON_PIDO: NonNullable<Props['formas']> = {
    ...FORMAS,
    formas: ['automatica', 'elijo_yo', 'pido_ofertas', 'directa'],
  };

  it('la ofrece, explica que no se pone precio y elegirla lo avisa', () => {
    const props = pintar({ formas: CON_PIDO });
    const pido = screen.getByRole('radio', { name: /Pido ofertas/ });
    expect(pido.closest('label')).toHaveTextContent(
      'No pones precio: cada transportista ofrece el suyo y tú eliges. Nadie ve la oferta de otro.',
    );
    fireEvent.click(pido);
    expect(props.onForma).toHaveBeenCalledWith('pido_ofertas');
  });

  it('marcada pide el plazo, a cuántos invitar y un precio máximo opcional', () => {
    const onPrecioMaximo = vi.fn();
    pintar({ formas: CON_PIDO, forma: 'pido_ofertas', onPrecioMaximo });
    expect(screen.getByLabelText('Plazo para elegir')).toBeInTheDocument();
    expect(screen.getByLabelText('A cuántos transportistas invitar')).toBeInTheDocument();
    const maximo = screen.getByLabelText(/Precio máximo/);
    expect(maximo).toHaveAttribute('placeholder', 'Sin máximo');
    expect(maximo).toHaveAccessibleDescription(/Opcional\. Es lo más que pagarías por el viaje/);
    fireEvent.change(maximo, { target: { value: '100.000' } });
    expect(onPrecioMaximo).toHaveBeenCalledWith('100.000');
  });

  it('muestra el error del máximo', () => {
    pintar({
      formas: CON_PIDO,
      forma: 'pido_ofertas',
      errorPrecioMaximo: 'Escribe el máximo en pesos, sin decimales, o déjalo vacío',
    });
    expect(screen.getByLabelText(/Precio máximo/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(/Escribe el máximo en pesos/)).toBeInTheDocument();
  });

  it('en «Elijo yo» no hay precio máximo; y si el api no ofrece la forma, la opción no existe', () => {
    pintar({ forma: 'elijo_yo' });
    expect(screen.queryByLabelText(/Precio máximo/)).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Pido ofertas/ })).not.toBeInTheDocument();
  });
});

describe('editar una carga «Pido ofertas»', () => {
  const detalle = {
    origin_address_raw: 'Miraflores 475, Coquimbo',
    origin_region_code: 'IV',
    destination_address_raw: 'Av. Balmaceda 1111, La Serena',
    destination_region_code: 'IV',
    cargo_type: 'carga_seca',
    cargo_weight_kg: 8000,
    pickup_window_start: '2026-12-05T12:00:00.000Z',
    pickup_window_end: '2026-12-05T16:00:00.000Z',
    proposed_price_clp: null,
  };

  it('el formulario conserva la forma y el máximo, y no trae precio', () => {
    const f = formDesdeDetalle({
      ...detalle,
      forma_asignacion: 'pido_ofertas',
      precio_maximo_clp: 100_000,
    } as never);
    expect(f).toMatchObject({
      asignacion_forma: 'pido_ofertas',
      asignacion_precio_maximo: '100000',
      proposed_price_clp: '',
    });
  });

  it('una carga de otra forma queda como siempre', () => {
    const f = formDesdeDetalle({ ...detalle, forma_asignacion: 'elijo_yo' } as never);
    expect(f).toMatchObject({ asignacion_forma: 'automatica', asignacion_precio_maximo: '' });
  });
});
