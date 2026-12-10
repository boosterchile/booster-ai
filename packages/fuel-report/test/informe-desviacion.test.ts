import { readFileSync } from 'node:fs';
import { type DesviacionGuardada, desviacionGuardadaSchema } from '@booster-ai/shared-schemas';
import { describe, expect, it } from 'vitest';
import {
  type EntradaInformeDesviacion,
  informeDesviacionPdf,
  modeloInformeDesviacion,
} from '../src/index.js';
import { enlaces, textoPorPagina } from './texto-pdf.js';

/** Un camión sintético con contador: salen 60 L en una detención de 40 minutos. */
const CON_CONTADOR: DesviacionGuardada = desviacionGuardadaSchema.parse(
  JSON.parse(readFileSync(new URL('./desviacion-con-contador.json', import.meta.url), 'utf8')),
);

const EMITIDO = new Date('2026-12-06T15:00:00Z');

function entrada(desviacion: DesviacionGuardada, emitidoEn = EMITIDO): EntradaInformeDesviacion {
  return { patente: 'ABCD12', empresa: 'Transportes Ejemplo SpA', desviacion, emitidoEn };
}

/** La misma detención en un camión que no envía el consumo del motor. */
function sinContador(): DesviacionGuardada {
  const c = CON_CONTADOR.evidencia.comprobaciones;
  return {
    ...CON_CONTADOR,
    estado: 'sin_confirmar',
    datos: {
      ...CON_CONTADOR.datos,
      tiene_contador_motor: false,
      origen_calibracion: 'declarada',
      detalle: {
        ...CON_CONTADOR.datos.detalle,
        nivel_antes_pct: null,
        nivel_despues_pct: null,
        nivel_antes_en: null,
        nivel_despues_en: null,
        motor_l: null,
        faltante_l: null,
        tolerancia_l: null,
        estado: 'sin_confirmar',
        motivo: 'sin_contador_motor',
      },
    },
    evidencia: {
      ...CON_CONTADOR.evidencia,
      cronologia: CON_CONTADOR.evidencia.cronologia.map((t) => ({ ...t, motor_l: null })),
      comprobaciones: {
        ...c,
        consumo_motor: { ...c.consumo_motor, motor_l: null },
        balance: {
          resultado: 'no_se_puede_calcular',
          faltante_l: null,
          tolerancia_l: null,
          motivo: 'sin_contador_motor',
        },
      },
    },
  };
}

describe('modeloInformeDesviacion: una baja confirmada con contador del motor', () => {
  const m = modeloInformeDesviacion(entrada(CON_CONTADOR));
  const dato = (rotulo: string) => m.encabezado.find((d) => d.rotulo === rotulo)?.valor;

  it('el encabezado dice el camión, cuándo, cuánto varió y cuánto recorrió', () => {
    expect(m.titulo).toBe('Informe de desviación de combustible');
    expect(dato('Camión')).toBe('ABCD12');
    expect(dato('Empresa')).toBe('Transportes Ejemplo SpA');
    expect(dato('Cuándo')).toBe('4 nov 2026, 07:01 a 07:40');
    expect(dato('Variación')).toBe('−11 puntos (77 % a 66 %)');
    expect(dato('Distancia en ese lapso')).toBe('0,0 km');
    expect(m.lugar).toBe('Bodega Norte · -33.45000, -37.80721');
  });

  it('el estado es «Confirmada», con los litros que faltan y su margen', () => {
    expect(m.estado.tipo).toBe('confirmada');
    expect(m.estado.titulo).toBe('Confirmada');
    expect(m.estado.texto).toContain('faltan 46,5 L ± 11,4');
  });

  it('el gráfico trae el nivel del día y las detenciones, con la de la desviación marcada', () => {
    expect(m.grafico?.tramos.flat().length).toBeGreaterThan(100);
    expect(m.grafico?.detenciones.filter((d) => d.esDesviacion)).toHaveLength(1);
    expect(m.grafico?.marcasHora.map((x) => x.texto)).toContain('12:00');
  });

  it('el croquis trae el recorrido y cada detención con su número', () => {
    expect(m.croquis?.recorrido.length).toBeGreaterThan(20);
    expect(m.croquis?.detenciones.map((d) => d.numero)).toEqual([1, 2, 3]);
    expect(m.detenciones.map((d) => d.texto)).toEqual([
      '05:06 a 05:30 · Detención',
      '07:01 a 07:40 · Bodega Norte · la de la desviación',
      '09:21 a 09:40 · Detención',
    ]);
  });

  it('la cronología cuenta cada tramo, con el corte de contacto y el nivel a cada lado', () => {
    expect(m.cronologia).toHaveLength(7);
    const detencion = m.cronologia.find((f) => f.registro.includes('Contacto cortado'));
    expect(detencion?.horas).toBe('07:01–07:40');
    expect(detencion?.nivel).toBe('77 % → 66 %');
    expect(detencion?.registro).toContain(
      'Contacto cortado de 07:11 a 07:31: el nivel pasa de 77 % a 66 %.',
    );
    expect(m.cronologia[0]?.registro).toContain('62,4 km');
    expect(m.cronologia[0]?.registro).toContain('34,1 L');
  });

  it('trae las cinco comprobaciones, cada una con su resultado y su dato', () => {
    expect(m.comprobaciones.map((c) => [c.nombre, c.resultado])).toEqual([
      ['Consumo del motor', 'No lo explica'],
      ['Carga cercana', 'Sin cargas cerca'],
      ['Recuperación', 'No se recupera'],
      ['Contacto', 'El nivel cambia al dar contacto'],
      ['Balance', 'Faltan 46,5 L ± 11,4'],
    ]);
    expect(m.comprobaciones.every((c) => c.dato.length > 20)).toBe(true);
  });

  it('explica los tres estados y no concluye una causa', () => {
    expect(m.estados.map((e) => e.nombre)).toEqual(['Confirmada', 'Por analizar', 'Explicada']);
    expect(m.nota).toContain('no concluye una causa');
    expect(m.nota).toContain('puede venir de la vía');
  });
});

