import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLAVE_PREFERENCIAS,
  quitarPreferenciasConductor,
} from '../services/preferencias-conductor.js';
import { usePreferenciasConductor } from './use-preferencias-conductor.js';

const html = () => document.documentElement;

beforeEach(() => {
  window.localStorage.clear();
  quitarPreferenciasConductor();
  vi.restoreAllMocks();
});

describe('usePreferenciasConductor', () => {
  it('al montar aplica lo guardado y al desmontar deja <html> como estaba', () => {
    window.localStorage.setItem(
      CLAVE_PREFERENCIAS,
      JSON.stringify({ letra: 'grande', color: 'rojo-led', contrasteAlto: true, voz: 'animada' }),
    );
    const { result, unmount } = renderHook(() => usePreferenciasConductor());
    expect(result.current.preferencias.letra).toBe('grande');
    expect(html().getAttribute('data-letra-conductor')).toBe('grande');
    expect(html().getAttribute('data-color-conductor')).toBe('rojo-led');
    expect(html().getAttribute('data-contraste-conductor')).toBe('alto');
    unmount();
    expect(html().hasAttribute('data-letra-conductor')).toBe(false);
    expect(html().hasAttribute('data-color-conductor')).toBe(false);
    expect(html().hasAttribute('data-contraste-conductor')).toBe(false);
  });

  it('cambiar aplica al instante, guarda y conserva lo demás', () => {
    const { result } = renderHook(() => usePreferenciasConductor());
    act(() => result.current.cambiar({ letra: 'muy-grande' }));
    act(() => result.current.cambiar({ contrasteAlto: true }));
    expect(html().getAttribute('data-letra-conductor')).toBe('muy-grande');
    expect(html().getAttribute('data-contraste-conductor')).toBe('alto');
    expect(result.current.guardado).toBe(true);
    expect(JSON.parse(window.localStorage.getItem(CLAVE_PREFERENCIAS) ?? '{}')).toEqual({
      letra: 'muy-grande',
      color: 'booster',
      contrasteAlto: true,
      voz: 'tranquila',
    });
  });

  it('una pantalla nueva del mismo teléfono parte con lo elegido', () => {
    const primera = renderHook(() => usePreferenciasConductor());
    act(() => primera.result.current.cambiar({ letra: 'grande' }));
    primera.unmount();
    const segunda = renderHook(() => usePreferenciasConductor());
    expect(segunda.result.current.preferencias.letra).toBe('grande');
    expect(html().getAttribute('data-letra-conductor')).toBe('grande');
  });

  it('si no se pudo guardar, lo avisa y el cambio igual se aplica', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError');
    });
    const { result } = renderHook(() => usePreferenciasConductor());
    act(() => result.current.cambiar({ letra: 'grande' }));
    expect(result.current.guardado).toBe(false);
    expect(html().getAttribute('data-letra-conductor')).toBe('grande');
  });
});
