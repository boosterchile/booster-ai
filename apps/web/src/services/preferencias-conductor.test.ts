import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLAVE_PREFERENCIAS,
  PREFERENCIAS_POR_DEFECTO,
  aplicarPreferenciasConductor,
  guardarPreferenciasConductor,
  leerPreferenciasConductor,
  perfilDeVoz,
  quitarPreferenciasConductor,
} from './preferencias-conductor.js';

const html = () => document.documentElement;

beforeEach(() => {
  window.localStorage.clear();
  quitarPreferenciasConductor();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('preferencias del conductor — guardar y leer', () => {
  it('sin nada guardado entrega los valores normales', () => {
    expect(leerPreferenciasConductor()).toEqual(PREFERENCIAS_POR_DEFECTO);
    expect(PREFERENCIAS_POR_DEFECTO).toEqual({
      letra: 'normal',
      color: 'booster',
      contrasteAlto: false,
      voz: 'tranquila',
    });
  });

  it('lo guardado se lee igual', () => {
    const elegidas = {
      letra: 'muy-grande',
      color: 'azul-led',
      contrasteAlto: true,
      voz: 'animada',
    } as const;
    expect(guardarPreferenciasConductor(elegidas)).toBe(true);
    expect(leerPreferenciasConductor()).toEqual(elegidas);
  });

  it('un campo que no se entiende no borra los demás', () => {
    window.localStorage.setItem(
      CLAVE_PREFERENCIAS,
      JSON.stringify({ letra: 'grande', color: 'verde-led', contrasteAlto: 'si', voz: 'animada' }),
    );
    expect(leerPreferenciasConductor()).toEqual({
      letra: 'grande',
      color: 'booster',
      contrasteAlto: false,
      voz: 'animada',
    });
  });

  it('algo que no es JSON, o no es un objeto, vuelve a los valores normales', () => {
    window.localStorage.setItem(CLAVE_PREFERENCIAS, '{letra');
    expect(leerPreferenciasConductor()).toEqual(PREFERENCIAS_POR_DEFECTO);
    window.localStorage.setItem(CLAVE_PREFERENCIAS, '"grande"');
    expect(leerPreferenciasConductor()).toEqual(PREFERENCIAS_POR_DEFECTO);
  });

  it('si el teléfono no deja guardar, lo dice con false y no lanza', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError');
    });
    expect(guardarPreferenciasConductor(PREFERENCIAS_POR_DEFECTO)).toBe(false);
  });

  it('si el teléfono no deja leer, entrega los valores normales', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('SecurityError');
    });
    expect(leerPreferenciasConductor()).toEqual(PREFERENCIAS_POR_DEFECTO);
  });
});

describe('preferencias del conductor — atributos en <html>', () => {
  it('los valores normales no dejan ningún atributo', () => {
    aplicarPreferenciasConductor(PREFERENCIAS_POR_DEFECTO);
    expect(html().dataset.letraConductor).toBeUndefined();
    expect(html().dataset.colorConductor).toBeUndefined();
    expect(html().dataset.contrasteConductor).toBeUndefined();
  });

  it('aplica letra, color y contraste, y quitar los retira', () => {
    aplicarPreferenciasConductor({
      letra: 'muy-grande',
      color: 'negro',
      contrasteAlto: true,
      voz: 'tranquila',
    });
    expect(html().getAttribute('data-letra-conductor')).toBe('muy-grande');
    expect(html().getAttribute('data-color-conductor')).toBe('negro');
    expect(html().getAttribute('data-contraste-conductor')).toBe('alto');
    quitarPreferenciasConductor();
    expect(html().hasAttribute('data-letra-conductor')).toBe(false);
    expect(html().hasAttribute('data-color-conductor')).toBe(false);
    expect(html().hasAttribute('data-contraste-conductor')).toBe(false);
  });
});

describe('perfilDeVoz', () => {
  it('la animada va más rápido y más aguda que la tranquila', () => {
    const tranquila = perfilDeVoz('tranquila');
    const animada = perfilDeVoz('animada');
    expect(animada.rate).toBeGreaterThan(tranquila.rate);
    expect(animada.pitch).toBeGreaterThan(tranquila.pitch);
  });
});
