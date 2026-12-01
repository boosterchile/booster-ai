import { describe, expect, it } from 'vitest';
import { esPostulacion, leerPrecioNeto, pideOfertas } from './postulacion.js';

describe('formas en que el generador elige', () => {
  it('«Elijo yo» y «Pido ofertas» son postulación; las demás no', () => {
    expect(esPostulacion({ forma_asignacion: 'elijo_yo' })).toBe(true);
    expect(esPostulacion({ forma_asignacion: 'pido_ofertas' })).toBe(true);
    expect(esPostulacion({ forma_asignacion: 'automatica' })).toBe(false);
    expect(esPostulacion({ forma_asignacion: 'directa' })).toBe(false);
    expect(esPostulacion({})).toBe(false);
  });

  it('solo «Pido ofertas» pide precio', () => {
    expect(pideOfertas({ forma_asignacion: 'pido_ofertas' })).toBe(true);
    expect(pideOfertas({ forma_asignacion: 'elijo_yo' })).toBe(false);
  });
});

describe('leerPrecioNeto', () => {
  it('acepta el monto con puntos de miles, espacios y signo peso', () => {
    expect(leerPrecioNeto('95000', null)).toEqual({ ok: true, valor: 95_000 });
    expect(leerPrecioNeto('$ 95.000', null)).toEqual({ ok: true, valor: 95_000 });
    expect(leerPrecioNeto(' 1.250.000 ', 2_000_000)).toEqual({ ok: true, valor: 1_250_000 });
  });

  it('el tope se acepta; un peso más, no, y el mensaje dice el máximo', () => {
    expect(leerPrecioNeto('95000', 95_000)).toEqual({ ok: true, valor: 95_000 });
    const sobre = leerPrecioNeto('95001', 95_000);
    expect(sobre.ok).toBe(false);
    expect(sobre).toMatchObject({ mensaje: expect.stringContaining('95.000') });
  });

  it.each(['', '   ', 'abc', '95,5', '-100', '0', '12k'])('«%s» no es un monto', (texto) => {
    expect(leerPrecioNeto(texto, null).ok).toBe(false);
  });
});
