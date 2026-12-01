import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../../lib/api-client.js';
import { DesistirDelViaje } from './DesistirDelViaje.js';
import { MisDesistimientos } from './MisDesistimientos.js';
import { NoSePresento } from './NoSePresento.js';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('../../lib/empresa-activa.js', () => ({
  useEmpresaScope: () => ({ key: (...partes: unknown[]) => ['emp-t', ...partes] }),
}));

function conCliente(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const enHoras = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DesistirDelViaje', () => {
  const abrir = (inicio: string) => {
    conCliente(
      <DesistirDelViaje assignmentId="asg-1" trackingCode="BOO-DES001" inicioVentana={inicio} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Desistir de este viaje' }));
  };

  it('no pide nada al api hasta confirmar, y antes dice lo que implica a tiempo', () => {
    const post = vi.spyOn(api, 'post');
    abrir(enHoras(48));
    expect(screen.getByTestId('desistir-implica')).toHaveTextContent(
      'Faltan más de 2 horas para el retiro: desistir ahora no tiene consecuencia',
    );
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
    expect(screen.queryByTestId('desistir-del-viaje')).not.toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('a menos de 2 horas avisa que cuenta como tardío y qué pasa con el segundo y el tercero', () => {
    abrir(enHoras(1));
    expect(screen.getByTestId('desistir-implica')).toHaveTextContent(
      /cuenta como tardío.*por 7 días.*por 30/,
    );
  });

  it('desiste sin causa: envía un cuerpo vacío y muestra la consecuencia', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      desistimiento: {
        id: 'des-1',
        tracking_code: 'BOO-DES001',
        tardio: false,
        motivo_tardio: null,
        causa: null,
        cuenta: false,
      },
      suspension: { hasta: null, en_revision: false, puntos: 0 },
      reemplazo_ofertado_a: 2,
    });
    abrir(enHoras(48));
    fireEvent.click(screen.getByRole('button', { name: 'Sí, desistir' }));
    const registrado = await screen.findByTestId('desistimiento-registrado');
    expect(post).toHaveBeenCalledWith('/assignments/asg-1/desistir', {});
    expect(registrado).toHaveTextContent('Desististe del viaje BOO-DES001.');
    expect(registrado).toHaveTextContent('Desististe a tiempo: no tiene consecuencia');
    expect(registrado).toHaveTextContent('La carga ya volvió a buscar transportista.');
    expect(screen.getByRole('link', { name: 'Ir a mis viajes' })).toHaveAttribute(
      'href',
      '/app/viajes',
    );
  });

  it('con causa la envía con su detalle y avisa del plazo del respaldo', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      desistimiento: {
        id: 'des-1',
        tracking_code: 'BOO-DES001',
        tardio: true,
        motivo_tardio: 'menos_de_2_horas',
        causa: 'corte_de_ruta',
        cuenta: false,
      },
      suspension: { hasta: null, en_revision: false, puntos: 0 },
      reemplazo_ofertado_a: 0,
    });
    abrir(enHoras(1));
    fireEvent.change(screen.getByLabelText('¿Tienes una causa justificada?'), {
      target: { value: 'corte_de_ruta' },
    });
    expect(screen.getByText(/Tienes 24 horas para subir el respaldo/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Qué pasó (opcional)'), {
      target: { value: ' Ruta 5 cortada ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sí, desistir' }));
    expect(await screen.findByTestId('desistimiento-registrado')).toHaveTextContent(
      'no cuenta mientras Booster revisa tu respaldo',
    );
    expect(post).toHaveBeenCalledWith('/assignments/asg-1/desistir', {
      causa: 'corte_de_ruta',
      causa_detalle: 'Ruta 5 cortada',
    });
  });

  it('si el viaje ya fue retirado lo dice y deja el panel abierto', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(409, 'not_desistible', null));
    abrir(enHoras(48));
    fireEvent.click(screen.getByRole('button', { name: 'Sí, desistir' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Este viaje ya no se puede desistir',
    );
    expect(screen.getByTestId('desistir-del-viaje')).toBeInTheDocument();
  });
});

