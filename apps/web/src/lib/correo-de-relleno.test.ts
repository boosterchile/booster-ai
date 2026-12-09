import { describe, expect, it } from 'vitest';
import { esCorreoDeRelleno } from './correo-de-relleno.js';

describe('esCorreoDeRelleno', () => {
  it.each([
    'pending-rut-123456785@boosterchile.invalid',
    'users+123456785@boosterchile.invalid',
    'drivers+123456785@BoosterChile.invalid ',
  ])('%s es de relleno', (correo) => {
    expect(esCorreoDeRelleno(correo)).toBe(true);
  });

  it.each(['persona@empresa.cl', 'p***@empresa.cl', 'alguien@boosterchile.com'])(
    '%s es un correo real',
    (correo) => {
      expect(esCorreoDeRelleno(correo)).toBe(false);
    },
  );
});
