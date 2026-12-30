/**
 * Registro del service worker de la PWA. Reemplaza al `registerSW.js` que
 * inyectaba vite-plugin-pwa (`injectRegister: 'auto'`), que registraba
 * `/sw.js` con scope `/` en el `load` de la ventana sin mirar el host.
 *
 * Abierta por la IP del balanceador (`https://34.36.187.195/`), el
 * certificado no calza con el host y el navegador rechaza el registro con
 * `SecurityError`, que llegaba a Sentry como promesa no atrapada. Un host IP
 * no es una instalación válida de la PWA: ahí no se registra.
 */

export const SERVICE_WORKER_URL = '/sw.js';

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** `false` si el host es una IP (v4, o v6 con o sin corchetes). */
export function debeRegistrarServiceWorker(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (host === '') {
    return false;
  }
  if (IPV4.test(host)) {
    return false;
  }
  // IPv6: `[::1]` en `location.hostname`, o con `:` sin corchetes.
  if (host.startsWith('[') || host.includes(':')) {
    return false;
  }
  return true;
}

export interface RegistroServiceWorkerEnv {
  serviceWorker: {
    register: (url: string, options: { scope: string }) => Promise<unknown>;
  };
  hostname: string;
  ventana: { addEventListener: (type: 'load', listener: () => void) => void };
  /** Un registro que falla en un host válido se informa; no se traga. */
  report: (error: unknown) => void;
}

/** Registra el worker en el `load`, igual que `registerSW.js`. */
export function registrarServiceWorker(env: RegistroServiceWorkerEnv): boolean {
  if (!debeRegistrarServiceWorker(env.hostname)) {
    return false;
  }
  env.ventana.addEventListener('load', () => {
    env.serviceWorker.register(SERVICE_WORKER_URL, { scope: '/' }).catch(env.report);
  });
  return true;
}