describe('modeloInformeDesviacion: los otros estados', () => {
  it('sin contador del motor queda «Por analizar» y no trae ninguna cifra en litros', () => {
    const m = modeloInformeDesviacion(entrada(sinContador()));
    expect(m.estado.titulo).toBe('Por analizar');
    expect(m.comprobaciones.find((c) => c.nombre === 'Balance')?.resultado).toBe(
      'No se puede calcular: falta el contador o la calibración',
    );
    expect(JSON.stringify(m)).not.toMatch(/\d\s?L\b/);
  });

  it('lo que el balance descartó sale «Explicada»', () => {
    const m = modeloInformeDesviacion(
      entrada({
        ...CON_CONTADOR,
        estado: 'descartada',
        evidencia: {
          ...CON_CONTADOR.evidencia,
          comprobaciones: {
            ...CON_CONTADOR.evidencia.comprobaciones,
            balance: {
              resultado: 'cuadra',
              faltante_l: 4,
              tolerancia_l: 11.4,
              motivo: 'balance_cuadra',
            },
          },
        },
      }),
    );
    expect(m.estado.titulo).toBe('Explicada');
    expect(m.comprobaciones.find((c) => c.nombre === 'Balance')?.resultado).toBe('Cuadra');
  });

  it('la resolución de Booster manda sobre el balance', () => {
    const m = modeloInformeDesviacion(
      entrada({
        ...sinContador(),
        resolucion: {
          tipo: 'explicada',
          causa: 'Lectura alta tras una carga parcial.',
          resuelta_en: '2026-12-05T15:00:00.000Z',
          resuelta_por: null,
        },
      }),
    );
    expect(m.estado.titulo).toBe('Explicada');
    expect(m.conclusion).toEqual({
      resultado: 'Explicada',
      causa: 'Lectura alta tras una carga parcial.',
      firma: 'Resuelta por Booster el 5 dic 2026.',
    });
    expect(m.nota).not.toContain('no concluye una causa');
  });

  it('la conclusión dice quién la resolvió, si se sabe', () => {
    const m = modeloInformeDesviacion(
      entrada({
        ...CON_CONTADOR,
        resolucion: {
          tipo: 'confirmada',
          causa: 'El conductor reconoció una descarga no autorizada.',
          resuelta_en: '2026-12-05T15:00:00.000Z',
          resuelta_por: 'Ana Pérez',
        },
      }),
    );
    expect(m.conclusion?.resultado).toBe('Confirmada');
    expect(m.conclusion?.firma).toBe('Resuelta por Ana Pérez, de Booster, el 5 dic 2026.');
  });

  it('sin resolución no hay conclusión y el informe dice que no concluye una causa', () => {
    const m = modeloInformeDesviacion(entrada(CON_CONTADOR));
    expect(m.conclusion).toBeNull();
    expect(m.nota).toContain('no concluye una causa');
  });

  it('una carga registrada 30 minutos antes sale en su comprobación', () => {
    const base = sinContador();
    const m = modeloInformeDesviacion(
      entrada({
        ...base,
        evidencia: {
          ...base.evidencia,
          cargas_cercanas: [
            {
              en: '2026-11-04T09:31:00.000Z',
              origen: 'registrada',
              litros: 100,
              subida_puntos: null,
            },
          ],
          comprobaciones: {
            ...base.evidencia.comprobaciones,
            carga_cercana: { resultado: 'hay_carga', minutos_antes: 30, minutos_despues: null },
          },
        },
      }),
    );
    const carga = m.comprobaciones.find((c) => c.nombre === 'Carga cercana');
    expect(carga?.resultado).toBe('Hay una carga 30 minutos antes');
    expect(carga?.dato).toContain('06:31');
    // Lo que impide la carga es cuadrar el balance; no se afirma nada de la lectura.
    expect(carga?.dato).toContain('el balance no se puede cuadrar');
    expect(JSON.stringify(m)).not.toContain('asentándose');
  });

  it('la carga cercana dice cuánto antes o después fue, en horas si pasa de dos', () => {
    const base = sinContador();
    const con = (minutos_antes: number | null, minutos_despues: number | null) =>
      modeloInformeDesviacion(
        entrada({
          ...base,
          evidencia: {
            ...base.evidencia,
            comprobaciones: {
              ...base.evidencia.comprobaciones,
              carga_cercana: { resultado: 'hay_carga', minutos_antes, minutos_despues },
            },
          },
        }),
      ).comprobaciones.find((c) => c.nombre === 'Carga cercana')?.resultado;
    expect(con(280, null)).toBe('Hay una carga 4 h 40 min antes');
    expect(con(null, 1)).toBe('Hay una carga 1 minuto después');
    expect(con(240, 12)).toBe('Hay una carga 4 h antes y otra 12 minutos después');
  });

  it('el estado de una baja con carga cerca habla del balance, no de la lectura', () => {
    const base = sinContador();
    const m = modeloInformeDesviacion(
      entrada({
        ...base,
        datos: {
          ...base.datos,
          tiene_contador_motor: true,
          detalle: { ...base.datos.detalle, motivo: 'carga_cercana' },
        },
      }),
    );
    expect(m.estado.texto).toContain(
      'Hay una carga cerca y el balance del combustible no se puede cuadrar',
    );
  });

  it('con la calibración sin comprobar no confirma ni muestra litros, y dice qué corregir', () => {
    const m = modeloInformeDesviacion(
      entrada({
        ...CON_CONTADOR,
        estado: 'sin_confirmar',
        datos: {
          ...CON_CONTADOR.datos,
          detalle: {
            ...CON_CONTADOR.datos.detalle,
            estado: 'sin_confirmar',
            motivo: 'calibracion_sin_comprobar',
          },
        },
        evidencia: {
          ...CON_CONTADOR.evidencia,
          comprobaciones: {
            ...CON_CONTADOR.evidencia.comprobaciones,
            balance: {
              ...CON_CONTADOR.evidencia.comprobaciones.balance,
              resultado: 'no_se_puede_calcular',
              motivo: 'calibracion_sin_comprobar',
            },
          },
        },
      }),
    );
    expect(m.estado.texto).toContain(
      'Los litros que vale un punto de nivel de este camión no están comprobados',
    );
    expect(m.estado.texto).not.toMatch(/faltan \d/i);
    const balance = m.comprobaciones.find((c) => c.nombre === 'Balance');
    expect(balance?.resultado).toBe(
      'No se puede confirmar: la calibración del camión no está comprobada',
    );
    expect(balance?.dato).toContain(
      'no coinciden con lo que el camión gasta en marcha o con la capacidad declarada del estanque',
    );
    expect(balance?.tono).toBe('neutro');
  });

  it('el balance dice la hora real de cada lectura, con la fecha si es de otro día', () => {
    const con = (antes: string | null, despues: string | null) =>
      modeloInformeDesviacion(
        entrada({
          ...CON_CONTADOR,
          datos: {
            ...CON_CONTADOR.datos,
            detalle: {
              ...CON_CONTADOR.datos.detalle,
              nivel_antes_en: antes,
              nivel_despues_en: despues,
            },
          },
        }),
      ).comprobaciones.find((c) => c.nombre === 'Balance')?.dato;
    // La detención es el 4 de noviembre de 07:01 a 07:40, hora de Chile.
    expect(con('2026-11-04T08:01:00.000Z', '2026-11-04T12:40:00.000Z')).toBe(
      'Nivel asentado antes de la detención (05:01): 87,5 %. Después (09:40): 55,5 %. Entre las dos lecturas el motor quemó 135,4 L.',
    );
    expect(con('2026-11-03T23:30:00.000Z', '2026-11-04T12:40:00.000Z')).toContain(
      'antes de la detención (3 nov 2026, 20:30): 87,5 %',
    );
    // Una desviación guardada antes de la versión 8 no trae las horas.
    expect(con(null, null)).toBe(
      'Nivel asentado antes de la detención: 87,5 %. Después: 55,5 %. Entre las dos lecturas el motor quemó 135,4 L.',
    );
  });

  it('sin lecturas para el balance dice hasta dónde busca', () => {
    const m = modeloInformeDesviacion(
      entrada({
        ...CON_CONTADOR,
        estado: 'sin_confirmar',
        evidencia: {
          ...CON_CONTADOR.evidencia,
          comprobaciones: {
            ...CON_CONTADOR.evidencia.comprobaciones,
            balance: {
              resultado: 'no_se_puede_calcular',
              faltante_l: null,
              tolerancia_l: null,
              motivo: 'sin_datos',
            },
          },
        },
      }),
    );
    expect(m.comprobaciones.find((c) => c.nombre === 'Balance')?.dato).toBe(
      'El balance busca el nivel asentado a 2 horas o más de la detención, hasta 6 horas antes y 6 horas después.',
    );
  });

  it('sin cargas cerca dice el lapso que mira el balance', () => {
    const carga = modeloInformeDesviacion(entrada(CON_CONTADOR)).comprobaciones.find(
      (c) => c.nombre === 'Carga cercana',
    );
    expect(carga?.resultado).toBe('Sin cargas cerca');
    expect(carga?.dato).toBe(
      'No hay cargas detectadas ni registradas en el lapso que mira el balance: hasta 6,5 horas antes y 2,5 horas después de la detención.',
    );
  });

  it('sin la llave de contacto, sin lectura en marcha y sin consumo del período: «Sin dato»', () => {
    const base = sinContador();
    const m = modeloInformeDesviacion(
      entrada({
        ...base,
        evidencia: {
          ...base.evidencia,
          tiene_contacto: false,
          cortes_contacto: [],
          comprobaciones: {
            ...base.evidencia.comprobaciones,
            consumo_motor: {
              resultado: 'sin_dato',
              km: 0,
              motor_l: null,
              baja_esperada_puntos: null,
              baja_puntos: 11,
            },
            recuperacion: { resultado: 'sin_dato', nivel_fin_pct: 66, nivel_en_marcha_pct: null },
            contacto: { resultado: 'sin_dato', baja_en_cortes_puntos: null },
          },
        },
      }),
    );
    expect(m.comprobaciones.filter((c) => c.resultado === 'Sin dato').map((c) => c.nombre)).toEqual(
      ['Consumo del motor', 'Recuperación', 'Contacto'],
    );
  });

  it('sin lecturas del nivel ese día no hay gráfico, y lo dice', () => {
    const m = modeloInformeDesviacion(
      entrada({
        ...CON_CONTADOR,
        evidencia: {
          ...CON_CONTADOR.evidencia,
          nivel: { ...CON_CONTADOR.evidencia.nivel, valores: [] },
          recorrido: [],
        },
      }),
    );
    expect(m.grafico).toBeNull();
    expect(m.notaGrafico).toContain('no hay lecturas del nivel');
    expect(m.croquis).toBeNull();
  });
});

