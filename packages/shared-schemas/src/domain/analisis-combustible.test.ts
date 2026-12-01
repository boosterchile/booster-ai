import { describe, expect, it } from 'vitest';
import {
  CARGAS_PARA_CALIBRAR,
  type DeteccionFuente,
  dejoDeEnviarContador,
  fuenteProvisionadaDe,
  lecturaParaCliente,
} from './analisis-combustible.js';

function deteccion(
  fuente: DeteccionFuente['fuente'],
  contador: Partial<DeteccionFuente['contador']> = {},
): DeteccionFuente {
  const conContador = fuente === 'contador_y_nivel' || fuente === 'contador';
  const conNivel = fuente === 'contador_y_nivel' || fuente === 'nivel';
  return {
    fuente,
    puntos: 100_000,
    contador: {
      detectado: conContador,
      porcentaje_puntos: conContador ? 100 : 0,
      ultima_lectura_en: conContador ? '2026-12-01T17:00:00.000Z' : null,
      avance_l: conContador ? 4000 : null,
      ...contador,
    },
    nivel: {
      detectado: conNivel,
      porcentaje_puntos: conNivel ? 100 : 0,
      ultima_lectura_en: conNivel ? '2026-12-01T17:00:00.000Z' : null,
      valores_distintos: conNivel ? 90 : 0,
    },
  };
}

describe('fuenteProvisionadaDe (trayectos, entrega 2)', () => {
  it('con contador, los trayectos leen el contador (83)', () => {
    expect(fuenteProvisionadaDe(deteccion('contador_y_nivel'))).toBe('83');
    expect(fuenteProvisionadaDe(deteccion('contador'))).toBe('83');
  });

  it('solo con nivel, los trayectos leen el nivel (89)', () => {
    expect(fuenteProvisionadaDe(deteccion('nivel'))).toBe('89');
  });

  it('sin combustible o sin análisis, los trayectos no inventan litros', () => {
    expect(fuenteProvisionadaDe(deteccion('ninguna'))).toBe('sin_sensor');
    expect(fuenteProvisionadaDe(null)).toBe('sin_sensor');
  });
});

describe('dejoDeEnviarContador (página Flota)', () => {
  it('avisa si el contador avanzó en la ventana pero ya no se detecta', () => {
    expect(
      dejoDeEnviarContador(
        deteccion('nivel', {
          porcentaje_puntos: 60,
          ultima_lectura_en: '2026-11-20T10:00:00.000Z',
          avance_l: 900,
        }),
      ),
    ).toBe(true);
  });

  it('no avisa si el camión nunca mandó un contador que avanzara', () => {
    expect(dejoDeEnviarContador(deteccion('ninguna'))).toBe(false);
    // RCPC20: unos pocos puntos con el contador en 0.
    expect(
      dejoDeEnviarContador(
        deteccion('ninguna', {
          porcentaje_puntos: 1.6,
          ultima_lectura_en: '2026-12-01T16:37:18.000Z',
          avance_l: 0,
        }),
      ),
    ).toBe(false);
  });

  it('no avisa si el contador se sigue detectando', () => {
    expect(dejoDeEnviarContador(deteccion('contador_y_nivel'))).toBe(false);
  });
});

describe('lecturaParaCliente (D1)', () => {
  it('con contador, el cliente ve los litros del contador', () => {
    expect(lecturaParaCliente({ fuente_detectada: deteccion('contador'), origen: 'camion' })).toBe(
      'contador',
    );
    expect(
      lecturaParaCliente({ fuente_detectada: deteccion('contador_y_nivel'), origen: 'declarada' }),
    ).toBe('contador');
  });

  it('solo con nivel, los litros se muestran recién calibrados con las cargas', () => {
    expect(lecturaParaCliente({ fuente_detectada: deteccion('nivel'), origen: 'cargas' })).toBe(
      'nivel_calibrado',
    );
    expect(lecturaParaCliente({ fuente_detectada: deteccion('nivel'), origen: 'declarada' })).toBe(
      'nivel_sin_calibrar',
    );
    expect(lecturaParaCliente({ fuente_detectada: deteccion('nivel'), origen: 'ninguna' })).toBe(
      'nivel_sin_calibrar',
    );
  });

  it('sin combustible detectado, no hay lectura', () => {
    expect(
      lecturaParaCliente({ fuente_detectada: deteccion('ninguna'), origen: 'declarada' }),
    ).toBe('sin_combustible');
  });

  it('pide 3 cargas para calibrar, como el método', () => {
    expect(CARGAS_PARA_CALIBRAR).toBe(3);
  });
});
