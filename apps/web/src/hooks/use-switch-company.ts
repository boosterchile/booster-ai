import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { setActiveEmpresaId } from '../lib/api-client.js';
import type { MeResponse } from './use-me.js';

interface UseSwitchCompanyResult {
  switchTo: (empresaId: string) => Promise<void>;
  isPending: boolean;
}

/**
 * Cambia la empresa activa del usuario logueado.
 *
 * El active membership en Booster se resuelve por request vía header
 * `X-Empresa-Id`, no por columna en la tabla `users`. El cliente lo
 * persiste en `localStorage.booster.activeEmpresaId` y el backend lo
 * lee en `/me` para devolver el `active_membership` correspondiente.
 *
 * Orden del switch, y por qué (plan multi-tenant §2.D):
 *   1. `cancelQueries()`: ninguna respuesta de la empresa anterior que
 *      siga en vuelo puede aterrizar en la caché.
 *   2. `setActiveEmpresaId`: cambia el header y notifica a
 *      `useActiveEmpresaId`, así las claves `[dominio, empresaId, ...]`
 *      pasan a la empresa nueva en el próximo render.
 *   3. `removeQueries` de todo lo que no sea `['me']`: la caché de la
 *      empresa anterior no se muestra como placeholder mientras llega la
 *      nueva. No se usa `invalidateQueries()` global porque refetchearía
 *      las claves viejas con el header nuevo.
 *      En el mismo paso `['me']` pasa a la membresía de la empresa nueva,
 *      tomada de la lista que ya trae: mientras llega la respuesta del paso
 *      4, ninguna pantalla decide con la empresa anterior. Sin esto el
 *      Inicio de una empresa con Booster Fleet solo redirigía al panel de
 *      flota justo después de cambiar a otra (frente 5).
 *   4. `invalidateQueries(['me'])`: el active membership se vuelve a pedir.
 *      En medio de un cambio de pantalla `['me']` puede no tener
 *      observadores y la promesa se resuelve sin esperar la respuesta: por
 *      eso el paso 2 no depende de ella.
 *
 * Nota: a diferencia de `signOutUser`, no se borra otro estado del
 * cliente. La empresa nueva es del mismo usuario; lo único que cambia
 * es qué tenant ve.
 */
/**
 * `me` con la membresía de `empresaId` como activa. La ficha de conductor es
 * de la empresa anterior: queda en falso hasta que responda el servidor.
 */
export function conEmpresaActiva(
  me: MeResponse | undefined,
  empresaId: string,
): MeResponse | undefined {
  if (!me || me.needs_onboarding) {
    return me;
  }
  const nueva = me.memberships.find((m) => m.status === 'activa' && m.empresa?.id === empresaId);
  if (!nueva) {
    return me;
  }
  return {
    ...me,
    active_membership: nueva,
    ficha_conductor_mismo_rut: false,
    tiene_ficha_conductor: false,
  };
}

/**
 * Los cuatro pasos del cambio de empresa sobre la caché (ver arriba).
 * `escribir` es el paso 2: en la pestaña donde se elige, `setActiveEmpresaId`;
 * en las demás el valor ya cambió y solo se avisa
 * (`lib/empresa-entre-pestanas.ts`).
 */
export async function aplicarEmpresaActiva(
  queryClient: QueryClient,
  empresaId: string | null,
  escribir: () => void,
): Promise<void> {
  await queryClient.cancelQueries();
  escribir();
  if (empresaId !== null) {
    queryClient.setQueryData<MeResponse>(['me'], (me) => conEmpresaActiva(me, empresaId));
  }
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
  await queryClient.invalidateQueries({ queryKey: ['me'] });
}

export function useSwitchCompany(): UseSwitchCompanyResult {
  const queryClient = useQueryClient();
  const [isPending, setIsPending] = useState(false);

  const switchTo = useCallback(
    async (empresaId: string) => {
      setIsPending(true);
      try {
        await aplicarEmpresaActiva(queryClient, empresaId, () => setActiveEmpresaId(empresaId));
      } finally {
        setIsPending(false);
      }
    },
    [queryClient],
  );

  return { switchTo, isPending };
}
