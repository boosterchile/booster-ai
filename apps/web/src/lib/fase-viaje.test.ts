import { describe, expect, it } from 'vitest';
import {
  type FaseViaje,
  type RolFase,
  faseDeViaje,
  fechaConHora,
  horaCorta,
  textoEvidencia,
  textoFase,
} from './fase-viaje.js';

const ROLES: RolFase[] = ['conductor', 'transportista', 'generador', 'publico'];
const FASES: FaseViaje[] = ['proximo', 'en_camino', 'entregado'];

const datos = {
  origen: 'Coquimbo',
  destino: 'La Serena',
  retiradoEn: '2026-11-24T18:12:00.000Z',
  entregadoEn: '2026-11-24T19:48:00.000Z',
  conductor: 'Rosa Tapia',
  evidencia: {
    estado: 'en_destino',
    distancia_m: 40,
    con_evidencia_posicion: true,
    receptor_nombre: 'Marta Rojas',
  },
  conEvidenciaPosicion: true,
};

describe('faseDeViaje', () => {
  it('asignado, en proceso y entregado son las tres fases', () => {
    expect(faseDeViaje('asignado')).toBe('proximo');
    expect(faseDeViaje('en_proceso')).toBe('en_camino');
    expect(faseDeViaje('entregado')).toBe('entregado');
  });

  it('cualquier otro estado no tiene fase', () => {
    for (const estado of ['cancelado', 'expirado', 'esperando_match', 'borrador', '']) {
      expect(faseDeViaje(estado)).toBeNull();
    }
  });
});

describe('textoFase', () => {
  it.each(ROLES)('para %s el bloque cambia en cada fase', (rol) => {
    const titulos = FASES.map((fase) => textoFase(rol, fase, datos));
    expect(new Set(titulos.map((t) => t.titulo)).size + new Set(titulos.map((t) => t.rotulo)).size)
      // Título o rótulo distintos en las tres: al menos cuatro valores entre ambos.
      .toBeGreaterThanOrEqual(4);
    expect(new Set(titulos.map((t) => `${t.rotulo}|${t.titulo}`)).size).toBe(3);
  });

  it('conductor: próximo, en camino con la hora del retiro y entregado con quién recibió', () => {
    expect(textoFase('conductor', 'proximo', datos)).toEqual({
      rotulo: 'Tu próximo viaje',
      titulo: 'Coquimbo → La Serena',
      detalle: null,
    });
    expect(textoFase('conductor', 'en_camino', datos)).toEqual({
      rotulo: 'En camino · retiraste a las 15:12',
      titulo: 'Vas a La Serena',
      detalle: null,
    });
    expect(textoFase('conductor', 'entregado', datos)).toEqual({
      rotulo: 'Entregado · 24 nov a las 16:48',
      titulo: 'Coquimbo → La Serena',
      detalle: 'Recibió Marta Rojas. Confirmada a 40 m del destino.',
    });
  });

  it('transportista nombra a quien conduce, o «El conductor» si falta', () => {
    expect(textoFase('transportista', 'en_camino', datos).titulo).toBe(
      'Rosa Tapia va a La Serena.',
    );
    expect(textoFase('transportista', 'proximo', { ...datos, conductor: null }).titulo).toBe(
      'El conductor retira en Coquimbo.',
    );
    expect(textoFase('transportista', 'entregado', datos).titulo).toBe('Entregado en La Serena.');
  });

  it('generador: la frase habla de su carga', () => {
    expect(textoFase('generador', 'proximo', datos).titulo).toBe(
      'Tu carga tiene transportista. La retiran en Coquimbo.',
    );
    expect(textoFase('generador', 'en_camino', datos).titulo).toBe(
      'Tu carga va en camino a La Serena.',
    );
    expect(textoFase('generador', 'entregado', datos).titulo).toBe(
      'Tu carga llegó a La Serena el 24 nov a las 16:48.',
    );
    expect(textoFase('generador', 'entregado', { ...datos, entregadoEn: null }).titulo).toBe(
      'Tu carga llegó a La Serena.',
    );
  });

  it('una entrega lejos del destino se declara sin evidencia de posición a todos', () => {
    const lejos = {
      ...datos,
      evidencia: {
        estado: 'lejos',
        distancia_m: 12400,
        con_evidencia_posicion: false,
        receptor_nombre: null,
      },
      conEvidenciaPosicion: false,
    };
    for (const rol of ROLES) {
      expect(textoFase(rol, 'entregado', lejos).detalle).toContain('sin evidencia de posición');
    }
  });

  it('público: no nombra a quien recibió ni la distancia', () => {
    const t = textoFase('publico', 'entregado', datos);
    expect(t.titulo).toBe('Tu carga llegó.');
    expect(t.detalle).toBe('La entrega se confirmó en el destino.');
    expect(JSON.stringify(t)).not.toContain('Marta');
    expect(JSON.stringify(t)).not.toContain('40 m');
  });

  it('sin dato de evidencia no se afirma nada', () => {
    const sinDato = { ...datos, evidencia: null, conEvidenciaPosicion: null };
    for (const rol of ROLES) {
      expect(textoFase(rol, 'entregado', sinDato).detalle).toBeNull();
    }
  });

  it('sin hora de retiro el rótulo queda sin hora', () => {
    expect(textoFase('conductor', 'en_camino', { ...datos, retiradoEn: null }).rotulo).toBe(
      'En camino',
    );
  });
});

describe('textoEvidencia', () => {
  it('con evidencia y sin distancia', () => {
    expect(
      textoEvidencia({
        estado: 'en_destino',
        distancia_m: null,
        con_evidencia_posicion: true,
        receptor_nombre: null,
      }),
    ).toBe('Confirmada en el destino.');
  });
  it('sin dato', () => {
    expect(textoEvidencia(null)).toBeNull();
  });
  it('con foto lo dice, haya o no evidencia de posición', () => {
    const base = { estado: 'en_destino', receptor_nombre: null, tiene_foto: true };
    expect(textoEvidencia({ ...base, distancia_m: 40, con_evidencia_posicion: true })).toBe(
      'Confirmada a 40 m del destino, con foto.',
    );
    expect(textoEvidencia({ ...base, distancia_m: null, con_evidencia_posicion: true })).toBe(
      'Confirmada en el destino, con foto.',
    );
    expect(
      textoEvidencia({
        ...base,
        estado: 'lejos',
        distancia_m: 9000,
        con_evidencia_posicion: false,
      }),
    ).toBe('Entrega sin evidencia de posición, con foto.');
  });
});

describe('horas', () => {
  it('fecha inválida o ausente da null', () => {
    expect(horaCorta('no-es-fecha')).toBeNull();
    expect(horaCorta(null)).toBeNull();
    expect(fechaConHora(undefined)).toBeNull();
  });
});
