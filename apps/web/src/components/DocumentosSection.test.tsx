import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Sección de documentos de la ficha (`.specs/archivo-documentos-flota`): un
 * archivo guardado se descarga por el API; un enlace externo se abre como
 * antes; al agregar un documento se puede adjuntar el archivo.
 */
const get = vi.fn();
const getBlob = vi.fn();
const post = vi.fn();
const postForm = vi.fn();
const borrar = vi.fn();
vi.mock('../lib/api-client.js', async () => {
  const actual =
    await vi.importActual<typeof import('../lib/api-client.js')>('../lib/api-client.js');
  return { ...actual, api: { ...actual.api, get, getBlob, post, postForm, delete: borrar } };
});

const { DocumentosSection } = await import('./DocumentosSection.js');

const CAMION = '11111111-1111-4111-8111-111111111111';

function montar(canWrite = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <DocumentosSection entityType="vehiculo" entityId={CAMION} canWrite={canWrite} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const f of [get, getBlob, post, postForm, borrar]) {
    f.mockReset();
  }
  get.mockResolvedValue({
    documentos: [
      {
        id: 'doc-subido',
        tipo: 'permiso_circulacion',
        archivo_url: null,
        archivo_subido: { nombre: 'permiso.xlsx' },
        fecha_emision: null,
        fecha_vencimiento: '2028-03-31',
        estado: 'vigente',
        notas: null,
      },
      {
        id: 'doc-enlace',
        tipo: 'soap',
        archivo_url: 'https://drive.example/soap',
        archivo_subido: null,
        fecha_emision: null,
        fecha_vencimiento: '2028-01-31',
        estado: 'vigente',
        notas: null,
      },
    ],
  });
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
  globalThis.URL.revokeObjectURL = vi.fn();
});

describe('DocumentosSection', () => {
  it('descarga el archivo guardado por el API, con su nombre', async () => {
    getBlob.mockResolvedValue(new Blob(['hoja']));
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    montar();
    await userEvent.click(await screen.findByRole('button', { name: 'Descargar permiso.xlsx' }));
    await waitFor(() => expect(clic).toHaveBeenCalled());
    expect(getBlob).toHaveBeenCalledWith('/documentos/vehiculo-doc/doc-subido/archivo');
    expect((clic.mock.contexts[0] as HTMLAnchorElement).download).toBe('permiso.xlsx');
    clic.mockRestore();
  });

  it('un enlace externo se sigue abriendo como enlace', async () => {
    montar();
    expect(await screen.findByRole('link', { name: 'Ver archivo →' })).toHaveAttribute(
      'href',
      'https://drive.example/soap',
    );
    expect(screen.getAllByTestId('documento-descargar-archivo')).toHaveLength(1);
  });

  it('si la descarga falla, lo dice', async () => {
    getBlob.mockRejectedValue(new Error('404'));
    montar();
    await userEvent.click(await screen.findByRole('button', { name: 'Descargar permiso.xlsx' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo descargar el archivo');
  });

  it('al agregar un documento sube el archivo elegido', async () => {
    post.mockResolvedValue({ documento: { id: 'nuevo' } });
    postForm.mockResolvedValue({ documento: { id: 'nuevo' } });
    montar();
    await userEvent.click(await screen.findByRole('button', { name: /Agregar documento/ }));
    await userEvent.upload(
      screen.getByTestId('selector-archivo-input'),
      new File(['%PDF'], 'revision.pdf'),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Guardar documento' }));
    await waitFor(() => expect(postForm).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith(
      `/documentos/vehiculo/${CAMION}`,
      expect.objectContaining({ tipo: 'revision_tecnica' }),
    );
    expect(postForm.mock.calls[0]?.[0]).toBe('/documentos/vehiculo-doc/nuevo/archivo');
  });

  it('sin permiso de escritura no ofrece agregar', async () => {
    montar(false);
    await screen.findByRole('button', { name: 'Descargar permiso.xlsx' });
    expect(screen.queryByRole('button', { name: /Agregar documento/ })).not.toBeInTheDocument();
  });
});
