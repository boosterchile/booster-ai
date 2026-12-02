import { describe, expect, it } from 'vitest';
import {
  type HechosPrimerViaje,
  armarPrimerViaje,
  primerViajeRespuestaSchema,
  tipoPrimerViaje,
} from './primer-viaje.js';

const NADA: HechosPrimerViaje = {
  camion: false,
  conductor: false,
  viaje: false,
  carga: false,
  tomada: false,
  certificado: false,
};

describe('tipoPrimerViaje', () => {
  it('con un solo rol, el de ese rol', () => {
    const flota = { camion: false, conductor: false };
    expect(tipoPrimerViaje({ transportista: true, generador: false }, flota)).toBe('transportista');
    expect(tipoPrimerViaje({ transportista: false, generador: true }, flota)).toBe('generador');
  });

  it('con los dos roles: transportista si tiene camiones o conductores; si no, generador', () => {
    const ambos = { transportista: true, generador: true };
    expect(tipoPrimerViaje(ambos, { camion: false, conductor: false })).toBe('generador');
    expect(tipoPrimerViaje(ambos, { camion: true, conductor: false })).toBe('transportista');
    expect(tipoPrimerViaje(ambos, { camion: false, conductor: true })).toBe('transportista');
  });

  it('sin ningún rol no hay pasos', () => {
    expect(
      tipoPrimerViaje(
        { transportista: false, generador: false },
        { camion: true, conductor: true },
      ),
    ).toBeNull();
  });
});

describe('armarPrimerViaje', () => {
  it('la transportista tiene cuatro pasos en orden', () => {
    const r = armarPrimerViaje('transportista', { ...NADA, camion: true });
    expect(r.pasos).toEqual([
      { clave: 'camion', hecho: true },
      { clave: 'conductor', hecho: false },
      { clave: 'viaje', hecho: false },
      { clave: 'certificado', hecho: false },
    ]);
    expect(r.completo).toBe(false);
    expect(primerViajeRespuestaSchema.parse(r)).toEqual(r);
  });

  it('el generador tiene tres pasos y queda completo con el certificado', () => {
    const r = armarPrimerViaje('generador', {
      ...NADA,
      carga: true,
      tomada: true,
      certificado: true,
    });
    expect(r.pasos.map((p) => p.clave)).toEqual(['carga', 'tomada', 'certificado']);
    expect(r.completo).toBe(true);
  });

  it('el schema rechaza una clave desconocida y una lista vacía', () => {
    expect(
      primerViajeRespuestaSchema.safeParse({
        tipo: 'generador',
        pasos: [{ clave: 'otro', hecho: true }],
        completo: true,
      }).success,
    ).toBe(false);
    expect(
      primerViajeRespuestaSchema.safeParse({ tipo: 'generador', pasos: [], completo: false })
        .success,
    ).toBe(false);
  });
});
