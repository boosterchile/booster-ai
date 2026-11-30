import type { MensajeCorto } from '@booster-ai/shared-schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api-client.js';
import { MensajesCortosConductor, textoParaVoz } from './MensajesCortosConductor.js';

const mensaje = (over: Partial<MensajeCorto> = {}): MensajeCorto => ({
  id: 'm1',
  remitente: 'destinatario',
  codigo: 'porton_trasero',
  hora: null,
  texto: 'Recibo por el portón de atrás.',
  creado_en: '2026-11-24T18:12:00.000Z',
  leido_en: null,
  ...over,
});

function montar(mensajes: MensajeCorto[]) {
  vi.spyOn(api, 'get').mockResolvedValue({ mensajes });
  const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
  const voz = {
    play: vi.fn(),
    stop: vi.fn(),
    getState: () => 'idle' as const,
    subscribe: () => () => undefined,
  };
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const vista = render(
    <QueryClientProvider client={cliente}>
      <MensajesCortosConductor assignmentId="a1" voz={voz} />
    </QueryClientProvider>,
  );
  return { voz, post, cliente, ...vista };
}

afterEach(() => vi.restoreAllMocks());

describe('MensajesCortosConductor', () => {
  it('sin mensajes no ocupa lugar', async () => {
    const { container } = montar([]);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('un mensaje nuevo se lee por audio una vez, queda escrito y se marca leído', async () => {
    const { voz, post, cliente } = montar([mensaje()]);
    const item = await screen.findByTestId('mensaje-corto');
    expect(item).toHaveTextContent('Recibo por el portón de atrás.');
    expect(item).toHaveTextContent('Quien recibe · 15:12');
    await waitFor(() => expect(voz.play).toHaveBeenCalledTimes(1));
    expect(voz.play).toHaveBeenCalledWith(
      'Mensaje de quien recibe: Recibo por el portón de atrás.',
    );
    expect(post).toHaveBeenCalledWith('/assignments/a1/mensajes-cortos/leidos', { ids: ['m1'] });

    // Un sondeo que todavía lo trae sin leer no lo repite.
    await cliente.refetchQueries();
    expect(voz.play).toHaveBeenCalledTimes(1);
  });

  it('un mensaje ya leído queda escrito y no se vuelve a decir; «Repetir» lo dice', async () => {
    const { voz, post } = montar([
      mensaje({ leido_en: '2026-11-24T18:13:00.000Z', remitente: 'generador' }),
    ]);
    const item = await screen.findByTestId('mensaje-corto');
    expect(item).toHaveTextContent('Quien envía la carga');
    expect(voz.play).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Repetir/ }));
    expect(voz.play).toHaveBeenCalledWith(
      'Mensaje de quien envía la carga: Recibo por el portón de atrás.',
    );
  });

  it('varios nuevos se dicen en una locución, del más viejo al más nuevo', async () => {
    const { voz, post } = montar([
      mensaje({ id: 'm2', texto: 'Pregunta por mí al llegar.', codigo: 'preguntar_al_llegar' }),
      mensaje({ id: 'm1' }),
    ]);
    await waitFor(() => expect(voz.play).toHaveBeenCalledTimes(1));
    expect(voz.play.mock.calls[0]?.[0]).toBe(
      'Mensaje de quien recibe: Recibo por el portón de atrás. Mensaje de quien recibe: Pregunta por mí al llegar.',
    );
    expect(post).toHaveBeenCalledWith('/assignments/a1/mensajes-cortos/leidos', {
      ids: ['m2', 'm1'],
    });
  });
});

describe('textoParaVoz', () => {
  it('sin mensajes no dice nada', () => {
    expect(textoParaVoz([])).toBe('');
  });
});