describe('MisDesistimientos', () => {
  const fila = (parcial: Record<string, unknown>) => ({
    id: 'des-1',
    tracking_code: 'BOO-DES001',
    origen: 'Coquimbo',
    destino: 'La Serena',
    desistido_en: '2026-12-01T13:00:00.000Z',
    tardio: true,
    no_presentacion: false,
    causa: 'corte_de_ruta',
    tiene_respaldo: false,
    resolucion: 'pendiente',
    puede_subir_respaldo: true,
    ...parcial,
  });

  it('sin desistimientos ni suspensión no ocupa lugar', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      suspension: { hasta: null, en_revision: false, puntos: 0 },
      desistimientos: [],
    });
    const { container } = conCliente(<MisDesistimientos />);
    await waitFor(() => expect(get).toHaveBeenCalledWith('/assignments/desistimientos'));
    expect(container).toBeEmptyDOMElement();
  });

  it('una respuesta con otra forma tampoco rompe la página', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ assignments: [] });
    const { container } = conCliente(<MisDesistimientos />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('muestra la suspensión con su fecha y cada desistimiento con su estado', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      suspension: { hasta: '2026-12-08T15:00:00.000Z', en_revision: false, puntos: 2 },
      desistimientos: [
        fila({}),
        fila({ id: 'des-2', causa: null, resolucion: null, puede_subir_respaldo: false }),
      ],
    });
    conCliente(<MisDesistimientos />);
    expect(await screen.findByTestId('empresa-suspendida')).toHaveTextContent(
      /Tu empresa no recibe cargas de Booster Spot hasta el 8 de diciembre(,| a las) 12:00/,
    );
    const filas = screen.getAllByTestId('desistimiento');
    expect(filas).toHaveLength(2);
    expect(filas[0]).toHaveTextContent('BOO-DES001 · Coquimbo → La Serena');
    expect(filas[0]).toHaveTextContent('Corte de ruta');
    expect(filas[0]).toHaveTextContent('Falta subir el respaldo');
    expect(filas[1]).toHaveTextContent('Tardío, sin causa declarada: cuenta.');
    // Solo el que tiene causa pendiente y plazo abierto admite respaldo.
    expect(screen.getAllByLabelText(/Subir el respaldo/)).toHaveLength(1);
  });

  it('sube la foto del respaldo como formulario', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      suspension: { hasta: null, en_revision: false, puntos: 0 },
      desistimientos: [fila({})],
    });
    const postForm = vi.spyOn(api, 'postForm').mockResolvedValue({ ok: true });
    conCliente(<MisDesistimientos />);
    const input = await screen.findByLabelText(/Subir el respaldo/);
    const foto = new File([new Uint8Array([1, 2, 3])], 'parte.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [foto] } });
    await waitFor(() => expect(postForm).toHaveBeenCalled());
    const [ruta, form] = postForm.mock.calls[0] ?? [];
    expect(ruta).toBe('/assignments/desistimientos/des-1/evidencia');
    expect((form as FormData).get('file')).toBe(foto);
  });

  it('fuera de plazo lo dice', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      suspension: { hasta: null, en_revision: false, puntos: 0 },
      desistimientos: [fila({})],
    });
    vi.spyOn(api, 'postForm').mockRejectedValue(new ApiError(409, 'fuera_de_plazo', null));
    conCliente(<MisDesistimientos />);
    const input = await screen.findByLabelText(/Subir el respaldo/);
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'parte.png', { type: 'image/png' })] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Ya pasaron las 24 horas para subir el respaldo.',
    );
  });
});

describe('NoSePresento', () => {
  it('pide confirmar antes de declarar, y nombra al transportista', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({});
    conCliente(<NoSePresento tripId="trip-1" transportista="Transportes Uno" />);
    fireEvent.click(screen.getByRole('button', { name: 'El transportista no se presentó' }));
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByText(/Vas a declarar que Transportes Uno no se presentó/)).toHaveTextContent(
      'le cuenta como dos desistimientos tardíos',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sí, no se presentó' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/trip-requests-v2/trip-1/no-presentacion', {}),
    );
  });

  it('volver no declara nada', () => {
    const post = vi.spyOn(api, 'post');
    conCliente(<NoSePresento tripId="trip-1" transportista={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'El transportista no se presentó' }));
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
    expect(screen.queryByRole('button', { name: 'Sí, no se presentó' })).not.toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('si la carga ya cambió de estado lo dice', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(409, 'not_declarable', null));
    conCliente(<NoSePresento tripId="trip-1" transportista={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'El transportista no se presentó' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sí, no se presentó' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Esta carga ya no admite declararlo',
    );
  });
});
