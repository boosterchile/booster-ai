import { Navigate } from '@tanstack/react-router';
import { ProtectedRoute } from '../components/ProtectedRoute.js';

/**
 * `/app/admin/dispositivos`: dirección anterior. El equipo Teltonika de un
 * camión se asocia, cambia o quita en su ficha (`.specs/frente7-flota-diaria`
 * §5), así que lleva a la lista de camiones para elegir cuál.
 */
export function AdminDispositivosRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => (ctx.kind === 'onboarded' ? <Navigate to="/app/vehiculos" replace /> : null)}
    </ProtectedRoute>
  );
}
