import { describe, expect, it } from 'vitest';
import {
  type AnalisisCombustible,
  CARGAS_PARA_CALIBRAR,
  type DeteccionFuente,
  TEXTO_LECTURA_COMBUSTIBLE,
  TEXTO_REGISTRAR_CARGAS,
  capacidadParaLitrosDe,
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
    lecturas_recientes: 500,
    en_movimiento: true,
    dejo_de_enviar_en: null,
    contador: {
      detectado: conContador,
      porcentaje_recientes: conContador ? 100 : 0,
      ultima_lectura_en: conContador ? '2026-12-01T17:00:00.000Z' : null,
      avance_l: conContador ? 4000 : null,
      ...contador,
    },
    nivel: {
      detectado: conNivel,
      porcentaje_recientes: conNivel ? 100 : 0,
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

describe('TEXTO_LECTURA_COMBUSTIBLE (.specs/combustible-claro)', () => {
  it('un estado, un texto, igual en todas las pantallas', () => {
    expect(TEXTO_LECTURA_COMBUSTIBLE).toEqual({
      contador: 'Mide el consumo del motor',
      nivel_calibrado: 'Mide el nivel del estanque',
      nivel_sin_calibrar: 'Mide el nivel del estanque',
      sin_combustible: 'El equipo no envía combustible',
    });
    expect(TEXTO_REGISTRAR_CARGAS).toBe('Registra 3 cargas para ver los litros');
  });

  it('ningún texto nombra sensores, IO ni la marca del equipo', () => {
    for (const texto of [...Object.values(TEXTO_LECTURA_COMBUSTIBLE), TEXTO_REGISTRAR_CARGAS]) {
      expect(texto).not.toMatch(/sensor|teltonika|\bIO\b|fuente CAN/i);
    }
  });
});

describe('capacidadParaLitrosDe (.specs/combustible-claro, entrega 3)', () => {
  function calibracion(
    origen: AnalisisCombustible['calibracion']['origen'],
    capacidadImplicita: number | null,
    capacidadDeclarada: number | null = 600,
  ): Pick<AnalisisCombustible, 'calibracion'> {
    return {
      calibracion: {
        litros_por_punto: capacidadImplicita != null ? capacidadImplicita / 100 : null,
        origen,
        ciclos: 3,
        capacidad_implicita_l: capacidadImplicita,
        capacidad_declarada_l: capacidadDeclarada,
        revisar_capacidad: false,
        litros_por_punto_marcha: null,
        comprobada: true,
        ruido_puntos: 1,
        sigma_puntos: 0.5,
      },
    };
  }

  it('los litros del nivel salen de la calibración por cargas o por el contador', () => {
    expect(capacidadParaLitrosDe(calibracion('cargas', 540))).toBe(540);
    expect(capacidadParaLitrosDe(calibracion('camion', 498))).toBe(498);
  });

  it('nunca de la capacidad declarada: sin calibración no hay litros del nivel', () => {
    expect(capacidadParaLitrosDe(calibracion('declarada', 600))).toBeNull();
    expect(capacidadParaLitrosDe(calibracion('ninguna', null))).toBeNull();
    expect(capacidadParaLitrosDe(null)).toBeNull();
  });

  it('una calibración sin capacidad implícita usable no da litros', () => {
    expect(capacidadParaLitrosDe(calibracion('cargas', null))).toBeNull();
    expect(capacidadParaLitrosDe(calibracion('cargas', 0))).toBeNull();
  });
});
