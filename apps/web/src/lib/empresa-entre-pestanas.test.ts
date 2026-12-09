import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./firebase.js', () => ({ firebaseAuth: { currentUser: null } }));

const { subscribeActiveEmpresaId } = await import('./api-client.js');
const { sincronizarEmpresaEntrePestanas } = await import('./empresa-entre-pestanas.js');

// .specs/cambio-de-cuenta-mismo-navegador SC5

const ME = {
  needs_onboarding: false,
  user: { id: 'u' },
  memberships: [
    { id: 'm1', status: 'activa', empresa: { id: 'emp-1' } },
    { id: 'm2', status: 'activa', empresa: { id: 'emp-2' } },
  ],
  active_membership: { id: 'm1', status: 'activa', empresa: { id: 'emp-1' } },
};

/** Lo que hace el navegador en ESTA pestaña cuando otra escribe la clave. */
function otraPestanaEscribe(key: string | null, newValue: string | null, oldValue: string | null) {
  if (key !== null) {
    if (newValue === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, newValue);
    }
  }
  window.dispatchEvent(new StorageEvent('storage', { key, newValue, oldValue }));
}

let queryClient: QueryClient;
let alCambiar: ReturnType<typeof vi.fn<() => void>>;
let baja: () => void;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('booster.activeEmpresaId', 'emp-1');
  queryClient = new QueryClient();
  queryClient.setQueryData(['me'], ME);
  queryClient.setQueryData(['vehiculos', 'emp-1'], [{ id: 'v1' }]);
  alCambiar = vi.fn<() => void>();
  baja = sincronizarEmpresaEntrePestanas({ queryClient, ventana: window, alCambiar });
});

afterEach(() => {
  baja();
  queryClient.clear();
});

describe('sincronizarEmpresaEntrePestanas', () => {
  it('otra pestaña cambia de empresa: se borra la caché salvo me y se avisa', async () => {
    const listener = vi.fn();
    const quitar = subscribeActiveEmpresaId(listener);
    otraPestanaEscribe('booster.activeEmpresaId', 'emp-2', 'emp-1');
    await vi.waitFor(() => expect(alCambiar).toHaveBeenCalledTimes(1));
    expect(listener).toHaveBeenCalled();
    expect(queryClient.getQueryData(['vehiculos', 'emp-1'])).toBeUndefined();
    expect(queryClient.getQueryData(['me'])).toBeDefined();
    quitar();
  });

  it('me pasa a la membresía de la empresa nueva y queda por pedir de nuevo', async () => {
    otraPestanaEscribe('booster.activeEmpresaId', 'emp-2', 'emp-1');
    await vi.waitFor(() => expect(alCambiar).toHaveBeenCalledTimes(1));
    const me = queryClient.getQueryData<typeof ME>(['me']);
    expect(me?.active_membership.empresa.id).toBe('emp-2');
    expect(queryClient.getQueryState(['me'])?.isInvalidated).toBe(true);
  });

  it('otra pestaña borra la empresa (salir): también se limpia', async () => {
    otraPestanaEscribe('booster.activeEmpresaId', null, 'emp-1');
    await vi.waitFor(() => expect(alCambiar).toHaveBeenCalledTimes(1));
    expect(queryClient.getQueryData(['vehiculos', 'emp-1'])).toBeUndefined();
  });

  it('otra pestaña vacía todo el almacenamiento (key null): también se limpia', async () => {
    localStorage.clear();
    otraPestanaEscribe(null, null, null);
    await vi.waitFor(() => expect(alCambiar).toHaveBeenCalledTimes(1));
    expect(queryClient.getQueryData(['vehiculos', 'emp-1'])).toBeUndefined();
  });

  it('otra clave de localStorage no hace nada', async () => {
    otraPestanaEscribe('booster.accent', 'verde', null);
    await Promise.resolve();
    expect(alCambiar).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(['vehiculos', 'emp-1'])).toEqual([{ id: 'v1' }]);
  });

  it('después de darse de baja no escucha', async () => {
    baja();
    otraPestanaEscribe('booster.activeEmpresaId', 'emp-2', 'emp-1');
    await Promise.resolve();
    expect(alCambiar).not.toHaveBeenCalled();
  });
});
