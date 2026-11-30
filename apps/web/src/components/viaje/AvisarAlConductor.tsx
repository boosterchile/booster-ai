import {
  CODIGOS_MENSAJE_CORTO,
  type CodigoMensajeCorto,
  type EnviarMensajeCortoBody,
  HORAS_MENSAJE_CORTO,
  MENSAJES_CORTOS,
  type RemitenteMensajeCorto,
} from '@booster-ai/shared-schemas';
import { Button } from '@booster-ai/ui-components';
import { useState } from 'react';
import { ApiError } from '../../lib/api-client.js';
import { logger } from '../../lib/logger.js';

/**
 * «Avísale algo a quien conduce» (`.specs/mensajes-cortos-conductor` §5): una
 * lista cerrada de frases que Booster le lee por audio al conductor. La usan
 * el seguimiento público (quien recibe) y el detalle de la carga (generador);
 * cada uno pasa cómo se envía. Sin texto libre ni respuesta.
 */
export function AvisarAlConductor({
  remitente,
  enviar,
}: {
  remitente: RemitenteMensajeCorto;
  enviar: (body: EnviarMensajeCortoBody) => Promise<unknown>;
}) {
  const [hora, setHora] = useState('18:00');
  const [enviando, setEnviando] = useState<CodigoMensajeCorto | null>(null);
  const [enviados, setEnviados] = useState<CodigoMensajeCorto[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function mandar(codigo: CodigoMensajeCorto) {
    setError(null);
    setEnviando(codigo);
    try {
      await enviar(MENSAJES_CORTOS[codigo].requiereHora ? { codigo, hora } : { codigo });
      setEnviados((previos) => (previos.includes(codigo) ? previos : [...previos, codigo]));
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      if (code !== 'limite_mensajes' && code !== 'viaje_cerrado') {
        logger.warn({ err, codigo }, 'no se pudo enviar el mensaje corto');
      }
      setError(
        code === 'limite_mensajes'
          ? 'Ya enviaste este mensaje o varios seguidos. Espera unos minutos.'
          : code === 'viaje_cerrado'
            ? 'El viaje ya terminó: no hay a quién avisarle.'
            : 'No pudimos enviar el mensaje. Intenta de nuevo.',
      );
    } finally {
      setEnviando(null);
    }
  }

  return (
    <section
      data-testid="avisar-al-conductor"
      aria-label="Avísale algo a quien conduce"
      className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm"
    >
      <h2 className="font-semibold text-base text-neutral-900">Avísale algo a quien conduce</h2>
      <p className="mt-1 text-neutral-600 text-sm">
        Booster se lo lee por audio, para que no mire el teléfono.
      </p>
      <ul className="mt-3 space-y-2">
        {CODIGOS_MENSAJE_CORTO.map((codigo) => {
          const definicion = MENSAJES_CORTOS[codigo];
          const enviado = enviados.includes(codigo);
          return (
            <li key={codigo} className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                onClick={() => void mandar(codigo)}
                disabled={enviando !== null}
                data-testid={`mensaje-corto-${codigo}`}
                className="min-w-0 flex-1 justify-start text-left"
              >
                {definicion.etiqueta[remitente]}
              </Button>
              {definicion.requiereHora ? (
                <>
                  <label className="sr-only" htmlFor={`hora-${codigo}`}>
                    Hora
                  </label>
                  <select
                    id={`hora-${codigo}`}
                    data-testid={`mensaje-corto-hora-${codigo}`}
                    value={hora}
                    onChange={(event) => setHora(event.target.value)}
                    className="rounded-md border border-neutral-300 bg-white px-2 py-2 text-base text-neutral-900"
                  >
                    {HORAS_MENSAJE_CORTO.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </>
              ) : null}
              {enviado ? (
                <output
                  data-testid={`mensaje-corto-enviado-${codigo}`}
                  className="text-sm text-success-800"
                >
                  Enviado
                </output>
              ) : null}
            </li>
          );
        })}
      </ul>
      {error ? (
        <p role="alert" className="mt-3 text-danger-700 text-sm">
          {error}
        </p>
      ) : null}
    </section>
  );
}
