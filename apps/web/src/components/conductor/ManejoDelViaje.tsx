import { useCoaching } from '../../hooks/use-behavior-score.js';

/**
 * «Tu manejo en este viaje» (rediseño, frente 9; `.specs/frente9-conductor/`
 * salida 8): el mensaje que el API genera tras la entrega.
 *
 * Mientras no hay mensaje (el viaje no tuvo telemetría de manejo, o todavía
 * se está generando) el bloque no existe: no promete nada.
 */
export function ManejoDelViaje({ assignmentId }: { assignmentId: string }) {
  const { data } = useCoaching(assignmentId);
  if (!data || data.status !== 'disponible') {
    return null;
  }
  return (
    <section
      data-testid="manejo-del-viaje"
      aria-label="Tu manejo en este viaje"
      className="rounded-md border border-neutral-200 bg-white p-3"
    >
      <h3 className="font-semibold text-neutral-600 text-xs uppercase tracking-wider">
        Tu manejo en este viaje
      </h3>
      <p className="mt-1 text-base text-neutral-900">{data.message}</p>
    </section>
  );
}
