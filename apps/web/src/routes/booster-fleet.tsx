import { Navigate } from '@tanstack/react-router';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { puedeVerBoosterFleet } from '../components/booster-fleet/use-panel.js';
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
          return <PantallaFlota me={ctx.me} base="/app/booster-fleet" />;
        }
        return <Navigate to="/app/flota" replace />;
      }}
    </ProtectedRoute>
  );
}
