import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DatosGuia, DatosGuiaDespacho, textoDeGuia } from './DatosGuiaDespacho.js';

const completo: DatosGuia = {
  transportista: { rut: '76.412.880-3', razon_social: 'Transportes del Norte SpA' },
  conductor: { nombre: 'Rosa Tapia Morales', rut: '14.208.331-K' },
  patente: 'KZBB26',
  origen: { direccion: 'Miraflores 475', comuna: 'Coquimbo' },
  destino: { direccion: 'Av. Balmaceda 1111, La Serena', comuna: 'La Serena' },
  fecha_salida: '2026-11-24',
};

const writeText = vi.fn(async (_texto: string) => undefined);
beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(() => vi.restoreAllMocks());

describe('DatosGuiaDespacho', () => {
  it('muestra los siete datos con la referencia a la resolución', () => {
    render(<DatosGuiaDespacho datos={completo} />);
    expect(screen.getByText(/Resolución Exenta SII N.º 144 de 2026/)).toBeInTheDocument();
    expect(screen.getByTestId('guia-rut-transportista')).toHaveTextContent(
      '76.412.880-3 · Transportes del Norte SpA',
    );
    expect(screen.getByTestId('guia-nombre-conductor')).toHaveTextContent('Rosa Tapia Morales');
    expect(screen.getByTestId('guia-cedula-conductor')).toHaveTextContent('14.208.331-K');
    expect(screen.getByTestId('guia-patente')).toHaveTextContent('KZBB26');
    // La comuna se agrega solo si la dirección no la trae.
    expect(screen.getByTestId('guia-origen')).toHaveTextContent('Miraflores 475, Coquimbo');
    expect(screen.getByTestId('guia-destino')).toHaveTextContent('Av. Balmaceda 1111, La Serena');
    expect(screen.getByTestId('guia-destino')).not.toHaveTextContent('La Serena, La Serena');
    expect(screen.getByTestId('guia-fecha-salida')).toHaveTextContent('24 nov 2026');
  });

  it('copia un dato', async () => {
    render(<DatosGuiaDespacho datos={completo} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copiar cédula del conductor' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('14.208.331-K'));
    expect(
      await screen.findByRole('button', { name: 'Copiar cédula del conductor' }),
    ).toHaveTextContent('Copiado');
  });

  it('copia todos los datos, uno por línea', async () => {
    render(<DatosGuiaDespacho datos={completo} />);
    fireEvent.click(screen.getByTestId('copiar-todos-guia'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const texto = writeText.mock.calls[0]?.[0] ?? '';
    expect(texto.split('\n')).toHaveLength(7);
    expect(texto).toContain('Cédula del conductor: 14.208.331-K');
    expect(texto).toContain('Patente del camión: KZBB26');
  });

  it('sin conductor ni camión dice qué falta y no ofrece copiar eso', () => {
    render(<DatosGuiaDespacho datos={{ ...completo, conductor: null, patente: null }} />);
    expect(screen.getByTestId('guia-nombre-conductor')).toHaveTextContent(
      'El transportista todavía no asigna conductor.',
    );
    expect(screen.getByTestId('guia-patente')).toHaveTextContent(
      'El transportista todavía no asigna camión.',
    );
    expect(screen.queryByRole('button', { name: 'Copiar patente del camión' })).toBeNull();
    expect(textoDeGuia({ ...completo, conductor: null, patente: null }).split('\n')).toHaveLength(
      4,
    );
  });

  it('conductor sin cédula todavía: lo dice', () => {
    render(
      <DatosGuiaDespacho datos={{ ...completo, conductor: { nombre: 'Rosa Tapia', rut: null } }} />,
    );
    expect(screen.getByTestId('guia-cedula-conductor')).toHaveTextContent(
      'El conductor todavía no activa su cuenta.',
    );
  });

  it('si el portapapeles falla, lo explica', async () => {
    writeText.mockRejectedValueOnce(new Error('denegado'));
    render(<DatosGuiaDespacho datos={completo} />);
    fireEvent.click(screen.getByTestId('copiar-todos-guia'));
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos copiar');
  });
});