describe('informeDesviacionPdf', () => {
  it('trae fecha, horas, coordenadas, litros con su margen y las cinco comprobaciones', async () => {
    const texto = (await textoPorPagina(await informeDesviacionPdf(entrada(CON_CONTADOR)))).join(
      ' ',
    );
    for (const esperado of [
      'Informe de desviación de combustible',
      '4 nov 2026, 07:01 a 07:40',
      '-33.45000, -37.80721',
      '46,5 L ± 11,4',
      'Consumo del motor',
      'Carga cercana',
      'Recuperación',
      'Contacto',
      'Balance',
      'Horas de Chile continental',
      'Página 1 de',
    ]) {
      expect(texto).toContain(esperado);
    }
  });

  it('con resolución trae la sección «Conclusión de Booster» con la causa; sin ella, no', async () => {
    const causa = 'Lectura alta tras una carga parcial: la boleta es de 100 litros.';
    const resuelta = await informeDesviacionPdf(
      entrada({
        ...CON_CONTADOR,
        resolucion: {
          tipo: 'explicada',
          causa,
          resuelta_en: '2026-12-05T15:00:00.000Z',
          resuelta_por: 'Ana Pérez',
        },
      }),
    );
    const texto = (await textoPorPagina(resuelta)).join(' ').replace(/\s+/g, ' ');
    expect(texto).toContain('Conclusión de Booster');
    expect(texto).toContain(causa);
    expect(texto).toContain('Resuelta por Ana Pérez, de Booster, el 5 dic 2026.');
    const sinResolver = (
      await textoPorPagina(await informeDesviacionPdf(entrada(CON_CONTADOR)))
    ).join(' ');
    expect(sinResolver).not.toContain('Conclusión de Booster');
  });

  it('cada coordenada lleva su enlace al mapa', async () => {
    const urls = await enlaces(await informeDesviacionPdf(entrada(CON_CONTADOR)));
    expect(urls).toContain('https://www.google.com/maps?q=-33.45000,-37.80721');
    expect(urls.length).toBeGreaterThanOrEqual(3);
  });

  it('no usa palabras vetadas, con contador ni sin él', async () => {
    for (const d of [CON_CONTADOR, sinContador()]) {
      const texto = (await textoPorPagina(await informeDesviacionPdf(entrada(d)))).join(' ');
      expect(texto).not.toMatch(/robo|teltonika|IO 8|fuente CAN|sensor/i);
    }
  });

  it('sin contador el PDF no trae ninguna cifra en litros', async () => {
    const texto = (await textoPorPagina(await informeDesviacionPdf(entrada(sinContador())))).join(
      ' ',
    );
    expect(texto).not.toMatch(/\d\s?L\b/);
    expect(texto).toContain('Por analizar');
  });

  it('es el mismo archivo byte a byte con la misma fecha de emisión', async () => {
    const a = await informeDesviacionPdf(entrada(CON_CONTADOR));
    const b = await informeDesviacionPdf(entrada(structuredClone(CON_CONTADOR)));
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const otroDia = await informeDesviacionPdf(
      entrada(CON_CONTADOR, new Date('2027-12-06T15:00:00Z')),
    );
    expect(Buffer.from(a).equals(Buffer.from(otroDia))).toBe(false);
  });
});

