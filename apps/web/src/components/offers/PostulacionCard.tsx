import { Button } from '@booster-ai/ui-components';
import { Hourglass, MapPin } from 'lucide-react';
import { useState } from 'react';
import { type OfferPayload, useRetirarPostulacionMutation } from '../../hooks/use-offers.js';
import { ApiError } from '../../lib/api-client.js';
import { plazoEnPalabras } from '../../lib/postulacion.js';

/**
 * Una postulación del transportista que espera la elección del generador
 * (ADR-095 §2; `.specs/asignacion-el-generador-elige`, frente 3). Se puede
 * retirar mientras el generador no haya elegido.
 */
export function PostulacionCard({
  offer,
  puedeDecidir,
}: {
  offer: OfferPayload;
  puedeDecidir: boolean;
}) {
  const retirar = useRetirarPostulacionMutation();
  const [confirmando, setConfirmando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plazo = plazoEnPalabras(offer.trip_request.plazo_eleccion_hasta);

  async function onRetirar() {
    setError(null);
    try {
      await retirar.mutateAsync({ offerId: offer.id });
    } catch (err) {
      setConfirmando(false);
      setError(
        err instanceof ApiError && err.code === 'no_postulada'
          ? 'El generador ya decidió sobre esta carga. Actualiza para ver el resultado.'
          : 'No pudimos retirar la postulación. Intenta de nuevo.',
      );
    }
  }

  return (
    <article
      className="rounded-lg border border-neutral-200 bg-white p-4 shadow-xs"
      data-testid="postulacion"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-neutral-500 text-xs">{offer.trip_request.tracking_code}</p>
          <p className="mt-1 flex items-start gap-1.5 text-neutral-900 text-sm">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-600" aria-hidden />
            <span>
              {offer.trip_request.origin_address_raw} → {offer.trip_request.destination_address_raw}
            </span>
          </p>
        </div>
        {offer.proposed_price_clp != null && (
          <p className="text-right font-semibold text-neutral-900">
            {new Intl.NumberFormat('es-CL', {
              style: 'currency',
              currency: 'CLP',
              maximumFractionDigits: 0,
            }).format(offer.proposed_price_clp)}
            {offer.trip_request.forma_asignacion === 'pido_ofertas' && (
              <span className="block font-normal text-neutral-500 text-xs">
                lo que ofreciste recibir
              </span>
            )}
          </p>
        )}
      </div>
      <p className="mt-3 flex items-start gap-1.5 text-neutral-700 text-sm">
        <Hourglass className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning-700" aria-hidden />
        <span>
          Postulaste. El generador todavía no elige
          {plazo ? `; tiene hasta el ${plazo}` : ''}.
        </span>
      </p>
      {error && (
        <p role="alert" className="mt-3 text-danger-700 text-sm">
          {error}
        </p>
      )}
      {puedeDecidir &&
        (confirmando ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-neutral-700 text-sm">¿Retirar tu postulación?</span>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void onRetirar()}
              disabled={retirar.isPending}
            >
              {retirar.isPending ? 'Retirando…' : 'Sí, retirar'}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirmando(false)}>
              Volver
            </Button>
          </div>
        ) : (
          <div className="mt-3">
            <Button variant="secondary" size="sm" onClick={() => setConfirmando(true)}>
              Retirar postulación
            </Button>
          </div>
        ))}
    </article>
  );
}
