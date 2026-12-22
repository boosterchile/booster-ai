import type { PanelBoosterFleet } from '@booster-ai/shared-schemas';
import { Button, Modal } from '@booster-ai/ui-components';
import { Plus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { HuellaDelMes } from '../huella/HuellaDelMes.js';
import { AlertasMotorFlota } from './alertas-motor.js';
import { CombustibleFlota } from './combustible-flota.js';
import { DocumentosFlota } from './documentos-flota.js';
import { FormularioMantencion, mensajeDe } from './formulario-mantencion.js';
import { ManejoFlota } from './manejo-flota.js';
import { MantencionesFlota } from './mantenciones-flota.js';
import { RalentiFlota } from './ralenti-flota.js';
import {
  formatoFecha,
  formatoFechaHora,
  hallazgosDocumentales,
  momentoDeLectura,
} from './reglas.js';
import { ResumenFlota } from './resumen-flota.js';
import { type ActualizacionCombustible, usePanelBoosterFleet } from './use-panel.js';

/** Qué muestra el panel bajo las cifras. `otra` es contenido de quien lo monta. */
export type VistaPanel = 'combustible' | 'mantenciones' | 'otra';

interface PropsPanel {
  vista: VistaPanel;
  /** Selector de vistas de la pantalla Flota; va bajo las cifras. */
  selector?: ReactNode;
  /** Contenido de la vista `otra` (documentos, mapa). */
  children?: ReactNode;
}

/**
 * Booster Fleet para el dueño del transportista (`.specs/booster-fleet-rediseno`).
 * Panel de triage: la primera oración dice cuántos camiones piden revisión
 * y por cuál partir; combustible manda y cada hallazgo trae su acción.
 *
 * Es la base de la pantalla Flota (`.specs/frente5-fusion-pantallas` §1): la
 * cabecera y las cifras son comunes y la vista elige qué va debajo.
 */
export function PanelFlota({ vista, selector, children }: PropsPanel) {
  const { consulta: q, invalidar, actualizacion } = usePanelBoosterFleet();

  if (q.data) {
    return (
      <Controles
        panel={q.data}
        onCambio={invalidar}
        actualizacion={actualizacion}
        vista={vista}
        selector={selector}
      >
        {children}
      </Controles>
    );
  }
  return (
    <div>
      <h1 className="font-semibold text-neutral-900 text-xl tracking-tight">Booster Fleet</h1>
      {q.isLoading && <p className="mt-6 text-neutral-500">Cargando Booster Fleet…</p>}
      {q.error && (
        <p role="alert" className="mt-6 text-danger-700">
          {mensajeDe(q.error)}
        </p>
      )}
    </div>
  );
}

function Controles({
  panel,
  onCambio,
  actualizacion,
  vista,
  selector,
  children,
}: PropsPanel & {
  panel: PanelBoosterFleet;
  onCambio: () => Promise<void>;
  actualizacion: ActualizacionCombustible;
}) {
  const [programando, setProgramando] = useState(false);
  const leido = momentoDeLectura(panel.combustible.leido_en ?? null);
  const hallazgos = hallazgosDocumentales(panel.documental);
  const desde = formatoFecha(panel.combustible.desde);
  const hasta = formatoFecha(panel.combustible.hasta);
  const vehiculos = panel.combustible.vehiculos;
  const desdeCobertura = formatoFechaHora(panel.combustible.cobertura_desde ?? null);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="font-semibold text-neutral-900 text-xl tracking-tight">Booster Fleet</h1>
          <p className="text-neutral-600 text-sm">
            Últimos {panel.configuracion.ventana_combustible_dias} días
            {desde && hasta ? ` · ${desde} al ${hasta}` : ''}
          </p>
        </div>
        <Button onClick={() => setProgramando(true)} disabled={vehiculos.length === 0}>
          <Plus className="h-4 w-4" aria-hidden /> Programar mantención
        </Button>
      </div>

      {leido ? (
        <p
          className={`mt-1 text-sm ${actualizacion === 'fallo' ? 'text-warning-700' : 'text-neutral-500'}`}
          aria-live="polite"
        >
          {actualizacion === 'fallo'
            ? `No se pudo actualizar. Estas cifras son ${leido.startsWith('a ') ? `de ${leido.slice(2)}` : `d${leido}`}.`
            : `Combustible leído ${leido}${actualizacion === 'en_curso' ? ' · actualizando…' : ''}`}
        </p>
      ) : null}

      <ResumenFlota panel={panel} documentosPendientes={hallazgos.length} />

      {/* `.specs/frente2-cierre` §3.1: la misma huella del mes que el Inicio del servicio completo. */}
      <div className="mt-4">
        <HuellaDelMes />
      </div>

      {panel.combustible.truncado ? (
        <p className="mt-3 rounded-md border border-urgency-100 bg-warning-50 px-3 py-2 text-sm text-warning-700">
          {desdeCobertura
            ? `Las cifras de combustible son desde el ${desdeCobertura}, no los 7 días completos: la flota tiene más telemetría de la que entra en una consulta.`
            : 'La ventana de telemetría vino cortada. Las cifras de combustible pueden estar incompletas.'}
        </p>
      ) : null}

      {selector ? <div className="mt-6">{selector}</div> : null}

      {vista === 'combustible' && (
        <div className="mt-6 grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_23rem]">
          <div className="min-w-0 space-y-6">
            <CombustibleFlota
              combustible={panel.combustible}
              solicitudesAbiertas={panel.solicitudes_booster_abiertas}
            />
            <AlertasMotorFlota />
            <RalentiFlota />
            <ManejoFlota />
          </div>
          <div className="space-y-6">
            {/* El panel es de dueño y administrador: los dos pueden subir documentos. */}
            <DocumentosFlota documental={panel.documental} hallazgos={hallazgos} puedeSubir />
            <MantencionesFlota
              mantenciones={panel.mantenciones}
              vehiculos={vehiculos}
              onCambio={onCambio}
            />
          </div>
        </div>
      )}
      {vista === 'mantenciones' && (
        <div className="mt-6" data-testid="flota-vista-mantenciones-contenido">
          <MantencionesFlota
            mantenciones={panel.mantenciones}
            vehiculos={vehiculos}
            onCambio={onCambio}
          />
        </div>
      )}
      {vista === 'otra' && <div className="mt-6">{children}</div>}

      <Modal isOpen={programando} onOpenChange={setProgramando} title="Programar mantención">
        {({ close }) => (
          <FormularioMantencion
            vehiculos={vehiculos}
            onProgramada={async () => {
              close();
              await onCambio();
            }}
          />
        )}
      </Modal>
    </div>
  );
}
