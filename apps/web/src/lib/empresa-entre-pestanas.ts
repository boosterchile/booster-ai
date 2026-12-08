import type { QueryClient } from '@tanstack/react-query';
import { aplicarEmpresaActiva } from '../hooks/use-switch-company.js';
import { ACTIVE_EMPRESA_KEY, avisarEmpresaActiva, getActiveEmpresaId } from './api-client.js';
import { logger } from './logger.js';

/**
 * La empresa activa vive en `localStorage`: una sola para todas las pestañas
 * del navegador. Cuando otra pestaña la cambia (otra empresa, «Salir», otro
 * usuario), el navegador dispara `storage` en esta. Sin escucharlo, esta
 * pestaña seguía dibujando la empresa anterior mientras sus pedidos ya salían
 * con la nueva (`.specs/cambio-de-cuenta-mismo-navegador` SC5).
 *
 * `storage` solo llega a las pestañas que NO escribieron: la que eligió la
 * empresa ya hizo lo suyo en `useSwitchCompany`.
 *
 * Devuelve la función que deja de escuchar.
 */
export function sincronizarEmpresaEntrePestanas(opts: {
  queryClient: QueryClient;
  ventana: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  /** Corre después de limpiar la caché. En la app: volver al Inicio. */
  alCambiar: () => void;
}): () => void {
  const onStorage = (event: StorageEvent) => {
    // `key === null`: la otra pestaña vació todo el almacenamiento.
    if (event.key !== null && event.key !== ACTIVE_EMPRESA_KEY) {
      return;
    }
    aplicarEmpresaActiva(opts.queryClient, getActiveEmpresaId(), avisarEmpresaActiva)
      .then(opts.alCambiar)
      .catch((err: unknown) => {
        logger.error({ err }, 'No se pudo seguir el cambio de empresa de otra pestaña');
      });
  };
  opts.ventana.addEventListener('storage', onStorage);
  return () => {
    opts.ventana.removeEventListener('storage', onStorage);
  };
}
