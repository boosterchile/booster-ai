import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api-client.js';

/**
 * `.specs/informe-recorrido-descargable`, criterio 13: el bloque «Recorrido»
 * de la ficha de un camión en «Flota».
 */
const get = vi.fn();
const getBlob = vi.fn();
vi.mock('../../lib/api-client.js', async (original) => ({
  ...(await original<typeof import('../../lib/api-client.js')>()),
  api: {
    get: (ruta: string) => get(ruta),
    getBlob: (ruta: string) => getBlob(ruta),
  },
}));
const entregarAlNavegador = vi.fn();
vi.mock('../../lib/subir-documento.js', () => ({
  entregarAlNavegador: (blob: Blob, nombre: string) => entregarAlNavegador(blob, nombre),
}));
const me = vi.hoisted(() => ({ rol: 'administrador' as string | null, cargando: false }));
vi.mock('../../hooks/use-me.js', () => ({
  useMe: () => ({
    data: me.cargando ? undefined : { user: { rol_personal_booster: me.rol } },
  }),
}));

const { BloqueRecorrido } = await import('./FlotaPlataforma.js');

const VEHICULO = '22222222-2222-4222-8222-222222222222';
const RUTA_INFORME = `/admin/plataforma/flota/${VEHICULO}/informe-recorrido`;
const RUTA_DESCARGAS = `/admin/plataforma/flota/${VEHICULO}/descargas-recorrido`;
const DESCARGA = {
  id: 'd-1',
  usuario_nombre: 'Ana Pérez',
  usuario_email: 'ana@boosterchile.invalid',
  desde: '2026-09-09T03:00:00.000Z',
  hasta: '2026-09-10T03:00:00.000Z',
  puntos: 2819,
  creado_en: '2026-12-18T15:00:00.000Z',
};

function montar() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <BloqueRecorrido vehiculoId={VEHICULO} patente="KZXB64" />
    </QueryClientProvider>,
  );
}

function ponerRango(desde: string, hasta: string) {
  fireEvent.change(screen.getByLabelText('Desde'), { target: { value: desde } });
  fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: hasta } });
}

beforeEach(() => {
  vi.clearAllMocks();
  me.rol = 'administrador';
  me.cargando = false;
  get.mockResolvedValue({ descargas: [] });
});

describe('bloque «Recorrido» de la ficha de Flota', () => {
  it('con el rol que descarga: pide la ruta del panel con el rango y entrega el archivo', async () => {
    const pdf = new Blob(['%PDF-'], { type: 'application/pdf' });
    getBlob.mockResolvedValue(pdf);
    montar();
    ponerRango('2026-09-09T00:00', '2026-09-10T00:00');
    fireEvent.click(screen.getByTestId('descargar-informe-recorrido'));

    await waitFor(() => expect(entregarAlNavegador).toHaveBeenCalledTimes(1));
    const desdeIso = new Date('2026-09-09T00:00').toISOString();
    const hastaIso = new Date('2026-09-10T00:00').toISOString();
    expect(getBlob).toHaveBeenCalledWith(
      `${RUTA_INFORME}?desde=${encodeURIComponent(desdeIso)}&hasta=${encodeURIComponent(hastaIso)}`,
    );
    const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(
      new Date(desdeIso),
    );
    expect(entregarAlNavegador).toHaveBeenCalledWith(pdf, `informe-recorrido-KZXB64-${dia}.pdf`);
    // Tras descargar, la lista de descargas se vuelve a pedir.
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(get).toHaveBeenLastCalledWith(RUTA_DESCARGAS);
  });

  it('abre con los últimos 7 días y el botón activo', () => {
    montar();
    const desde = (screen.getByLabelText('Desde') as HTMLInputElement).value;
    const hasta = (screen.getByLabelText('Hasta') as HTMLInputElement).value;
    const dias = (new Date(hasta).getTime() - new Date(desde).getTime()) / (24 * 60 * 60 * 1000);
    expect(dias).toBeCloseTo(7, 1);
    expect(screen.getByTestId('descargar-informe-recorrido')).toBeEnabled();
  });

  it('con un rango sobre el máximo el botón está desactivado y la frase lo explica', () => {
    montar();
    ponerRango('2026-09-01T00:00', '2026-09-09T00:00');
    expect(screen.getByTestId('descargar-informe-recorrido')).toBeDisabled();
    expect(screen.getByTestId('aviso-rango-informe')).toHaveTextContent(
      'El informe cubre hasta 7 días. Acorta el rango para descargarlo.',
    );
    fireEvent.click(screen.getByTestId('descargar-informe-recorrido'));
    expect(getBlob).not.toHaveBeenCalled();
  });

  it.each(['operaciones', null])('con rol %s muestra la frase y no el botón', (rol) => {
    me.rol = rol;
    montar();
    expect(screen.getByTestId('sin-permiso-informe')).toHaveTextContent(
      'Tu rol no permite descargar el informe de recorrido.',
    );
    expect(screen.queryByTestId('descargar-informe-recorrido')).toBeNull();
    expect(screen.queryByLabelText('Desde')).toBeNull();
  });

  it('mientras no se sabe el rol, no muestra ni el botón ni la frase', () => {
    me.cargando = true;
    montar();
    expect(screen.queryByTestId('sin-permiso-informe')).toBeNull();
    expect(screen.queryByTestId('descargar-informe-recorrido')).toBeNull();
  });

  it('lista las últimas descargas con quién y cuándo, también sin el rol', async () => {
    me.rol = 'operaciones';
    get.mockResolvedValue({ descargas: [DESCARGA] });
    montar();
    const lista = await screen.findByTestId('descargas-recorrido');
    expect(get).toHaveBeenCalledWith(RUTA_DESCARGAS);
    expect(lista).toHaveTextContent('Ana Pérez');
    expect(lista).toHaveTextContent('18-12-2026');
    expect(lista).toHaveTextContent('Del 09-09-2026');
  });

  it('sin descargas lo dice', async () => {
    montar();
    expect(await screen.findByText('Nadie ha descargado este informe todavía.')).toBeVisible();
  });

  it('si el api responde que falta el permiso, muestra esa frase', async () => {
    getBlob.mockRejectedValue(new ApiError(403, 'permiso_requerido', null));
    montar();
    fireEvent.click(screen.getByTestId('descargar-informe-recorrido'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Tu rol no permite descargar el informe de recorrido.',
    );
    expect(entregarAlNavegador).not.toHaveBeenCalled();
  });

  it('si la descarga falla, lo dice y no entrega nada', async () => {
    getBlob.mockRejectedValue(new ApiError(500, undefined, null));
    montar();
    fireEvent.click(screen.getByTestId('descargar-informe-recorrido'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No se pudo descargar el informe. Inténtalo de nuevo.',
    );
    expect(entregarAlNavegador).not.toHaveBeenCalled();
  });
});
