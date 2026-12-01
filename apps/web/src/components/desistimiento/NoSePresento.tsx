import { Button } from '@booster-ai/ui-components';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, api } from '../../lib/api-client.js';

/**
 * «El transportista no se presentó» (ADR-095 §4; decisión 8 de
 * `.specs/asignacion-el-generador-elige`). El generador lo declara cuando la
 * ventana de retiro terminó y el viaje sigue asignado. La carga vuelve a
 * buscar transportista. Quien lo muestra decide cuándo corresponde.
 */
function mensajeError(err: unknown): string {
  if (err instanceof ApiError && err.code === 'not_declarable') {
    return 'Esta carga ya no admite declararlo: cambió de estado o su ventana de retiro sigue abierta.';
  }
  return 'No pudimos registrarlo. Intenta de nuevo.';
}

export function NoSePresento({
  tripId,
  transportista,
}: {
  tripId: string;
  transportista: string | null;
}) {
  const queryClient = useQueryClient();
  const [porConfirmar, setPorConfirmar] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const declarar = useMutation({
    mutationFn: async () => await api.post(`/trip-requests-v2/${tripId}/no-presentacion`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['cargas'] });
    },
    onError: (err) => {
      setPorConfirmar(false);
      setError(mensajeError(err));
      void queryClient.invalidateQueries({ queryKey: ['cargas'] });
    },
  });
  const quien = transportista ?? 'el transportista';

  return (
    <section
      aria-labelledby="no-se-presento"
      className="rounded-lg border border-warning-200 bg-warning-50 p-5 text-sm"
      data-testid="no-se-presento"
    >
      <h2 id="no-se-presento" className="font-semibold text-neutral-900">
        La ventana de retiro terminó y la carga no fue retirada
      </h2>
      <p className="mt-1 text-neutral-800">
        Si {quien} no se presentó, decláralo: la carga vuelve a buscar transportista y queda
        registrado en el historial de esa empresa. Si el retiro solo se atrasó, no hagas nada.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-danger-700">
          {error}
        </p>
      )}
      {porConfirmar ? (
        <div className="mt-3">
          <p className="text-neutral-900">
            Vas a declarar que {quien} no se presentó. Pierde este viaje y le cuenta como dos
            desistimientos tardíos. Booster puede revertirlo si hay un error.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              variant="danger"
              size="sm"
              loading={declarar.isPending}
              onClick={() => declarar.mutate()}
            >
              Sí, no se presentó
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={declarar.isPending}
              onClick={() => setPorConfirmar(false)}
            >
              Volver
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-3">
          <Button variant="secondary" size="sm" onClick={() => setPorConfirmar(true)}>
            El transportista no se presentó
          </Button>
        </div>
      )}
    </section>
  );
}
