import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  RecognitionState,
  RecognizedCommand,
  VoiceCommandController,
} from '../../services/voice-commands.js';
import { emitirWakeWord } from '../../services/wake-word-bus.js';
import { VozConductor } from './VozConductor.js';

function crearReconocedor(inicial: RecognitionState = 'idle') {
  let estado = inicial;
  const alEstado = new Set<(s: RecognitionState) => void>();
  const alComando = new Set<(c: RecognizedCommand) => void>();
  const alNoEntender = new Set<(t: string) => void>();
  const start = vi.fn();
  const stop = vi.fn();
  const ctrl: VoiceCommandController = {
    start,
    stop,
    abort: vi.fn(),
    getState: () => estado,
    subscribe: (l) => {
      alEstado.add(l);
      l(estado);
      return () => alEstado.delete(l);
    },
    onCommand: (l) => {
      alComando.add(l);
      return () => alComando.delete(l);
    },
    onUnrecognized: (l) => {
      alNoEntender.add(l);
      return () => alNoEntender.delete(l);
    },
  };
  return {
    ctrl,
    start,
    stop,
    pasarA: (s: RecognitionState) => {
      estado = s;
      for (const l of alEstado) {
        l(s);
      }
    },
    decir: (intent: RecognizedCommand['intent']) => {
      for (const l of alComando) {
        l({ intent, transcript: intent, confidence: 1 });
      }
    },
    balbucear: (texto: string) => {
      for (const l of alNoEntender) {
        l(texto);
      }
    },
  };
}

function montar(
  fase: 'por_recoger' | 'en_ruta',
  reconocedor = crearReconocedor(),
  manejadores: Partial<
    Record<'retiro' | 'entrega' | 'incidente' | 'repetir', () => string | undefined>
  > = {},
) {
  const onRetiro = vi.fn(manejadores.retiro ?? (() => undefined));
  const onEntrega = vi.fn(manejadores.entrega ?? (() => undefined));
  const onIncidente = vi.fn(manejadores.incidente ?? (() => undefined));
  const onRepetir = vi.fn(manejadores.repetir ?? (() => undefined));
  render(
    <VozConductor
      fase={fase}
      onRetiro={onRetiro}
      onEntrega={onEntrega}
      onIncidente={onIncidente}
      onRepetir={onRepetir}
      recognizer={reconocedor.ctrl}
    />,
  );
  return { reconocedor, onRetiro, onEntrega, onIncidente, onRepetir };
}

describe('VozConductor', () => {
  it('muestra el micrófono y lo que se puede decir en cada fase, sin nombrar la activación sin manos', () => {
    montar('por_recoger');
    const tarjeta = screen.getByTestId('voz-conductor');
    expect(tarjeta).toHaveTextContent('Toca y dilo con la voz');
    expect(tarjeta).toHaveTextContent('«Confirmar retiro», «incidente», «repetir».');
    expect(tarjeta.textContent).not.toMatch(/oye booster/i);
    expect(screen.getByRole('button', { name: 'Hablar' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('en ruta ofrece la entrega, no el retiro', () => {
    montar('en_ruta');
    expect(screen.getByTestId('voz-conductor')).toHaveTextContent(
      '«Confirmar entrega», «incidente», «repetir».',
    );
  });

  it('un toque empieza a escuchar y otro lo detiene', () => {
    const { reconocedor } = montar('por_recoger');
    fireEvent.click(screen.getByRole('button', { name: 'Hablar' }));
    expect(reconocedor.start).toHaveBeenCalledTimes(1);
    act(() => reconocedor.pasarA('listening'));
    expect(screen.getByTestId('voz-conductor')).toHaveTextContent('Te escucho…');
    fireEvent.click(screen.getByRole('button', { name: 'Dejar de escuchar' }));
    expect(reconocedor.stop).toHaveBeenCalled();
  });

  it('«confirmar retiro» llama a su manejador; «confirmar entrega» antes del retiro no hace nada', () => {
    const { reconocedor, onRetiro, onEntrega } = montar('por_recoger');
    act(() => reconocedor.decir('confirmar_retiro'));
    expect(onRetiro).toHaveBeenCalledTimes(1);
    act(() => reconocedor.decir('confirmar_entrega'));
    expect(onEntrega).not.toHaveBeenCalled();
    expect(screen.getByTestId('voz-conductor-aviso')).toHaveTextContent(
      'Eso no se puede hacer ahora.',
    );
  });

  it('un comando de otra pantalla (aceptar una oferta) no hace nada', () => {
    const { reconocedor, onRetiro, onEntrega, onIncidente, onRepetir } = montar('en_ruta');
    act(() => reconocedor.decir('aceptar_oferta'));
    for (const espia of [onRetiro, onEntrega, onIncidente, onRepetir]) {
      expect(espia).not.toHaveBeenCalled();
    }
  });

  it('muestra lo que responde el manejador', () => {
    const { reconocedor, onRepetir } = montar('en_ruta', crearReconocedor(), {
      repetir: () => 'Vas a Valparaíso.',
      entrega: () => 'La entrega se activa cuando llegues y el camión esté detenido.',
    });
    act(() => reconocedor.decir('repetir'));
    expect(onRepetir).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('voz-conductor-aviso')).toHaveTextContent('Vas a Valparaíso.');
    act(() => reconocedor.decir('confirmar_entrega'));
    expect(screen.getByTestId('voz-conductor-aviso')).toHaveTextContent('La entrega se activa');
  });

  it('si no entiende, dice qué se puede decir', () => {
    const { reconocedor } = montar('por_recoger');
    act(() => reconocedor.balbucear('pásame la sal'));
    expect(screen.getByTestId('voz-conductor-aviso')).toHaveTextContent(
      'No te entendí. Puedes decir: «Confirmar retiro», «incidente», «repetir».',
    );
  });

  it('sin reconocimiento de voz en el navegador, la tarjeta no existe', () => {
    montar('por_recoger', crearReconocedor('unsupported'));
    expect(screen.queryByTestId('voz-conductor')).toBeNull();
  });

  it('con el micrófono denegado lo dice', () => {
    montar('por_recoger', crearReconocedor('error'));
    expect(screen.getByRole('alert')).toHaveTextContent('No pudimos usar el micrófono');
  });

  it('la activación sin manos, cuando existe, equivale al toque', () => {
    const { reconocedor } = montar('por_recoger');
    act(() => {
      emitirWakeWord();
    });
    expect(reconocedor.start).toHaveBeenCalledTimes(1);
  });
});
