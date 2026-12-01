import { describe, expect, it } from 'vitest';
import {
  type DesistimientoDto,
  consecuenciaEnPalabras,
  estadoEnPalabras,
  seriaTardio,
  textoCausa,
} from './desistimiento.js';

const AHORA = new Date('2026-12-01T12:00:00.000Z');
const SIN_SUSPENSION = { hasta: null, en_revision: false, puntos: 0 };

function d(parcial: Partial<DesistimientoDto>): DesistimientoDto {
  return {
    id: 'des-1',
    tracking_code: 'BOO-DES001',
    origen: 'Coquimbo',
    destino: 'La Serena',
    desistido_en: '2026-12-01T10:00:00.000Z',
    tardio: true,
    no_presentacion: false,
    causa: null,
    tiene_respaldo: false,
    resolucion: null,
    ...parcial,
  };
}

describe('seriaTardio', () => {
  it('es tardío cuando faltan menos de 2 horas para el retiro, o ya empezó', () => {
    expect(seriaTardio('2026-12-01T13:59:00.000Z', AHORA)).toBe(true);
    expect(seriaTardio('2026-12-01T11:00:00.000Z', AHORA)).toBe(true);
  });
  it('no lo es con 2 horas o más, ni sin ventana', () => {
    expect(seriaTardio('2026-12-01T14:00:00.000Z', AHORA)).toBe(false);
    expect(seriaTardio(null, AHORA)).toBe(false);
    expect(seriaTardio('no es una fecha', AHORA)).toBe(false);
  });
});

describe('consecuenciaEnPalabras', () => {
  it('a tiempo no tiene consecuencia', () => {
    expect(
      consecuenciaEnPalabras({ tardio: false, cuenta: false, suspension: SIN_SUSPENSION }),
    ).toMatch(/no tiene consecuencia/);
  });
  it('tardío con causa: no cuenta mientras Booster revisa', () => {
    expect(
      consecuenciaEnPalabras({ tardio: true, cuenta: false, suspension: SIN_SUSPENSION }),
    ).toMatch(/no cuenta mientras Booster revisa tu respaldo/);
  });
  it('el primero es un aviso', () => {
    expect(
      consecuenciaEnPalabras({
        tardio: true,
        cuenta: true,
        suspension: { hasta: null, en_revision: false, puntos: 1 },
      }),
    ).toMatch(/queda como aviso/);
  });
  it('el segundo dice hasta cuándo, en hora de Santiago, y el tercero avisa la revisión', () => {
    const hasta = '2026-12-08T15:00:00.000Z';
    expect(
      consecuenciaEnPalabras({
        tardio: true,
        cuenta: true,
        suspension: { hasta, en_revision: false, puntos: 2 },
      }),
    ).toMatch(
      /^Es tu segundo desistimiento tardío en 90 días: tu empresa no recibe cargas de Booster Spot hasta el 8 de diciembre(,| a las) 12:00\.$/,
    );
    expect(
      consecuenciaEnPalabras({
        tardio: true,
        cuenta: true,
        suspension: { hasta, en_revision: true, puntos: 3 },
      }),
    ).toMatch(/tercer desistimiento.*Booster va a revisar la cuenta/);
  });
});

describe('estadoEnPalabras', () => {
  it('cubre cada combinación que el api puede entregar', () => {
    expect(estadoEnPalabras(d({ tardio: false }))).toBe('Desististe a tiempo. No cuenta.');
    expect(estadoEnPalabras(d({}))).toBe('Tardío, sin causa declarada: cuenta.');
    expect(estadoEnPalabras(d({ causa: 'corte_de_ruta', resolucion: 'pendiente' }))).toMatch(
      /Falta subir el respaldo/,
    );
    expect(
      estadoEnPalabras(
        d({ causa: 'corte_de_ruta', resolucion: 'pendiente', tiene_respaldo: true }),
      ),
    ).toMatch(/Booster lo está revisando/);
    expect(estadoEnPalabras(d({ causa: 'corte_de_ruta', resolucion: 'acreditada' }))).toMatch(
      /acreditada por Booster. No cuenta/,
    );
    expect(estadoEnPalabras(d({ causa: 'corte_de_ruta', resolucion: 'rechazada' }))).toMatch(
      /no acreditó la causa: cuenta/,
    );
    expect(estadoEnPalabras(d({ no_presentacion: true }))).toMatch(/Cuenta como dos/);
    expect(estadoEnPalabras(d({ no_presentacion: true, resolucion: 'acreditada' }))).toMatch(
      /lo revirtió: no cuenta/,
    );
  });
});

describe('textoCausa', () => {
  it('traduce las causas del ADR y deja pasar una desconocida', () => {
    expect(textoCausa('averia_o_accidente_vehiculo')).toBe('Avería o accidente del vehículo');
    expect(textoCausa('otra')).toBe('otra');
    expect(textoCausa(null)).toBeNull();
  });
});
