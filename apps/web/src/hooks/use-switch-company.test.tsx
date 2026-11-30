import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getActiveEmpresaId } from '../lib/api-client.js';
import type { MeResponse } from './use-me.js';
import { conEmpresaActiva, useSwitchCompany } from './use-switch-company.js';

function makeWrapper(client = new QueryClient()) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('useSwitchCompany', () => {
  it('switchTo setea activeEmpresaId en localStorage', async () => {
    const { result } = renderHook(() => useSwitchCompany(), { wrapper: makeWrapper() });
    expect(result.current.isPending).toBe(false);
    await act(async () => {
      await result.current.switchTo('emp-nueva');
    });
    expect(getActiveEmpresaId()).toBe('emp-nueva');
    await waitFor(() => expect(result.current.isPending).toBe(false));
  });

  it('borra la caché de la empresa anterior y conserva /me para refetchearlo', async () => {
    const client = new QueryClient();
    client.setQueryData(['vehiculos', 'emp-a'], [{ id: 'v-a' }]);
    client.setQueryData(['cargas', 'emp-a'], [{ id: 'c-a' }]);
    client.setQueryData(['me'], {
      needs_onboarding: false,
      memberships: [],
      active_membership: { empresa: { id: 'emp-a' } },
    });
    const { result } = renderHook(() => useSwitchCompany(), { wrapper: makeWrapper(client) });

    await act(async () => {
      await result.current.switchTo('emp-b');
    });

    expect(client.getQueryData(['vehiculos', 'emp-a'])).toBeUndefined();
    expect(client.getQueryData(['cargas', 'emp-a'])).toBeUndefined();
    // /me no se borra (evitaría un flash de "sin sesión"), se marca para refetch.
    expect(client.getQueryData(['me'])).toBeDefined();
    expect(client.getQueryState(['me'])?.isInvalidated).toBe(true);
    expect(getActiveEmpresaId()).toBe('emp-b');
  });

  it('deja activa la membresía de la empresa nueva antes de que responda /me', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const membresia = (id: string) => ({ id: `m-${id}`, status: 'activa', empresa: { id } });
    client.setQueryData(['me'], {
      needs_onboarding: false,
      memberships: [membresia('emp-a'), membresia('emp-b')],
      active_membership: membresia('emp-a'),
      ficha_conductor_mismo_rut: true,
    });
    const { result } = renderHook(() => useSwitchCompany(), { wrapper: makeWrapper(client) });
    await act(async () => {
      await result.current.switchTo('emp-b');
    });
    const me = client.getQueryData<{
      active_membership: { empresa: { id: string } };
      ficha_conductor_mismo_rut: boolean;
    }>(['me']);
    expect(me?.active_membership.empresa.id).toBe('emp-b');
    expect(me?.ficha_conductor_mismo_rut).toBe(false);
    expect(client.getQueryState(['me'])?.isInvalidated).toBe(true);
  });

  it('una empresa que no está entre las membresías no cambia la activa', () => {
    const me = {
      needs_onboarding: false,
      memberships: [{ id: 'm-a', status: 'activa', empresa: { id: 'emp-a' } }],
      active_membership: { id: 'm-a', status: 'activa', empresa: { id: 'emp-a' } },
    } as unknown as MeResponse;
    expect(conEmpresaActiva(me, 'emp-z')).toBe(me);
    expect(conEmpresaActiva(undefined, 'emp-a')).toBeUndefined();
  });

  it('no refetchea las claves de la empresa anterior con el header nuevo', async () => {
    const client = new QueryClient();
    const fetchSpy = vi.fn(async () => [{ id: 'v-a' }]);
    client.setQueryData(['vehiculos', 'emp-a'], [{ id: 'v-a' }]);
    client
      .getQueryCache()
      .find({ queryKey: ['vehiculos', 'emp-a'] })
      ?.setOptions({
        queryKey: ['vehiculos', 'emp-a'],
        queryFn: fetchSpy,
      });
    const { result } = renderHook(() => useSwitchCompany(), { wrapper: makeWrapper(client) });

    await act(async () => {
      await result.current.switchTo('emp-b');
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(client.getQueryCache().find({ queryKey: ['vehiculos', 'emp-a'] })).toBeUndefined();
  });
});