describe('una desviación que el método dejó de detectar (.specs/desviaciones-fuera-del-metodo)', () => {
  const marca = (tipo: NonNullable<DesviacionGuardada['datos']['marca']>['tipo']) => ({
    tipo,
    en: '2026-12-09T13:07:05.000Z',
    version_metodo: 10,
  });
  const retirada = (): DesviacionGuardada => {
    const base = sinContador();
    return { ...base, datos: { ...base.datos, marca: marca('retirada_por_metodo') } };
  };

  it('la retirada lo dice en el estado, con la fecha y la versión del método', () => {
    const m = modeloInformeDesviacion(entrada(retirada()));
    expect(m.estado.tipo).toBe('por_analizar');
    expect(m.estado.titulo).toBe('Retirada por el método');
    expect(m.estado.texto).toContain(
      'El método vigente (versión 10) dejó de considerarla candidata el 9 dic 2026.',
    );
    expect(m.estado.texto).toContain('la última corrida que la detectó');
    expect(m.estados.map((e) => e.nombre)).toEqual([
      'Confirmada',
      'Por analizar',
      'Explicada',
      'Retirada por el método',
    ]);
  });

  it('el PDF de la retirada lo trae arriba, en la primera página', async () => {
    const paginas = await textoPorPagina(await informeDesviacionPdf(entrada(retirada())));
    const primera = (paginas[0] ?? '').replace(/\s+/g, ' ');
    expect(primera).toContain('Retirada por el método');
    expect(primera).toContain('dejó de considerarla candidata el 9 dic 2026');
  });

  it('si Booster ya la resolvió, manda su conclusión y el informe no habla de retirada', () => {
    const m = modeloInformeDesviacion(
      entrada({
        ...retirada(),
        resolucion: {
          tipo: 'explicada',
          causa: 'Lectura alta tras una carga parcial: la boleta es de 100 litros.',
          resuelta_en: '2026-12-10T15:00:00.000Z',
          resuelta_por: null,
        },
      }),
    );
    expect(m.estado.titulo).toBe('Explicada');
    expect(JSON.stringify(m)).not.toContain('Retirada');
  });

  it('las otras marcas no cambian el informe', () => {
    const base = sinContador();
    const sinMarca = modeloInformeDesviacion(entrada(base));
    for (const tipo of ['cerrada_por_antiguedad', 'confirmada_sin_deteccion'] as const) {
      const m = modeloInformeDesviacion(
        entrada({ ...base, datos: { ...base.datos, marca: marca(tipo) } }),
      );
      expect(m).toEqual(sinMarca);
    }
  });
});
