import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../../lib/api-client.js';
import { ElegirTransportista, type PostulanteDto } from './ElegirTransportista.js';

function postulante(parcial: Partial<PostulanteDto>): PostulanteDto {
  return {
    oferta_id: 'off-a',
    empresa_id: 'emp-a',
    empresa_nombre: 'Transportes del Norte',
    orden: 1,
    viajes_en_booster: 12,
    desistimientos_tardios: 0,
    retorno_con_carga: true,
    anticipo_huella: {
      presentacion: 'medido_teltonika',
      frase: 'La distancia de este viaje se mide con el equipo del camión.',
    },
    postulado_en: '2026-12-01T12:00:00Z',
    ...parcial,
  };
}

function mockPostulantes(postulantes: PostulanteDto[]) {
  return vi.spyOn(api, 'get').mockResolvedValue({
    estado: 'esperando_eleccion',
    forma_asignacion: 'elijo_yo',
    plazo_eleccion_hasta: '2026-12-02T18:00:00.000Z',
    postulantes,
  });
}

function renderPanel(puedeElegir = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ElegirTransportista tripId="trip-1" puedeElegir={puedeElegir} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ElegirTransportista', () => {
  it('sin postulantes lo dice, con el plazo', async () => {
    mockPostulantes([]);
    renderPanel();
    expect(await screen.findByText(/Todavía nadie postuló/)).toHaveTextContent(
      'Puedes elegir hasta el miércoles, 2 de diciembre, 15:00.',
    );
    expect(screen.queryByTestId('postulante')).not.toBeInTheDocument();
  });

  it('muestra a cada postulante con lo que sirve para decidir, sin precio ni puntaje', async () => {
    mockPostulantes([
      postulante({}),
      postulante({
        oferta_id: 'off-b',
        empresa_nombre: 'Fletes Elqui',
        orden: 2,
        viajes_en_booster: 0,
        desistimientos_tardios: 2,
        retorno_con_carga: null,
        anticipo_huella: null,
      }),
    ]);
    renderPanel();
    const filas = await screen.findAllByTestId('postulante');
    expect(filas).toHaveLength(2);
    const primera = within(filas[0] as HTMLElement);
    expect(primera.getByText('Transportes del Norte')).toBeInTheDocument();
    expect(primera.getByText('12 viajes entregados en Booster')).toBeInTheDocument();
    expect(primera.getByText(/Sin desistimientos tardíos/)).toBeInTheDocument();
    expect(primera.getByText(/Retorno con carga/)).toBeInTheDocument();
    expect(primera.getByText(/se mide con el equipo del camión/)).toBeInTheDocument();
    const segunda = within(filas[1] as HTMLElement);
    expect(segunda.getByText('Sin viajes entregados en Booster todavía')).toBeInTheDocument();
    expect(
      segunda.getByText('2 desistimientos tardíos en los últimos 90 días'),
    ).toBeInTheDocument();
    expect(segunda.queryByText(/Retorno con carga/)).not.toBeInTheDocument();
    expect(screen.getByTestId('elegir-transportista')).not.toHaveTextContent(/\$|puntaje/i);
    expect(screen.getByText(/2 transportistas postularon/)).toBeInTheDocument();
  });

  it('elegir pide confirmar y después llama a la ruta con la oferta', async () => {
    mockPostulantes([postulante({})]);
    const post = vi.spyOn(api, 'post').mockResolvedValueOnce({ assignment: { id: 'asg-1' } });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Elegir a Transportes del Norte' }));
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByText(/el viaje queda asignado a Transportes del Norte/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sí, elegir' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/trip-requests-v2/trip-1/elegir', { oferta_id: 'off-a' }),
    );
  });

  it('si el postulante retiró su postulación, lo explica', async () => {
    mockPostulantes([postulante({})]);
    vi.spyOn(api, 'post').mockRejectedValueOnce(new ApiError(409, 'postulacion_no_encontrada', {}));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Elegir a Transportes del Norte' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sí, elegir' }));
    expect(await screen.findByText(/retiró su postulación/)).toBeInTheDocument();
  });

  it('quien no puede publicar ve a los postulantes pero no puede elegir', async () => {
    mockPostulantes([postulante({})]);
    renderPanel(false);
    await screen.findByTestId('postulante');
    expect(screen.queryByRole('button', { name: /Elegir/ })).not.toBeInTheDocument();
  });
});

