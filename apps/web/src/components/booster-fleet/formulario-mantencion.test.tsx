import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api-client.js';
import { FormularioMantencion, enteroEscrito } from './formulario-mantencion.js';

afterEach(() => vi.restoreAllMocks());

describe('enteroEscrito', () => {
  it.each([
    ['', undefined],
    ['  ', undefined],
    ['120000', 120_000],
    ['120.000', 120_000],
    ['1.250.000', 1_250_000],
    ['120 000', 120_000],
    [' 250 ', 250],
    ['120 mil', null],
    ['12.5', null],
    ['12,5', null],
    ['1.0000', null],
    ['-5', null],
  ])('«%s» → %s', (texto, valor) => {
    expect(enteroEscrito(texto)).toBe(valor);
  });
});

describe('FormularioMantencion', () => {
  const montar = async (km: string, horas: string) => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ mantencion: {} });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <FormularioMantencion
          vehiculos={[{ vehiculo_id: '22222222-2222-4222-8222-222222222222', patente: 'AAAA11' }]}
          onProgramada={() => undefined}
        />
      </QueryClientProvider>,
    );
    await user.type(screen.getByLabelText('Qué hay que hacer'), 'Aceite');
    await user.type(screen.getByLabelText('Kilometraje objetivo (opcional)'), km);
    await user.type(screen.getByLabelText('Horas de motor desde hoy (opcional)'), horas);
    await user.click(screen.getByRole('button', { name: 'Guardar mantención' }));
    return post;
  };

  it('entiende los miles con punto', async () => {
    const post = await montar('120.000', '1.000');
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      kilometraje_objetivo: 120_000,
      horas_motor_objetivo: 1_000,
    });
  });

  it('lo que no es un número entero no se envía y se explica', async () => {
    const post = await montar('120 mil', '250');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Escribe el kilometraje y las horas solo con números enteros.',
    );
    expect(post).not.toHaveBeenCalled();
  });
});
