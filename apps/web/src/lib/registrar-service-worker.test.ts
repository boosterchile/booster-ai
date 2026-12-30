import { describe, expect, it, vi } from 'vitest';
import {
  SERVICE_WORKER_URL,
  debeRegistrarServiceWorker,
  registrarServiceWorker,
} from './registrar-service-worker.js';

describe('debeRegistrarServiceWorker', () => {
  it.each(['app.boosterchile.com', 'localhost', '127-0-0-1.nip.io'])('registra en %s', (host) => {
    expect(debeRegistrarServiceWorker(host)).toBe(true);
  });

  it.each(['34.36.187.195', '127.0.0.1', '[::1]', '::1', '2600:1900:4000::1', ''])(
    'no registra en %s',
    (host) => {
      expect(debeRegistrarServiceWorker(host)).toBe(false);
    },
  );
});

function armar(hostname: string, register: () => Promise<unknown>) {
  const listeners: Array<() => void> = [];
  const report = vi.fn();
  const registerMock = vi.fn(register);
  const registrado = registrarServiceWorker({
    serviceWorker: { register: registerMock },
    hostname,
    ventana: { addEventListener: (_type, listener) => listeners.push(listener) },
    report,
  });
  const cargar = async (): Promise<void> => {
    for (const l of listeners) {
      l();
    }
    await Promise.resolve();
    await Promise.resolve();
  };
  return { registrado, registerMock, report, cargar, listeners };
}

describe('registrarServiceWorker', () => {
  it('en el dominio registra /sw.js con scope / al cargar la ventana', async () => {
    const r = armar('app.boosterchile.com', () => Promise.resolve({}));
    expect(r.registrado).toBe(true);
    expect(r.registerMock).not.toHaveBeenCalled();
    await r.cargar();
    expect(r.registerMock).toHaveBeenCalledWith(SERVICE_WORKER_URL, { scope: '/' });
    expect(r.report).not.toHaveBeenCalled();
  });

  it('en la IP del balanceador no registra ni engancha el load', async () => {
    const r = armar('34.36.187.195', () => Promise.resolve({}));
    expect(r.registrado).toBe(false);
    expect(r.listeners).toHaveLength(0);
    await r.cargar();
    expect(r.registerMock).not.toHaveBeenCalled();
  });

  it('un registro que falla en un host válido se informa', async () => {
    const error = new DOMException('Failed to register a ServiceWorker', 'SecurityError');
    const r = armar('app.boosterchile.com', () => Promise.reject(error));
    await r.cargar();
    expect(r.report).toHaveBeenCalledWith(error);
  });
});
