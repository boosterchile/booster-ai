import { describe, expect, it } from 'vitest';
import {
  type PuntoRecorrido,
  type TramoRecorrido,
  distanciaM,
  tramosRecorrido,
} from '../src/tramos-recorrido.js';
import { DIA_DESDE, DIA_HASTA, recorridoUnDia } from './recorrido-un-dia.js';

const MIN = 60_000;

/** La hora de Chile del fixture (UTC−3 ese día), como «HH:MM». */
function hora(ms: number): string {
  return new Date(ms - 3 * 60 * MIN).toISOString().slice(11, 16);
}

function resumen(t: TramoRecorrido): string {
  const tipo = t.tipo === 'detenido' ? 'det' : 'mov';
  return `${tipo} ${hora(t.desdeMs)}-${hora(t.hastaMs)}`;
}

/** Un punto a `metrosNorte` del origen, `minuto` minutos después del inicio. */
function punto(minuto: number, metrosNorte: number, speedKmh = 0): PuntoRecorrido {
  return { tMs: minuto * MIN, lat: -30 + metrosNorte / 111_195, lng: -71, speedKmh };
}

describe('tramosRecorrido: un día real', () => {
  // Referencia: el informe hecho a mano el 2026-12-14, calculado fuera del repo.
  const { tramos, sinDatos } = tramosRecorrido(recorridoUnDia(), {
    desdeMs: DIA_DESDE.getTime(),
    hastaMs: DIA_HASTA.getTime(),
  });

  it('da 11 tramos: 6 detenciones y 5 en movimiento, alternados', () => {
    expect(tramos.map(resumen)).toEqual([
      'det 00:10-05:55',
      'mov 05:55-07:15',
      'det 07:15-08:18',
      'mov 08:18-08:23',
      'det 08:23-08:40',
      'mov 08:40-08:57',
      'det 08:57-09:22',
      'mov 09:22-09:28',
      'det 09:28-10:11',
      'mov 10:11-11:51',
      'det 11:51-17:07',
    ]);
    expect(tramos.filter((t) => t.tipo === 'detenido').map((t) => t.numero)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
  });

  it('los tramos en movimiento suman 216,3 km', () => {
    const km = tramos.reduce((suma, t) => suma + (t.tipo === 'movimiento' ? t.km : 0), 0);
    expect(km).toBeGreaterThan(215.8);
    expect(km).toBeLessThan(216.8);
    const largo = tramos[9];
    expect(largo?.tipo === 'movimiento' && largo.km).toBeCloseTo(111.7, 1);
    expect(largo?.tipo === 'movimiento' && largo.velocidadMaxKmh).toBe(99);
  });

  it('la noche con un reporte por hora es una detención, no un lapso sin datos', () => {
    expect(sinDatos.map((s) => `${hora(s.desdeMs)}-${hora(s.hastaMs)}`)).toEqual(['17:07-00:00']);
  });
});

describe('tramosRecorrido: reglas', () => {
  it('un salto de 2 horas con el camión a 40 km es un lapso sin datos', () => {
    const puntos = [
      punto(0, 0),
      punto(3, 10),
      punto(6, 0),
      punto(126, 40_000),
      punto(129, 40_010),
      punto(132, 40_000),
    ];
    const { tramos, sinDatos } = tramosRecorrido(puntos);
    expect(sinDatos).toEqual([{ desdeMs: 6 * MIN, hastaMs: 126 * MIN }]);
    expect(tramos.map((t) => [t.tipo, t.desdeMs / MIN, t.hastaMs / MIN])).toEqual([
      ['detenido', 0, 6],
      ['detenido', 126, 132],
    ]);
    expect(tramos.some((t) => t.tipo === 'movimiento')).toBe(false);
  });

  it('menos de 5 minutos en un lugar no es una detención', () => {
    const puntos = [
      punto(0, 0, 40),
      punto(1, 600, 40),
      punto(2, 1200, 0),
      punto(5, 1210, 0),
      punto(6, 1800, 40),
      punto(7, 2400, 40),
    ];
    const { tramos } = tramosRecorrido(puntos);
    expect(tramos).toHaveLength(1);
    expect(tramos[0]?.tipo).toBe('movimiento');
    expect(tramos[0]?.tipo === 'movimiento' && tramos[0].km).toBeCloseTo(2.4, 1);
  });

  it('dos detenciones separadas por una maniobra corta son una', () => {
    const puntos = [
      punto(0, 0),
      punto(6, 0),
      punto(7, 200, 10),
      punto(8, 200),
      punto(15, 200),
      punto(16, 3000, 50),
    ];
    const { tramos } = tramosRecorrido(puntos);
    expect(tramos.map((t) => [t.tipo, t.desdeMs / MIN, t.hastaMs / MIN])).toEqual([
      ['detenido', 0, 15],
      ['movimiento', 15, 16],
    ]);
  });

  it('sin puntos, todo el rango es un lapso sin datos', () => {
    expect(tramosRecorrido([], { desdeMs: 0, hastaMs: 120 * MIN })).toEqual({
      tramos: [],
      sinDatos: [{ desdeMs: 0, hastaMs: 120 * MIN }],
    });
    expect(tramosRecorrido([])).toEqual({ tramos: [], sinDatos: [] });
  });

  it('el rango agrega el lapso antes del primer punto', () => {
    const { sinDatos } = tramosRecorrido([punto(60, 0), punto(70, 0)], {
      desdeMs: 0,
      hastaMs: 80 * MIN,
    });
    expect(sinDatos).toEqual([{ desdeMs: 0, hastaMs: 60 * MIN }]);
  });

  it('distanciaM mide un grado de latitud', () => {
    expect(distanciaM(-30, -71, -29, -71) / 1000).toBeCloseTo(111.19, 1);
  });
});
