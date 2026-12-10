import { VERSION_METODO_COMBUSTIBLE } from '@booster-ai/shared-schemas';
import { describe, expect, it } from 'vitest';
import {
  type CoberturaCorrida,
  type DesviacionAbierta,
  MARGEN_COBERTURA_MS,
  marcasParaAusentes,
} from './desviaciones-combustible.js';

/**
 * `.specs/desviaciones-fuera-del-metodo`, entrega 1: qué hace el trabajo con
 * una desviación abierta que no vino en la corrida.
 */
const HORA = 3_600_000;
const DIA = 24 * HORA;
const AHORA = new Date('2026-12-08T18:07:00.000Z');
const VENTANA_DESDE = new Date(AHORA.getTime() - 30 * DIA);

/** La serie cubre toda la ventana y el camión manda nivel. */
const COBERTURA: CoberturaCorrida = {
  primerNivelMs: VENTANA_DESDE.getTime(),
  ultimoNivelMs: AHORA.getTime() - 5 * 60_000,
  tieneNivel: true,
};

function abierta(extra: Partial<DesviacionAbierta> = {}): DesviacionAbierta {
  const inicio = new Date(AHORA.getTime() - 10 * DIA);
  return {
    id: 'd-1',
    inicio,
    fin: new Date(inicio.getTime() + 40 * 60_000),
    estado: 'sin_confirmar',
    marca: null,
    ...extra,
  };
}

function decidir(
  abiertas: DesviacionAbierta[],
  extra: { enCorrida?: Date[]; cobertura?: CoberturaCorrida } = {},
) {
  return marcasParaAusentes({
    abiertas,
    iniciosEnCorrida: extra.enCorrida ?? [],
    ventanaDesde: VENTANA_DESDE,
    cobertura: extra.cobertura ?? COBERTURA,
    ahora: AHORA,
  });
}

describe('marcasParaAusentes', () => {
  it('una sin confirmar dentro de la ventana que no vino en la corrida queda retirada por el método', () => {
    const r = decidir([abierta()]);
    expect(r.marcas).toEqual([
      {
        id: 'd-1',
        marca: {
          tipo: 'retirada_por_metodo',
          en: AHORA.toISOString(),
          version_metodo: VERSION_METODO_COMBUSTIBLE,
        },
      },
    ]);
    expect(r.omitidas).toEqual([]);
  });

  it('la que sí vino en la corrida no se toca', () => {
    const d = abierta();
    const r = decidir([d], { enCorrida: [new Date(d.inicio.getTime())] });
    expect(r).toEqual({ marcas: [], omitidas: [] });
  });

  it('una anterior a la ventana queda cerrada por antigüedad, aunque la serie no la cubra', () => {
    const inicio = new Date(VENTANA_DESDE.getTime() - HORA);
    const r = decidir([abierta({ inicio, fin: new Date(inicio.getTime() + HORA) })], {
      cobertura: { primerNivelMs: null, ultimoNivelMs: null, tieneNivel: false },
    });
    expect(r.marcas.map((m) => m.marca.tipo)).toEqual(['cerrada_por_antiguedad']);
    expect(r.omitidas).toEqual([]);
  });

  it('una confirmada sin congelar que deja de detectarse no se retira: queda marcada para Booster', () => {
    const r = decidir([abierta({ estado: 'confirmada' })]);
    expect(r.marcas.map((m) => m.marca.tipo)).toEqual(['confirmada_sin_deteccion']);
  });

  it('una que el balance ya había descartado no se marca', () => {
    expect(decidir([abierta({ estado: 'descartada' })])).toEqual({ marcas: [], omitidas: [] });
  });

  it('una que ya tiene marca no se vuelve a marcar, ni al salir de la ventana', () => {
    const marca = {
      tipo: 'retirada_por_metodo' as const,
      en: '2026-12-07T18:07:00.000Z',
      version_metodo: VERSION_METODO_COMBUSTIBLE,
    };
    const vieja = new Date(VENTANA_DESDE.getTime() - DIA);
    const r = decidir([
      abierta({ id: 'd-1', marca }),
      abierta({ id: 'd-2', marca, inicio: vieja, fin: new Date(vieja.getTime() + HORA) }),
    ]);
    expect(r).toEqual({ marcas: [], omitidas: [] });
  });

  describe('la guarda: sin datos no se retira nada', () => {
    it('el camión no tiene señal de nivel en la corrida', () => {
      const r = decidir([abierta()], { cobertura: { ...COBERTURA, tieneNivel: false } });
      expect(r.marcas).toEqual([]);
      expect(r.omitidas).toEqual([{ id: 'd-1', motivo: 'sin_nivel' }]);
    });

    it('la serie no trae lecturas', () => {
      const r = decidir([abierta()], {
        cobertura: { primerNivelMs: null, ultimoNivelMs: null, tieneNivel: true },
      });
      expect(r.marcas).toEqual([]);
      expect(r.omitidas).toEqual([{ id: 'd-1', motivo: 'sin_nivel' }]);
    });

    it('la serie quedó recortada y parte después de la detención', () => {
      const d = abierta();
      const r = decidir([d], {
        cobertura: { ...COBERTURA, primerNivelMs: d.inicio.getTime() + HORA },
      });
      expect(r.marcas).toEqual([]);
      expect(r.omitidas).toEqual([{ id: 'd-1', motivo: 'serie_no_cubre' }]);
    });

    it('la serie parte antes de la detención, pero sin el margen que el método necesita', () => {
      const d = abierta();
      const r = decidir([d], {
        cobertura: { ...COBERTURA, primerNivelMs: d.inicio.getTime() - MARGEN_COBERTURA_MS + 1 },
      });
      expect(r.omitidas).toEqual([{ id: 'd-1', motivo: 'serie_no_cubre' }]);
    });

    it('la serie termina antes de que termine la detención', () => {
      const d = abierta();
      const r = decidir([d], {
        cobertura: { ...COBERTURA, ultimoNivelMs: d.fin.getTime() - 1 },
      });
      expect(r.omitidas).toEqual([{ id: 'd-1', motivo: 'serie_no_cubre' }]);
    });

    it('una detención de las primeras horas de la ventana espera a salir de ella', () => {
      const inicio = new Date(VENTANA_DESDE.getTime() + HORA);
      const r = decidir([abierta({ inicio, fin: new Date(inicio.getTime() + HORA) })]);
      expect(r.marcas).toEqual([]);
      expect(r.omitidas).toEqual([{ id: 'd-1', motivo: 'serie_no_cubre' }]);
    });
  });

  it('decide cada fila por separado', () => {
    const vieja = new Date(VENTANA_DESDE.getTime() - DIA);
    const presente = new Date(AHORA.getTime() - 3 * DIA);
    const r = decidir(
      [
        abierta({ id: 'retirada' }),
        abierta({ id: 'cerrada', inicio: vieja, fin: new Date(vieja.getTime() + HORA) }),
        abierta({ id: 'presente', inicio: presente, fin: new Date(presente.getTime() + HORA) }),
      ],
      { enCorrida: [presente] },
    );
    expect(r.marcas.map((m) => [m.id, m.marca.tipo])).toEqual([
      ['retirada', 'retirada_por_metodo'],
      ['cerrada', 'cerrada_por_antiguedad'],
    ]);
  });
});
