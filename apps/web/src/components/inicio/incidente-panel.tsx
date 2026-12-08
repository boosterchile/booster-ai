import { Button } from '@booster-ai/ui-components';
import { Phone } from 'lucide-react';
import { AvisosDeUnToque, MOTIVOS_DE_INCIDENTE } from '../conductor/AvisosDeUnToque.js';

/**
 * El conductor avisa un incidente con un toque (rediseño, frente 9;
 * `.specs/frente9-conductor/` salida 6). No cancela el viaje.
 *
 * Booster no llama a nadie por su cuenta: ante una emergencia, el enlace marca
 * el 133 desde el teléfono.
 */
export function IncidentePanel({
  assignmentId,
  onClose,
}: {
  assignmentId: string;
  onClose: () => void;
}) {
  return (
    <section
      data-testid="incidente-panel"
      aria-label="Avisar un incidente"
      className="space-y-3 rounded-md border border-neutral-200 p-3"
    >
      <div>
        <h3 className="font-semibold text-base text-neutral-900">¿Qué pasó?</h3>
        <p className="text-neutral-700 text-sm">
          Un toque y queda avisado, con la hora. El viaje sigue.
        </p>
      </div>
      <AvisosDeUnToque assignmentId={assignmentId} motivos={MOTIVOS_DE_INCIDENTE} />
      <a
        href="tel:133"
        data-testid="emergencia-133"
        className="flex min-h-12 items-center justify-center gap-2 rounded-md border border-danger-300 bg-danger-50 px-3 py-2 font-semibold text-danger-800 text-sm"
      >
        <Phone className="h-4 w-4" aria-hidden />
        Emergencia: llamar al 133
      </a>
      <Button variant="secondary" onClick={onClose} className="w-full">
        Cerrar
      </Button>
    </section>
  );
}
