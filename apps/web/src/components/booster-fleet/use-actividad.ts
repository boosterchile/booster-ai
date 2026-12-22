import { type ActividadFlota, actividadFlotaSchema } from '@booster-ai/shared-schemas';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api-client.js';
import { useEmpresaScope } from '../../lib/empresa-activa.js';

/**
 * La actividad de los camiones de los últimos 7 días
 * (`.specs/aprovechar-teltonika`). Va aparte del panel para no demorarlo.
 */
export function useActividadFlota() {
  const scope = useEmpresaScope();
  return useQuery({
    queryKey: scope.key('booster-fleet', 'actividad'),
    retry: false,
    queryFn: async (): Promise<ActividadFlota> =>
      actividadFlotaSchema.parse(await api.get<unknown>('/booster-fleet/actividad', scope.init)),
  });
}
