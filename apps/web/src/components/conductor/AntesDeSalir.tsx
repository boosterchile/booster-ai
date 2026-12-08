import { Button } from '@booster-ai/ui-components';
import { Link } from '@tanstack/react-router';
import { Mic } from 'lucide-react';
import { useState } from 'react';
import { loadAutoplayPreference, saveAutoplayPreference } from '../../services/coaching-voice.js';
import type { PermissionStatus } from '../../services/driver-mode-permissions.js';

/**
 * Lo que el conductor deja listo mientras no tiene viaje (rediseño, frente 9;
 * `.specs/frente9-conductor/` salida 7; maqueta `ConductorSinViajes`).
 *
 * Dice el estado real de cada cosa. La ubicación no se pide aquí: el
 * navegador la pregunta al confirmar el retiro, y los permisos se revisan en
 * «Tu Booster». La tarjeta de la voz no nombra la activación sin manos.
 */

const UBICACION: Record<PermissionStatus, string> = {
  granted: 'Lista',
  denied: 'Bloqueada. Revísala en «Letra, color y voz».',
  prompt: 'El teléfono te la pide al confirmar el retiro.',
  unknown: 'El teléfono te la pide al confirmar el retiro.',
  unsupported: 'Este teléfono no la entrega.',
};

export function AntesDeSalir({ ubicacion }: { ubicacion: PermissionStatus }) {
  const [audio, setAudio] = useState(loadAutoplayPreference);
  return (
    <div className="mt-4 space-y-4">
      <section
        data-testid="antes-de-salir"
        aria-labelledby="antes-de-salir-titulo"
        className="rounded-lg border border-neutral-200 bg-white p-4"
      >
        <h2
          id="antes-de-salir-titulo"
          className="font-semibold text-neutral-600 text-xs uppercase tracking-wider"
        >
          Antes de salir
        </h2>
        <dl className="mt-2 divide-y divide-neutral-200">
          <div className="flex items-center justify-between gap-3 py-3">
            <dt className="font-medium text-base text-neutral-900">Ubicación del teléfono</dt>
            <dd data-testid="antes-ubicacion" className="text-right text-neutral-700 text-sm">
              {UBICACION[ubicacion]}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 py-3">
            <dt className="font-medium text-base text-neutral-900">Avisos por audio</dt>
            <dd data-testid="antes-audio" className="text-right text-neutral-700 text-sm">
              {audio ? (
                'Encendidos'
              ) : (
                <Button
                  variant="secondary"
                  data-testid="encender-avisos-audio"
                  onClick={() => {
                    saveAutoplayPreference(true);
                    setAudio(true);
                  }}
                >
                  Encender avisos por audio
                </Button>
              )}
            </dd>
          </div>
        </dl>
      </section>
      <section
        data-testid="voz-con-un-toque"
        className="flex items-center gap-3 rounded-lg border border-neutral-200 bg-white p-4"
      >
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary-50 text-primary-700">
          <Mic className="h-6 w-6" aria-hidden />
        </span>
        <div>
          <p className="font-semibold text-base text-neutral-900">
            La voz, por ahora, con un toque.
          </p>
          <p className="text-neutral-700 text-sm">En cada viaje vas a ver un micrófono.</p>
        </div>
      </section>
      <p className="text-center">
        <Link
          to="/app/conductor/configuracion"
          data-testid="enlace-letra-color-voz"
          className="font-medium text-primary-700 text-sm underline underline-offset-2"
        >
          Letra, color y voz
        </Link>
      </p>
    </div>
  );
}