describe('ElegirTransportista en «Pido ofertas» (ADR-095 §3)', () => {
  const ofertas = [
    postulante({ oferta_id: 'off-a', empresa_nombre: 'Transportes A', precio_viaje_clp: 100_000 }),
    postulante({
      oferta_id: 'off-b',
      empresa_id: 'emp-b',
      empresa_nombre: 'Transportes B',
      orden: 2,
      precio_viaje_clp: 95_000,
    }),
  ];
  const conOfertas = (postulantes: PostulanteDto[]) =>
    vi.spyOn(api, 'get').mockResolvedValue({
      estado: 'esperando_eleccion',
      forma_asignacion: 'pido_ofertas',
      plazo_eleccion_hasta: '2026-12-02T18:00:00.000Z',
      postulantes,
    });
  const nombres = () =>
    screen
      .getAllByTestId('postulante')
      .map((li) => within(li).getByText(/^Transportes /).textContent);

  it('sin ofertas lo dice', async () => {
    conOfertas([]);
    renderPanel();
    expect(await screen.findByText(/Todavía no llegan ofertas/)).toBeInTheDocument();
  });

  it('muestra el precio del viaje de cada oferta, en el orden del matching', async () => {
    conOfertas(ofertas);
    renderPanel();
    await screen.findAllByTestId('postulante');
    expect(nombres()).toEqual(['Transportes A', 'Transportes B']);
    const precios = screen.getAllByTestId('postulante-precio');
    expect(precios[0]).toHaveTextContent('$ 100.000 precio del viaje, sin IVA');
    expect(precios[1]).toHaveTextContent('$ 95.000');
    expect(screen.getByText(/2 transportistas hicieron su oferta/)).toHaveTextContent(
      'lo que pagas por el viaje, sin IVA',
    );
  });

  it('se puede ordenar por precio y volver al orden del matching', async () => {
    conOfertas(ofertas);
    renderPanel();
    const orden = await screen.findByRole('checkbox', { name: /Ordenar por precio/ });
    fireEvent.click(orden);
    expect(nombres()).toEqual(['Transportes B', 'Transportes A']);
    fireEvent.click(orden);
    expect(nombres()).toEqual(['Transportes A', 'Transportes B']);
  });

  it('con una sola oferta no ofrece ordenar', async () => {
    conOfertas(ofertas.slice(0, 1));
    renderPanel();
    await screen.findAllByTestId('postulante');
    expect(screen.queryByRole('checkbox', { name: /Ordenar por precio/ })).not.toBeInTheDocument();
  });

  it('la confirmación dice por cuánto queda asignado', async () => {
    conOfertas(ofertas);
    const post = vi.spyOn(api, 'post').mockResolvedValueOnce({});
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Elegir a Transportes B' }));
    expect(
      screen.getByText(/queda asignado a Transportes B por \$ 95\.000 más IVA/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sí, elegir' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/trip-requests-v2/trip-1/elegir', { oferta_id: 'off-b' }),
    );
  });

  it('en «Elijo yo» no hay precio por postulante ni orden por precio', async () => {
    mockPostulantes([postulante({}), postulante({ oferta_id: 'off-b', orden: 2 })]);
    renderPanel();
    await screen.findAllByTestId('postulante');
    expect(screen.queryByTestId('postulante-precio')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Ordenar por precio/ })).not.toBeInTheDocument();
  });
});
