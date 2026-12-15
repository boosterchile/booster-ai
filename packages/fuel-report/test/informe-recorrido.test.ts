import { describe, expect, it } from 'vitest';
import {
  type EntradaInformeRecorrido,
  informeRecorridoPdf,
  modeloInformeRecorrido,
} from '../src/index.js';
import { DIA_DESDE, DIA_HASTA, recorridoUnDia } from './recorrido-un-dia.js';
import { enlaces, textoPorPagina } from './texto-pdf.js';

const EMITIDO = new Date('2026-12-15T15:00:00Z');
const PUNTOS = recorridoUnDia();

function entrada(cambios: Partial<EntradaInformeRecorrido> = {}): EntradaInformeRecorrido {
  return {
    patente: 'ABCD12',
    empresa: 'Transportes Ejemplo SpA',
    desde: DIA_DESDE,
    hasta: DIA_HASTA,
    emitidoEn: EMITIDO,
    puntos: PUNTOS,
    distanciaKm: 218.447,
    movimientoMin: 252,
    ...cambios,
  };
}

function cifra(modelo: ReturnType<typeof modeloInformeRecorrido>, rotulo: string): string {
  return modelo.cifras.find((c) => c.rotulo === rotulo)?.valor ?? '';
}

describe('modeloInformeRecorrido: un día real', () => {
  const modelo = modeloInformeRecorrido(entrada());

  it('el encabezado trae el camión, la empresa, el período y la emisión en hora de Chile', () => {
    expect(modelo.titulo).toBe('Informe de recorrido · ABCD12');
    expect(modelo.encabezado).toEqual([
      { rotulo: 'Camión', valor: 'ABCD12' },
      { rotulo: 'Empresa', valor: 'Transportes Ejemplo SpA' },
      { rotulo: 'Período', valor: '9 sep 2026, 00:00 a 10 sep 2026, 00:00' },
      { rotulo: 'Emitido', valor: '15 dic 2026, 12:00' },
    ]);
  });

  it('las cifras usan los kilómetros y el tiempo en movimiento de la pantalla', () => {
    expect(cifra(modelo, 'Kilómetros recorridos')).toBe('218,4 km');
    expect(cifra(modelo, 'En movimiento')).toBe('4 h 12 min');
    expect(cifra(modelo, 'Detenciones')).toBe('6');
    expect(cifra(modelo, 'Velocidad máxima')).toBe('99 km/h');
    expect(cifra(modelo, 'Primer movimiento')).toBe('05:55');
    expect(cifra(modelo, 'Último movimiento')).toBe('11:51');
    expect(cifra(modelo, 'Último reporte')).toBe('17:07');
  });

  it('la tabla de tramos trae las 11 filas, y cada detención su enlace al mapa', () => {
    expect(modelo.tramos).toHaveLength(11);
    expect(modelo.tramos[2]).toMatchObject({
      horas: '07:15 a 08:18',
      estado: 'Detenido 2',
      duracion: '1 h 03 min',
      distancia: '—',
      esDetencion: true,
    });
    expect(modelo.tramos[9]).toMatchObject({
      horas: '10:11 a 11:51',
      estado: 'En movimiento',
      distancia: '111,7 km',
      velocidad: '99 km/h',
      enlace: null,
    });
    for (const fila of modelo.tramos.filter((t) => t.esDetencion)) {
      expect(fila.enlace).toMatch(/^https:\/\/www\.google\.com\/maps\?q=-\d+\.\d{5},-\d+\.\d{5}$/);
      expect(fila.enlace).toContain(fila.lugar.replace(', ', ','));
    }
  });

  it('el croquis numera las seis detenciones dentro de sus bordes', () => {
    expect(modelo.croquis?.detenciones.map((d) => d.numero)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(modelo.croquis?.altoKm).toBeGreaterThan(70);
    expect(modelo.croquis?.recorrido.length).toBeLessThanOrEqual(402);
    for (const d of modelo.croquis?.detenciones ?? []) {
      expect(d.x).toBeGreaterThanOrEqual(0);
      expect(d.x).toBeLessThanOrEqual(modelo.croquis?.anchoKm ?? 0);
    }
  });

  it('la tabla por intervalo junta la noche detenida y el final sin datos', () => {
    const filas = modelo.intervalos ?? [];
    expect(filas[0]).toMatchObject({ horas: '00:00 a 05:45', estado: 'Detenido' });
    expect(filas[filas.length - 1]).toMatchObject({
      horas: '17:15 a 00:00',
      estado: 'Sin datos',
      lugar: '—',
      enlace: null,
    });
    expect(filas.find((f) => f.horas === '06:15')).toMatchObject({ estado: 'En movimiento' });
    expect(filas.filter((f) => f.estado === 'En movimiento').length).toBeGreaterThan(12);
  });

  it('nombra el lapso sin datos del final del día', () => {
    expect(modelo.sinDatos).toEqual(['17:07 a 00:00 (6 h 52 min)']);
    expect(modelo.sinReportes).toBeNull();
  });
});

describe('modeloInformeRecorrido: otros períodos', () => {
  it('sin puntos, dice que el equipo no reportó y no trae tablas', () => {
    const modelo = modeloInformeRecorrido(
      entrada({ puntos: [], distanciaKm: 0, movimientoMin: 0 }),
    );
    expect(modelo.sinReportes).toBe('El equipo del camión no reportó en este período.');
    expect(modelo.cifras).toEqual([]);
    expect(modelo.tramos).toEqual([]);
    expect(modelo.intervalos).toBeNull();
    expect(modelo.croquis).toBeNull();
  });

  it('con más de 2 días no trae la tabla por intervalo y las horas llevan la fecha', () => {
    const modelo = modeloInformeRecorrido(
      entrada({ desde: new Date('2026-09-07T03:00:00.000Z'), hasta: DIA_HASTA }),
    );
    expect(modelo.intervalos).toBeNull();
    expect(modelo.notaIntervalos).toContain('hasta 2 días');
    expect(modelo.tramos[2]?.horas).toBe('9 sep 07:15 a 9 sep 08:18');
    expect(modelo.sinDatos[0]).toBe('7 sep 00:00 a 9 sep 00:10 (48 h 10 min)');
  });

  it('un rango que llega al futuro se informa hasta la emisión', () => {
    const modelo = modeloInformeRecorrido(
      entrada({ emitidoEn: new Date('2026-09-09T21:00:00.000Z') }),
    );
    expect(modelo.sinDatos).toEqual(['17:07 a 18:00 (52 min)']);
    const filas = modelo.intervalos ?? [];
    expect(filas[filas.length - 1]?.horas).toBe('17:15 a 18:00');
  });

  it('sin velocidad, la tabla por intervalo decide por lo recorrido', () => {
    // Un punto por minuto, 1 km entre cada uno, sin velocidad.
    const base = DIA_DESDE.getTime();
    const puntos = Array.from({ length: 60 }, (_, k) => ({
      tMs: base + k * 60_000,
      lat: -30 + k / 111.195,
      lng: -71,
      speedKmh: null,
    }));
    const modelo = modeloInformeRecorrido(
      entrada({ puntos, hasta: new Date(base + 60 * 60_000), distanciaKm: 59, movimientoMin: 0 }),
    );
    expect(modelo.tramos.map((t) => t.estado)).toEqual(['En movimiento']);
    expect((modelo.intervalos ?? []).map((f) => f.estado)).toEqual([
      'En movimiento',
      'En movimiento',
      'En movimiento',
      'En movimiento',
    ]);
    expect(cifra(modelo, 'Velocidad máxima')).toBe('Sin dato');
  });

  it('el primer intervalo, con un solo punto a velocidad de marcha, es movimiento', () => {
    const base = DIA_DESDE.getTime();
    const puntos = [
      { tMs: base + 14 * 60_000, lat: -30, lng: -71, speedKmh: 80 },
      { tMs: base + 16 * 60_000, lat: -30.02, lng: -71, speedKmh: 80 },
    ];
    const modelo = modeloInformeRecorrido(
      entrada({ puntos, hasta: new Date(base + 30 * 60_000), distanciaKm: 2.2, movimientoMin: 2 }),
    );
    expect((modelo.intervalos ?? []).map((f) => f.estado)).toEqual([
      'En movimiento',
      'En movimiento',
    ]);
  });

  it('un rango que no calza con los cuartos de hora no sale de sus bordes', () => {
    // De 10:07 a «ahora» (11:17), con el camión quieto y reportes de 10:10 a 11:09.
    const desde = new Date('2026-09-09T13:07:00.000Z');
    const puntos = Array.from({ length: 60 }, (_, k) => ({
      tMs: desde.getTime() + (3 + k) * 60_000,
      lat: -30,
      lng: -71,
      speedKmh: 0,
    }));
    const modelo = modeloInformeRecorrido(
      entrada({
        desde,
        hasta: new Date('2026-09-09T15:00:00.000Z'),
        emitidoEn: new Date('2026-09-09T14:17:00.000Z'),
        puntos,
        distanciaKm: 0,
        movimientoMin: 0,
      }),
    );
    expect(modelo.intervalos).toMatchObject([{ horas: '10:07 a 11:17', estado: 'Detenido' }]);
    expect(modelo.sinDatos).toEqual([]);
  });

  it('dos días calendario con el día de 25 horas traen la tabla por intervalo', () => {
    // Del 3 al 5 de abril de 2027, de medianoche a medianoche en Chile: 49 horas.
    const modelo = modeloInformeRecorrido(
      entrada({
        desde: new Date('2027-04-03T03:00:00.000Z'),
        hasta: new Date('2027-04-05T04:00:00.000Z'),
        emitidoEn: new Date('2027-04-06T12:00:00.000Z'),
        puntos: [],
      }),
    );
    expect(modelo.encabezado[2]?.valor).toBe('3 abr 2027, 00:00 a 5 abr 2027, 00:00');
    const conPunto = modeloInformeRecorrido(
      entrada({
        desde: new Date('2027-04-03T03:00:00.000Z'),
        hasta: new Date('2027-04-05T04:00:00.000Z'),
        emitidoEn: new Date('2027-04-06T12:00:00.000Z'),
        puntos: [{ tMs: Date.parse('2027-04-04T12:00:00.000Z'), lat: -30, lng: -71, speedKmh: 0 }],
      }),
    );
    expect(conPunto.intervalos).not.toBeNull();
  });

  it('un camión que no se movió no tiene primer ni último movimiento', () => {
    const quietos = PUNTOS.slice(0, 5);
    const modelo = modeloInformeRecorrido(
      entrada({ puntos: quietos, distanciaKm: 0, movimientoMin: 0 }),
    );
    expect(cifra(modelo, 'Primer movimiento')).toBe('Sin movimiento');
    expect(cifra(modelo, 'Detenciones')).toBe('1');
  });
});

describe('informeRecorridoPdf', () => {
  it('el PDF del día trae las secciones, sin jerga del equipo, y un enlace por detención', async () => {
    const pdf = await informeRecorridoPdf(entrada());
    const texto = (await textoPorPagina(pdf)).join(' ');
    for (const esperado of [
      'Informe de recorrido · ABCD12',
      'Transportes Ejemplo SpA',
      '218,4 km',
      'Trazado',
      'Tramos',
      'Detenido 6',
      'Ubicación cada 15 minutos',
      'Sin datos',
      '17:07 a 00:00 (6 h 52 min)',
      'Notas de lectura',
      'Las horas son de Chile continental.',
      'Página 1 de',
    ]) {
      expect(texto).toContain(esperado);
    }
    for (const prohibido of ['Teltonika', 'IO ', 'CAN', 'sensor', 'robo']) {
      expect(texto).not.toContain(prohibido);
    }
    const urls = await enlaces(pdf);
    const modelo = modeloInformeRecorrido(entrada());
    for (const fila of modelo.tramos.filter((t) => t.esDetencion)) {
      expect(urls).toContain(fila.enlace);
    }
    expect(urls.length).toBe(6 + (modelo.intervalos ?? []).filter((f) => f.enlace !== null).length);
  });

  it('con un solo reporte, el PDF lo dice en vez de una tabla de tramos vacía', async () => {
    const pdf = await informeRecorridoPdf(
      entrada({ puntos: PUNTOS.slice(0, 1), distanciaKm: 0, movimientoMin: 0 }),
    );
    const texto = (await textoPorPagina(pdf)).join(' ');
    expect(texto).toContain('envió un solo reporte en el período: no hay tramos.');
    expect(texto).not.toContain('DURACIÓN');
  });

  it('sin puntos, el PDF dice que el equipo no reportó', async () => {
    const pdf = await informeRecorridoPdf(
      entrada({ puntos: [], distanciaKm: 0, movimientoMin: 0 }),
    );
    const texto = (await textoPorPagina(pdf)).join(' ');
    expect(texto).toContain('El equipo del camión no reportó en este período.');
    expect(texto).not.toContain('Tramos');
    expect(await enlaces(pdf)).toEqual([]);
  });
});
