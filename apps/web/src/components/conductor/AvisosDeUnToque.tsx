import { Button } from '@booster-ai/ui-components';
import { useState } from 'react';
import {
  type IncidentType,
  useReportarIncidenteMutation,
} from '../../hooks/use-reportar-incidente.js';

/**
 * Avisos de un toque del conductor (rediseño, frente 9;
 * `.specs/frente9-conductor/` salidas 5 y 6).
 *
 * Cada botón registra el incidente con un toque, sin formulario. El viaje no
 * se cancela ni se detiene: queda anotado con la hora y le llega el aviso a
 * quien envía la carga.
 */

/** Cómo lo dice quien conduce; los tipos son los que acepta el API. */
export const AVISO_DE_UN_TOQUE: Record<IncidentType, string> = {
  demora: 'Voy con demora',
  falla_mecanica: 'Falla mecánica',
  problema_carga: 'Problema con la carga',
  accidente: 'Accidente',
  otro: 'Otra cosa',
};

/** Orden de la maqueta `ConductorIncidente`. */
export const MOTIVOS_DE_INCIDENTE: readonly IncidentType[] = [
  'demora',
  'falla_mecanica',
  'problema_carga',
  'accidente',
  'otro',
];

export function AvisosDeUnToque({
  assignmentId,
  motivos,
}: {
  assignmentId: string;
  motivos: readonly IncidentType[];
}) {
  const reporte = useReportarIncidenteMutation();
  const [avisado, setAvisado] = useState<IncidentType | null>(null);
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {motivos.map((tipo) => (
          <Button
            key={tipo}
            variant="secondary"
            disabled={reporte.isPending}
            data-testid={`aviso-toque-${tipo}`}
            className="min-h-12 text-sm"
            onClick={() => {
              setAvisado(null);
              reporte.mutate(
                { assignmentId, incidentType: tipo },
                { onSuccess: () => setAvisado(tipo) },
              );
            }}
          >
            {AVISO_DE_UN_TOQUE[tipo]}
          </Button>
        ))}
      </div>
      <output data-testid="aviso-toque-estado" className="block text-sm text-success-800">
        {reporte.isPending ? 'Avisando…' : null}
        {avisado && !reporte.isPending
          ? `Quedó avisado: ${AVISO_DE_UN_TOQUE[avisado].toLowerCase()}. El viaje sigue.`
          : null}
      </output>
      {reporte.isError ? (
        <p role="alert" className="text-danger-700 text-sm">
          No pudimos avisar. Revisa tu señal e intenta de nuevo.
        </p>
      ) : null}
    </div>
  );
}
