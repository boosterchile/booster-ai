import { Navigate } from '@tanstack/react-router';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { puedeVerBoosterFleet } from '../components/booster-fleet/use-panel.js';
import { PrimerViaje } from '../components/primer-viaje/PrimerViaje.js';
import { InvitacionRetornos, useRetornosDelMes } from '../components/retornos/RetornosDelMes.js';
import { productoDe } from '../lib/producto.js';
import { PantallaFlota } from './flota.js';

/**
 * `/app/booster-fleet`. Para el dueño y el admin de una empresa con Booster
 * Fleet solo es su Inicio (`.specs/booster-fleet-interfaz` §4.2): muestra la
 * misma pantalla Flota, en esta dirección, para que el menú distinga Inicio
 * de Flota. Para todos los demás es la dirección anterior del panel y lleva a
 * `/app/flota` (`.specs/frente5-fusion-pantallas` §5).
 */
export function BoosterFleetRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => {
        if (ctx.kind !== 'onboarded') {
          return null;
        }
        if (productoDe(ctx.me) === 'fleet' && puedeVerBoosterFleet(ctx.me)) {
          return (
            <PantallaFlota
              me={ctx.me}
              base="/app/booster-fleet"
              cabecera={<PrimerViaje habilitado />}
              pie={<InvitacionSpot />}
            />
          );
        }
        return <Navigate to="/app/flota" replace />;
      }}
    </ProtectedRoute>
  );
}

/**
 * La invitación a Booster Spot del Inicio de Booster Fleet solo
 * (`.specs/retornos-vacios`, salida 3). Solo aparece con un dato propio de la
 * empresa: sin retornos vacíos en el mes, este Inicio queda como estaba.
 */
export function InvitacionSpot() {
  const retornos = useRetornosDelMes({ enabled: true });
  if (!retornos || retornos.retornos.vacios < 1) {
    return null;
  }
  return (
    <section
      aria-labelledby="invitacion-spot-titulo"
      data-testid="inicio-invitacion-spot"
      className="mt-8 rounded-lg border border-neutral-200 bg-white p-4"
    >
      <h2 id="invitacion-spot-titulo" className="font-medium text-neutral-900 text-sm">
        Booster Spot
      </h2>
      <div className="mt-2 max-w-2xl">
        <InvitacionRetornos datos={retornos} />
      </div>
      <p className="mt-2 text-neutral-700 text-sm">
        Tu empresa no lo tiene contratado.{' '}
        <a href="mailto:ventas@boosterchile.com" className="font-medium text-primary-700 underline">
          Escríbenos para sumarlo
        </a>
        .
      </p>
    </section>
  );
}
