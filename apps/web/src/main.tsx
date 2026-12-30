import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { initAccent } from './hooks/use-accent-preset.js';
import { sincronizarEmpresaEntrePestanas } from './lib/empresa-entre-pestanas.js';
import { initErrorReporting, reportError } from './lib/error-reporting.js';
import { logger } from './lib/logger.js';
import { installPwaUpdate } from './lib/pwa-update.js';
import { registrarServiceWorker } from './lib/registrar-service-worker.js';
import { router } from './router.js';
import './styles.css';

// Aplica el acento guardado (registro producto, D1) antes del primer render
// para evitar el flash del acento default.
initAccent();

// ADR-074: sink de errores client-side. Sin VITE_SENTRY_DSN es no-op.
// Los listeners cubren lo que React NO atrapa (async/promesas fuera del
// árbol); los errores de render/effect van por defaultOnCatch del router.
initErrorReporting();
// El SW hace skipWaiting + clients.claim. Esta pestaña se recarga una vez
// en controllerchange y contesta el ping para que el SW no navegue además.
// El worker lo registra `registrarServiceWorker` (no el registerSW.js de
// vite-plugin-pwa), solo en el build y nunca con la IP como host.
if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    registrarServiceWorker({
      serviceWorker: navigator.serviceWorker,
      hostname: window.location.hostname,
      ventana: window,
      report: (error) => reportError(error),
    });
  }
  installPwaUpdate({
    serviceWorker: navigator.serviceWorker,
    reply: (message) => {
      navigator.serviceWorker.controller?.postMessage(message);
    },
    location: window.location,
    document,
    session: window.sessionStorage,
    report: (error) => {
      logger.warn({ err: error }, 'No se pudo actualizar el service worker');
    },
  });
}
window.addEventListener('error', (e) => reportError(e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => reportError(e.reason));

const queryClient = new QueryClient({
  // ADR-074: fallos de red/API que hoy mueren silenciosos en el cache.
  queryCache: new QueryCache({ onError: (error) => reportError(error) }),
  mutationCache: new MutationCache({ onError: (error) => reportError(error) }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (failureCount) => failureCount < 3,
    },
  },
});

// La empresa activa se guarda una vez por navegador: si cambia en otra
// pestaña, esta la sigue y vuelve al Inicio, igual que la pestaña donde se
// eligió (`.specs/cambio-de-cuenta-mismo-navegador` SC5).
sincronizarEmpresaEntrePestanas({
  queryClient,
  ventana: window,
  alCambiar: () => {
    if (window.location.pathname.startsWith('/app')) {
      void router.navigate({ to: '/app' });
    }
  },
});

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root not found');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>,
);
