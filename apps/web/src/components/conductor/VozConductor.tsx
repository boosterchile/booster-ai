import { Button } from '@booster-ai/ui-components';
import { Mic, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useVoiceCommand } from '../../hooks/use-voice-command.js';
import type { CommandIntent, VoiceCommandController } from '../../services/voice-commands.js';
import { escucharWakeWord } from '../../services/wake-word-bus.js';

/**
 * La voz en el viaje del conductor (rediseño, frente 9;
 * `.specs/frente9-conductor/` salidas 1 y 2).
 *
 * Un micrófono que se toca y las frases que esta fase acepta. No nombra la
 * activación sin manos: esa invitación solo aparece cuando está encendida
 * (`WakeWordBanner`), y entonces decirla equivale a tocar este botón.
 *
 * Ningún comando confirma por sí solo. Cada manejador abre la misma
 * confirmación que su botón y puede devolver una frase para mostrar aquí.
 * Si el navegador no reconoce voz, la tarjeta no existe: no promete nada.
 */

export type FaseVoz = 'por_recoger' | 'en_ruta';

/** Lo que hace un comando; el texto que devuelve se muestra bajo el micrófono. */
type Manejador = () => string | undefined;

const FRASES: Record<FaseVoz, string> = {
  por_recoger: '«Confirmar retiro», «incidente», «repetir».',
  en_ruta: '«Confirmar entrega», «incidente», «repetir».',
};

const INTENTS: Record<FaseVoz, ReadonlySet<CommandIntent>> = {
  por_recoger: new Set<CommandIntent>(['confirmar_retiro', 'marcar_incidente', 'repetir']),
  en_ruta: new Set<CommandIntent>(['confirmar_entrega', 'marcar_incidente', 'repetir']),
};

export function VozConductor({
  fase,
  onRetiro,
  onEntrega,
  onIncidente,
  onRepetir,
  recognizer,
}: {
  fase: FaseVoz;
  onRetiro: Manejador;
  onEntrega: Manejador;
  onIncidente: Manejador;
  onRepetir: Manejador;
  /** Inyectable para pruebas. */
  recognizer?: VoiceCommandController;
}) {
  const [aviso, setAviso] = useState<string | null>(null);
  const { state, start, stop } = useVoiceCommand({
    acceptedIntents: INTENTS[fase],
    onCommand: (cmd) => {
      const manejador: Partial<Record<CommandIntent, Manejador>> = {
        confirmar_retiro: onRetiro,
        confirmar_entrega: onEntrega,
        marcar_incidente: onIncidente,
        repetir: onRepetir,
      };
      setAviso(manejador[cmd.intent]?.() ?? null);
    },
    onUnknown: () => setAviso(`Eso no se puede hacer ahora. Puedes decir: ${FRASES[fase]}`),
    onUnrecognized: () => setAviso(`No te entendí. Puedes decir: ${FRASES[fase]}`),
    ...(recognizer ? { recognizer } : {}),
  });

  // Con la activación sin manos encendida, la frase hace lo mismo que el toque.
  const alActivar = useRef<() => void>(() => undefined);
  alActivar.current = () => {
    if (state === 'idle' || state === 'error') {
      setAviso(null);
      start();
    }
  };
  useEffect(() => escucharWakeWord(() => alActivar.current()), []);

  if (state === 'unsupported') {
    return null;
  }

  const escuchando = state === 'listening' || state === 'processing';
  return (
    <section
      data-testid="voz-conductor"
      aria-label="Comandos por voz"
      className="flex items-center gap-3 rounded-lg border border-neutral-200 bg-white p-3"
    >
      <Button
        variant="primary"
        size="icon"
        onClick={() => {
          if (escuchando) {
            stop();
          } else {
            setAviso(null);
            start();
          }
        }}
        aria-pressed={escuchando}
        aria-label={escuchando ? 'Dejar de escuchar' : 'Hablar'}
        data-testid="voz-conductor-boton"
        className={`h-14 w-14 shrink-0 rounded-full${escuchando ? ' animate-pulse' : ''}`}
      >
        {escuchando ? (
          <Square className="h-6 w-6" aria-hidden />
        ) : (
          <Mic className="h-6 w-6" aria-hidden />
        )}
      </Button>
      <div className="min-w-0">
        <p className="font-semibold text-base text-neutral-900">
          {escuchando ? 'Te escucho…' : 'Toca y dilo con la voz'}
        </p>
        <p className="text-neutral-600 text-sm">{FRASES[fase]}</p>
        {state === 'error' ? (
          <p role="alert" className="mt-1 text-danger-700 text-sm">
            No pudimos usar el micrófono. Revisa el permiso en tu navegador.
          </p>
        ) : null}
        <output data-testid="voz-conductor-aviso" className="mt-1 block text-neutral-800 text-sm">
          {aviso}
        </output>
      </div>
    </section>
  );
}
