import { ETIQUETA_REMITENTE_MENSAJE_CORTO, type MensajeCorto } from '@booster-ai/shared-schemas';
import { Button } from '@booster-ai/ui-components';
import { useQuery } from '@tanstack/react-query';
import { Volume2 } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { api } from '../../lib/api-client.js';
import { horaCorta } from '../../lib/fase-viaje.js';
import { logger } from '../../lib/logger.js';
import {
  type CoachingVoiceController,
  createCoachingVoice,
} from '../../services/coaching-voice.js';
import { leerPreferenciasConductor, perfilDeVoz } from '../../services/preferencias-conductor.js';

export const MENSAJES_POLL_MS = 15_000;

/** Lo que se dice en voz alta: quién avisa y la frase. */
export function textoParaVoz(mensajes: readonly MensajeCorto[]): string {
  return mensajes
    .map(
      (m) =>
        `Mensaje de ${ETIQUETA_REMITENTE_MENSAJE_CORTO[m.remitente].toLowerCase()}: ${m.texto}`,
    )
    .join(' ');
}

/**
 * Mensajes cortos del viaje para quien conduce (`.specs/mensajes-cortos-conductor`
 * §5). Cada mensaje nuevo se lee por audio una vez y queda escrito, con un
 * «Repetir». Si el teléfono no tiene voz, queda escrito y se marca leído igual.
 */
export function MensajesCortosConductor({
  assignmentId,
  voz,
}: {
  assignmentId: string;
  /** Inyectable en tests. */
  voz?: CoachingVoiceController;
}) {
  const consulta = useQuery({
    queryKey: ['assignments', assignmentId, 'mensajes-cortos'],
    queryFn: () =>
      api.get<{ mensajes: MensajeCorto[] }>(`/assignments/${assignmentId}/mensajes-cortos`),
    refetchInterval: MENSAJES_POLL_MS,
  });
  // Con la voz que quien conduce eligió en «Tu Booster».
  const controlador = useMemo(
    () => voz ?? createCoachingVoice(perfilDeVoz(leerPreferenciasConductor().voz)),
    [voz],
  );
  const mensajes = consulta.data?.mensajes ?? [];
  // Los ya dichos en esta pantalla: un sondeo que llega antes de que el api
  // registre la lectura no los repite.
  const dichos = useRef(new Set<string>());

  const nuevos = mensajes.filter((m) => m.leido_en === null && !dichos.current.has(m.id));
  const clave = nuevos.map((m) => m.id).join(',');

  // biome-ignore lint/correctness/useExhaustiveDependencies: `clave` resume los mensajes nuevos; `nuevos` cambia de identidad en cada render.
  useEffect(() => {
    if (nuevos.length === 0) {
      return;
    }
    for (const m of nuevos) {
      dichos.current.add(m.id);
    }
    // Del más viejo al más nuevo, en una sola locución.
    controlador.play(textoParaVoz([...nuevos].reverse()));
    api
      .post(`/assignments/${assignmentId}/mensajes-cortos/leidos`, { ids: nuevos.map((m) => m.id) })
      .catch((err: unknown) => {
        logger.warn({ err, assignmentId }, 'no se pudo marcar mensajes cortos como leídos');
      });
  }, [clave, assignmentId, controlador]);

  if (mensajes.length === 0) {
    return null;
  }

  return (
    <section
      data-testid="mensajes-cortos"
      aria-label="Mensajes"
      className="rounded-md border border-primary-200 bg-primary-50 p-3"
    >
      <h3 className="font-semibold text-neutral-900 text-sm">Mensajes</h3>
      <ul className="mt-2 space-y-2">
        {mensajes.map((m) => (
          <li key={m.id} data-testid="mensaje-corto" className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="font-medium text-base text-neutral-900">{m.texto}</p>
              <p className="text-neutral-700 text-sm">
                {ETIQUETA_REMITENTE_MENSAJE_CORTO[m.remitente]}
                {horaCorta(m.creado_en) ? ` · ${horaCorta(m.creado_en)}` : ''}
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => controlador.play(textoParaVoz([m]))}
              aria-label={`Repetir: ${m.texto}`}
            >
              <Volume2 className="h-4 w-4" aria-hidden />
              Repetir
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
