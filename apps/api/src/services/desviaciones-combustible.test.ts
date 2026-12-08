import { SeriesBuilder, honestCycles } from '@booster-ai/fuel-deviation/fixture';
import {
  type DeteccionFuente,
  datosDesviacionSchema,
  desviacionVisibleParaCliente,
  evidenciaDesviacionSchema,
} from '@booster-ai/shared-schemas';
import { describe, expect, it, vi } from 'vitest';
import { desviacionesCombustible } from '../db/schema.js';
import {
  analizarCombustibleFlota,
  armarAnalisisCombustible,
  armarAnalisisYDesviaciones,
  filaASerie,
} from './analisis-combustible.js';
import {
  desviacionDeVehiculo,
  desviacionGuardadaDeFila,
  desviacionListadaDe,
  desviacionPlataforma,
  guardarDesviaciones,
  listarDesviacionesDeVehiculo,
  listarDesviacionesPlataforma,
  resolverDesviacion,
} from './desviaciones-combustible.js';

const DETECCION: DeteccionFuente = {
  fuente: 'contador_y_nivel',
  lecturas_recientes: 500,
  en_movimiento: true,
  dejo_de_enviar_en: null,
  contador: {
    detectado: true,
    porcentaje_recientes: 100,
    ultima_lectura_en: '2026-11-29T11:59:00.000Z',
    avance_l: 900,
  },
  nivel: {
    detectado: true,
    porcentaje_recientes: 100,
    ultima_lectura_en: '2026-11-29T11:59:00.000Z',
    valores_distintos: 80,
  },
};

const MIN = 60_000;
const HORA = 60 * MIN;

/** Cuatro ciclos honestos y después salen 60 L en una detención de 40 minutos. */
function conExtraccion(opts: { motor?: boolean; despuesMin?: number } = {}) {
  const s = honestCycles(
    new SeriesBuilder({
      capacityL: 560,
      startLiters: 200,
      withEngineCounter: opts.motor ?? true,
      withIgnition: true,
    }),
    4,
  );
  s.refuel(560).drive(240, 70, 32);
  const inicioMs = s.nowMs + MIN;
  s.stop(40, { extractL: 60, ignitionOff: [10, 30] }).drive(opts.despuesMin ?? 240, 70, 32);
  return { s, inicioMs };
}

function armar(s: SeriesBuilder, extra: { sucursal?: { lat: number; lng: number } } = {}) {
  const ahora = new Date(s.nowMs);
  return armarAnalisisYDesviaciones({
    puntos: s.points,
    capacidadDeclaradaL: 560,
    fuenteCombustibleCan: '83',
    deteccion: DETECCION,
    cargas: [],
    lugaresConNombre: extra.sucursal ? [{ nombre: 'Bodega Norte', ...extra.sucursal }] : [],
    desde: new Date(s.points[0]?.tMs ?? 0),
    hasta: ahora,
    ahora,
  });
}

describe('armarAnalisisYDesviaciones', () => {
  it('una baja confirmada sale con su evidencia, válida y completa', () => {
    const { s, inicioMs } = conExtraccion();
    const { analisis, desviaciones } = armar(s);
    expect(analisis.desviaciones.filter((d) => d.estado === 'confirmada')).toHaveLength(1);
    expect(desviaciones).toHaveLength(1);
    const [d] = desviaciones;
    expect(d?.inicio.getTime()).toBe(inicioMs);
    expect(d?.fin.getTime()).toBe(inicioMs + 39 * MIN);
    expect(d?.estado).toBe('confirmada');
    expect(d?.evidenciaCompleta).toBe(true);
    expect(datosDesviacionSchema.parse(d?.datos)).toEqual(d?.datos);
    expect(evidenciaDesviacionSchema.parse(d?.evidencia)).toEqual(d?.evidencia);
    expect(d?.datos.detalle).toEqual(analisis.desviaciones.find((x) => x.estado === 'confirmada'));
    expect(d?.datos.tiene_contador_motor).toBe(true);
    expect(d?.datos.umbral_puntos).toBe(analisis.resumen.umbral_puntos);
    expect(d?.datos.analisis_calculado_en).toBe(analisis.calculado_en);
  });

  it('la evidencia trae el nivel del día en hora de Chile, el recorrido y las cinco comprobaciones', () => {
    const { s, inicioMs } = conExtraccion();
    const [d] = armar(s).desviaciones;
    const e = d?.evidencia;
    // El nivel parte a las 00:00 de Santiago del día de la desviación.
    const inicioNivel = new Date(e?.nivel.desde ?? 0);
    expect(
      inicioNivel.toLocaleTimeString('en-GB', { timeZone: 'America/Santiago', hour12: false }),
    ).toBe('00:00:00');
    expect(inicioNivel.getTime()).toBeLessThanOrEqual(inicioMs);
    expect(inicioMs - inicioNivel.getTime()).toBeLessThan(24 * HORA);
    expect(e?.nivel.paso_min).toBe(5);
    expect(e?.nivel.valores).toHaveLength(288);
    expect(new Date(e?.ventana_desde ?? 0).getTime()).toBe(inicioMs - 3 * HORA);
    expect(e?.recorrido.length).toBeGreaterThan(20);
    expect(e?.detenciones.filter((x) => x.es_desviacion)).toHaveLength(1);
    expect(e?.cronologia.map((x) => x.tipo)).toEqual(['marcha', 'detencion', 'marcha']);
    expect(e?.tiene_contacto).toBe(true);
    expect(e?.cortes_contacto).toHaveLength(1);
    expect(e?.comprobaciones.consumo_motor.resultado).toBe('no_lo_explica');
    expect(e?.comprobaciones.carga_cercana.resultado).toBe('sin_cargas');
    expect(e?.comprobaciones.recuperacion.resultado).toBe('no_se_recupera');
    expect(e?.comprobaciones.contacto.resultado).toBe('cambia_al_dar_contacto');
    expect(e?.comprobaciones.balance.resultado).toBe('faltan_litros');
    expect(e?.comprobaciones.balance.faltante_l).toBe(d?.datos.detalle.faltante_l);
  });

  it('sin contador del motor queda sin confirmar y el balance no se puede calcular', () => {
    const { s } = conExtraccion({ motor: false });
    const [d] = armar(s).desviaciones;
    expect(d?.estado).toBe('sin_confirmar');
    expect(d?.evidencia.comprobaciones.balance).toEqual({
      resultado: 'no_se_puede_calcular',
      faltante_l: null,
      tolerancia_l: null,
      motivo: 'sin_contador_motor',
    });
  });

  it('con menos de 3 horas de datos después, la evidencia todavía no está completa', () => {
    const { s } = conExtraccion({ despuesMin: 60 });
    const [d] = armar(s).desviaciones;
    expect(d?.evidenciaCompleta).toBe(false);
  });

  it('una sucursal a menos de 300 m le da su nombre al lugar de la desviación', () => {
    const { s, inicioMs } = conExtraccion();
    const parada = s.points.find((p) => p.tMs === inicioMs);
    const [d] = armar(s, {
      sucursal: { lat: parada?.lat ?? 0, lng: parada?.lng ?? 0 },
    }).desviaciones;
    expect(d?.datos.lugar).toBe('Bodega Norte');
    expect(d?.evidencia.detenciones.find((x) => x.es_desviacion)?.lugar).toBe('Bodega Norte');
  });

  it('un mes honesto no guarda nada, y el análisis es el mismo de siempre', () => {
    const s = honestCycles(new SeriesBuilder({ capacityL: 560, startLiters: 200 }), 5);
    const opts = {
      puntos: s.points,
      capacidadDeclaradaL: 560,
      fuenteCombustibleCan: '83',
      deteccion: DETECCION,
      cargas: [],
      desde: new Date(s.points[0]?.tMs ?? 0),
      hasta: new Date(s.nowMs),
      ahora: new Date(s.nowMs),
    };
    const { analisis, desviaciones } = armarAnalisisYDesviaciones(opts);
    expect(desviaciones).toEqual([]);
    expect(armarAnalisisCombustible(opts)).toEqual(analisis);
  });
});

describe('filaASerie con la llave de contacto', () => {
  const base = { t: new Date('2026-11-20T10:00:00Z'), lat: '-33.45', lng: '-70.6', v: 0 };
  it('lee el contacto del 239', () => {
    expect(filaASerie({ ...base, n89: '45', c83: null, k239: '1' }).ignition).toBe(true);
    expect(filaASerie({ ...base, n89: '45', c83: null, k239: 0 }).ignition).toBe(false);
  });
  it('sin el 239, o con otro valor, el punto no trae contacto', () => {
    expect('ignition' in filaASerie({ ...base, n89: '45', c83: null })).toBe(false);
    expect('ignition' in filaASerie({ ...base, n89: '45', c83: null, k239: 'x' })).toBe(false);
  });
});

describe('analizarCombustibleFlota guarda las desviaciones', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const vehiculos = [
    { id: 'v-1', empresaId: 'e-1', capacidadEstanqueL: 560, fuenteCombustibleCan: '83' },
  ];
  const censo = {
    recentReadings: 500,
    recentWhileMoving: true,
    recentCounterReadings: 500,
    recentLevelReadings: 500,
    counterLastMs: 0,
    counterAdvanceL: 3000,
    levelLastMs: 0,
    levelDistinct: 90,
  };

  it('después de guardar el análisis, guarda las desviaciones del camión', async () => {
    const { s } = conExtraccion();
    const orden: string[] = [];
    const guardarDesviaciones = vi.fn(async () => {
      orden.push('desviaciones');
      return 1;
    });
    const resultado = await analizarCombustibleFlota({
      ahora: new Date(s.nowMs),
      logger,
      deps: {
        listarVehiculos: async () => vehiculos,
        leerCenso: async () => censo,
        leerSerie: async () => s.points,
        leerCargas: async () => [],
        guardar: async () => {
          orden.push('analisis');
        },
        guardarDesviaciones,
      },
    });
    expect(orden).toEqual(['analisis', 'desviaciones']);
    expect(resultado.desviacionesGuardadas).toBe(1);
    const [llamada] = guardarDesviaciones.mock.calls[0] as unknown as [
      { vehiculoId: string; empresaId: string; desviaciones: unknown[] },
    ];
    expect(llamada.vehiculoId).toBe('v-1');
    expect(llamada.empresaId).toBe('e-1');
    expect(llamada.desviaciones).toHaveLength(1);
  });

  it('si guardar las desviaciones falla, el análisis queda guardado y el error se registra', async () => {
    const { s } = conExtraccion();
    const error = vi.fn();
    const resultado = await analizarCombustibleFlota({
      ahora: new Date(s.nowMs),
      logger: { ...logger, error },
      deps: {
        listarVehiculos: async () => vehiculos,
        leerCenso: async () => censo,
        leerSerie: async () => s.points,
        leerCargas: async () => [],
        guardar: async () => undefined,
        guardarDesviaciones: async () => {
          throw new Error('la tabla no responde');
        },
      },
    });
    expect(resultado.analizados).toBe(1);
    expect(resultado.fallidos).toBe(0);
    expect(resultado.desviacionesGuardadas).toBe(0);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[1]).toMatch(/desviaciones/);
  });
});

describe('analizarCombustibleFlota marca las que el método deja de detectar', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const vehiculos = [
    { id: 'v-1', empresaId: 'e-1', capacidadEstanqueL: 560, fuenteCombustibleCan: '83' },
  ];
  const censo = {
    recentReadings: 500,
    recentWhileMoving: true,
    recentCounterReadings: 500,
    recentLevelReadings: 500,
    counterLastMs: 0,
    counterAdvanceL: 3000,
    levelLastMs: 0,
    levelDistinct: 90,
  };
  const sinMarcas = {
    marcas: { retirada_por_metodo: 0, cerrada_por_antiguedad: 0, confirmada_sin_deteccion: 0 },
    omitidas: [],
  };

  it('le pasa los inicios de la corrida, la ventana y lo que cubre la serie', async () => {
    const { s, inicioMs } = conExtraccion();
    const ahora = new Date(s.nowMs);
    const orden: string[] = [];
    const marcarAusentes = vi.fn(async () => {
      orden.push('marcas');
      return { ...sinMarcas, marcas: { ...sinMarcas.marcas, retirada_por_metodo: 2 } };
    });
    const resultado = await analizarCombustibleFlota({
      ahora,
      logger,
      deps: {
        listarVehiculos: async () => vehiculos,
        leerCenso: async () => censo,
        leerSerie: async () => s.points,
        leerCargas: async () => [],
        guardar: async () => undefined,
        guardarDesviaciones: async () => {
          orden.push('desviaciones');
          return 1;
        },
        marcarAusentes,
      },
    });
    expect(orden).toEqual(['desviaciones', 'marcas']);
    expect(resultado.desviacionesMarcadas).toEqual({
      retirada_por_metodo: 2,
      cerrada_por_antiguedad: 0,
      confirmada_sin_deteccion: 0,
    });
    const [llamada] = marcarAusentes.mock.calls[0] as unknown as [
      {
        vehiculoId: string;
        iniciosEnCorrida: Date[];
        ventanaDesde: Date;
        cobertura: {
          primerNivelMs: number | null;
          ultimoNivelMs: number | null;
          tieneNivel: boolean;
        };
        ahora: Date;
      },
    ];
    expect(llamada.vehiculoId).toBe('v-1');
    expect(llamada.iniciosEnCorrida.map((d) => d.getTime())).toEqual([inicioMs]);
    expect(llamada.ventanaDesde.getTime()).toBe(ahora.getTime() - 30 * 24 * HORA);
    expect(llamada.cobertura).toEqual({
      primerNivelMs: s.points.find((p) => p.levelPct != null)?.tMs,
      ultimoNivelMs: s.points.filter((p) => p.levelPct != null).at(-1)?.tMs,
      tieneNivel: true,
    });
    expect(llamada.ahora).toBe(ahora);
  });

  it('también corre cuando el camión no trae ninguna desviación', async () => {
    const s = honestCycles(
      new SeriesBuilder({ capacityL: 560, startLiters: 200, withEngineCounter: true }),
      3,
    );
    const guardarDesviaciones = vi.fn(async () => 0);
    const marcarAusentes = vi.fn(async () => sinMarcas);
    await analizarCombustibleFlota({
      ahora: new Date(s.nowMs),
      logger,
      deps: {
        listarVehiculos: async () => vehiculos,
        leerCenso: async () => censo,
        leerSerie: async () => s.points,
        leerCargas: async () => [],
        guardar: async () => undefined,
        guardarDesviaciones,
        marcarAusentes,
      },
    });
    expect(guardarDesviaciones).not.toHaveBeenCalled();
    expect(marcarAusentes).toHaveBeenCalledTimes(1);
    const [llamada] = marcarAusentes.mock.calls[0] as unknown as [{ iniciosEnCorrida: Date[] }];
    expect(llamada.iniciosEnCorrida).toEqual([]);
  });

  it('un camión sin serie dice que no tiene nivel', async () => {
    const marcarAusentes = vi.fn(async () => sinMarcas);
    await analizarCombustibleFlota({
      ahora: new Date('2026-12-08T18:07:00Z'),
      logger,
      deps: {
        listarVehiculos: async () => vehiculos,
        leerCenso: async () => censo,
        leerSerie: async () => [],
        leerCargas: async () => [],
        guardar: async () => undefined,
        marcarAusentes,
      },
    });
    const [llamada] = marcarAusentes.mock.calls[0] as unknown as [{ cobertura: unknown }];
    expect(llamada.cobertura).toEqual({
      primerNivelMs: null,
      ultimoNivelMs: null,
      tieneNivel: false,
    });
  });

  it('las que la guarda dejó sin tocar quedan en el log con su motivo', async () => {
    const { s } = conExtraccion();
    const info = vi.fn();
    await analizarCombustibleFlota({
      ahora: new Date(s.nowMs),
      logger: { ...logger, info },
      deps: {
        listarVehiculos: async () => vehiculos,
        leerCenso: async () => censo,
        leerSerie: async () => s.points,
        leerCargas: async () => [],
        guardar: async () => undefined,
        marcarAusentes: async () => ({
          ...sinMarcas,
          omitidas: [{ id: 'd-9', motivo: 'serie_no_cubre' as const }],
        }),
      },
    });
    const aviso = info.mock.calls.find((c) => /sin tocar/.test(String(c[1])));
    expect(aviso?.[0]).toMatchObject({
      vehiculoId: 'v-1',
      omitidas: [{ id: 'd-9', motivo: 'serie_no_cubre' }],
    });
  });

  it('si marcar falla, el camión cuenta como analizado y el error se registra', async () => {
    const { s } = conExtraccion();
    const error = vi.fn();
    const resultado = await analizarCombustibleFlota({
      ahora: new Date(s.nowMs),
      logger: { ...logger, error },
      deps: {
        listarVehiculos: async () => vehiculos,
        leerCenso: async () => censo,
        leerSerie: async () => s.points,
        leerCargas: async () => [],
        guardar: async () => undefined,
        marcarAusentes: async () => {
          throw new Error('la tabla no responde');
        },
      },
    });
    expect(resultado.analizados).toBe(1);
    expect(resultado.fallidos).toBe(0);
    expect(resultado.desviacionesMarcadas).toEqual(sinMarcas.marcas);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[1]).toMatch(/dejó de detectar/);
  });
});

describe('una desviación marcada', () => {
  it('el cliente la ve igual que antes: la marca no cambia ni su estado ni si la ve', () => {
    const { s } = conExtraccion();
    const [d] = armar(s).desviaciones;
    if (!d) {
      throw new Error('sin desviación de prueba');
    }
    const fila = (datos: unknown) => ({
      id: '33333333-3333-4333-8333-333333333333',
      vehiculoId: VEHICULO,
      inicio: d.inicio,
      fin: d.fin,
      estado: 'sin_confirmar',
      datos,
      evidencia: d.evidencia,
      resolucion: null,
      causa: null,
      resueltaEn: null,
      resueltaPorNombre: null,
    });
    const sin = desviacionGuardadaDeFila(fila(d.datos));
    for (const tipo of ['retirada_por_metodo', 'cerrada_por_antiguedad'] as const) {
      const marca = { tipo, en: '2026-12-08T18:07:00.000Z', version_metodo: 10 };
      const con = desviacionGuardadaDeFila(fila({ ...d.datos, marca }));
      expect(con?.datos.marca).toEqual(marca);
      if (!con || !sin) {
        throw new Error('la fila no valida');
      }
      expect(desviacionListadaDe(con)).toEqual(desviacionListadaDe(sin));
      expect(desviacionVisibleParaCliente({ estado: con.estado, resolucion: null })).toBe(false);
    }
  });

  it('refrescarla desde una corrida le quita la marca: vuelve a quedar abierta', async () => {
    const [d] = desviacionesDePrueba();
    if (!d) {
      throw new Error('sin desviación de prueba');
    }
    const escritos: Record<string, unknown>[] = [];
    const db = {
      insert: () => ({
        values: (valores: Record<string, unknown>) => ({
          onConflictDoUpdate: async (conflicto: { set: Record<string, unknown> }) => {
            escritos.push(valores, conflicto.set);
          },
        }),
      }),
      update: () => {
        throw new Error('no debería actualizar');
      },
    };
    await guardarDesviaciones(db as never, {
      vehiculoId: VEHICULO,
      empresaId: EMPRESA,
      desviaciones: [{ ...d, estado: 'sin_confirmar' }],
      ahora: new Date('2026-12-08T19:07:00Z'),
    });
    expect(escritos).toHaveLength(2);
    for (const e of escritos) {
      expect(e.datos).not.toHaveProperty('marca');
    }
  });
});

const VEHICULO = '22222222-2222-4222-8222-222222222222';
const EMPRESA = '11111111-1111-4111-8111-111111111111';

function desviacionesDePrueba() {
  const { s } = conExtraccion();
  return armar(s).desviaciones;
}

describe('guardarDesviaciones', () => {
  function dbDe() {
    const inserciones: { valores: Record<string, unknown>; conflicto: Record<string, unknown> }[] =
      [];
    const actualizaciones: Record<string, unknown>[] = [];
    const db = {
      insert: (tabla: unknown) => {
        expect(tabla).toBe(desviacionesCombustible);
        return {
          values: (valores: Record<string, unknown>) => ({
            onConflictDoUpdate: async (conflicto: Record<string, unknown>) => {
              inserciones.push({ valores, conflicto });
            },
          }),
        };
      },
      update: (tabla: unknown) => {
        expect(tabla).toBe(desviacionesCombustible);
        return {
          set: (valores: Record<string, unknown>) => ({
            where: async () => {
              actualizaciones.push(valores);
            },
          }),
        };
      },
    };
    return { db: db as never, inserciones, actualizaciones };
  }
  const ahora = new Date('2026-12-06T12:00:00Z');

  it('una confirmada con la evidencia completa se inserta y queda congelada', async () => {
    const { db, inserciones } = dbDe();
    const [d] = desviacionesDePrueba();
    const n = await guardarDesviaciones(db, {
      vehiculoId: VEHICULO,
      empresaId: EMPRESA,
      desviaciones: d ? [d] : [],
      ahora,
    });
    expect(n).toBe(1);
    expect(inserciones).toHaveLength(1);
    const { valores, conflicto } = inserciones[0] as (typeof inserciones)[number];
    expect(valores).toMatchObject({
      vehiculoId: VEHICULO,
      empresaId: EMPRESA,
      inicio: d?.inicio,
      fin: d?.fin,
      estado: 'confirmada',
      congeladaEn: ahora,
    });
    // Una fila congelada o resuelta no se vuelve a escribir.
    expect(conflicto.setWhere).toBeDefined();
    expect(conflicto.set).not.toHaveProperty('creadaEn');
  });

  it('una sin confirmar, o con la evidencia incompleta, no se congela', async () => {
    const { db, inserciones } = dbDe();
    const [d] = desviacionesDePrueba();
    if (!d) {
      throw new Error('sin desviación de prueba');
    }
    await guardarDesviaciones(db, {
      vehiculoId: VEHICULO,
      empresaId: EMPRESA,
      desviaciones: [
        { ...d, estado: 'sin_confirmar' },
        { ...d, evidenciaCompleta: false },
      ],
      ahora,
    });
    expect(inserciones.map((i) => i.valores.congeladaEn)).toEqual([null, null]);
  });

  it('una que el balance descartó no se crea: solo actualiza la fila que ya existía', async () => {
    const { db, inserciones, actualizaciones } = dbDe();
    const [d] = desviacionesDePrueba();
    if (!d) {
      throw new Error('sin desviación de prueba');
    }
    const n = await guardarDesviaciones(db, {
      vehiculoId: VEHICULO,
      empresaId: EMPRESA,
      desviaciones: [{ ...d, estado: 'descartada' }],
      ahora,
    });
    expect(n).toBe(0);
    expect(inserciones).toEqual([]);
    expect(actualizaciones).toHaveLength(1);
    expect(actualizaciones[0]).toMatchObject({ estado: 'descartada', actualizadaEn: ahora });
  });

  it('datos que no validan no se guardan', async () => {
    const { db } = dbDe();
    const [d] = desviacionesDePrueba();
    if (!d) {
      throw new Error('sin desviación de prueba');
    }
    await expect(
      guardarDesviaciones(db, {
        vehiculoId: VEHICULO,
        empresaId: EMPRESA,
        desviaciones: [{ ...d, evidencia: { ...d.evidencia, km: -1 } }],
        ahora,
      }),
    ).rejects.toThrow();
  });
});

describe('leer desviaciones guardadas', () => {
  function fila(extra: Record<string, unknown> = {}) {
    const [d] = desviacionesDePrueba();
    if (!d) {
      throw new Error('sin desviación de prueba');
    }
    return {
      id: '33333333-3333-4333-8333-333333333333',
      vehiculoId: VEHICULO,
      inicio: d.inicio,
      fin: d.fin,
      estado: d.estado,
      datos: d.datos,
      evidencia: d.evidencia,
      resolucion: null,
      causa: null,
      resueltaEn: null,
      resueltaPorNombre: null,
      ...extra,
    };
  }

  it('una fila válida se lee como desviación guardada', () => {
    const d = desviacionGuardadaDeFila(fila());
    expect(d?.id).toBe('33333333-3333-4333-8333-333333333333');
    expect(d?.estado).toBe('confirmada');
    expect(d?.resolucion).toBeNull();
  });

  it('con resolución, trae la causa y quién la resolvió', () => {
    const d = desviacionGuardadaDeFila(
      fila({
        resolucion: 'explicada',
        causa: 'Lectura alta después de una carga parcial.',
        resueltaEn: new Date('2026-12-05T15:00:00Z'),
        resueltaPorNombre: 'Persona de Booster',
      }),
    );
    expect(d?.resolucion).toEqual({
      tipo: 'explicada',
      causa: 'Lectura alta después de una carga parcial.',
      resuelta_en: '2026-12-05T15:00:00.000Z',
      resuelta_por: 'Persona de Booster',
    });
  });

  it('una evidencia de otra versión o con otra forma se trata como ausente', () => {
    expect(desviacionGuardadaDeFila(fila({ evidencia: { version: 99 } }))).toBeNull();
    expect(desviacionGuardadaDeFila(fila({ datos: {} }))).toBeNull();
    expect(desviacionGuardadaDeFila(fila({ estado: 'otra' }))).toBeNull();
  });

  function dbLectura(filas: unknown[]) {
    const tablas: unknown[] = [];
    const cadena = {
      leftJoin: () => cadena,
      innerJoin: () => cadena,
      where: () => cadena,
      orderBy: () => Object.assign(Promise.resolve(filas), { limit: async () => filas }),
      limit: async () => filas,
    };
    const db = {
      select: () => ({
        from: (tabla: unknown) => {
          tablas.push(tabla);
          return cadena;
        },
      }),
    };
    return { db: db as never, tablas };
  }

  it('lista las del vehículo, sin las que no validan', async () => {
    const { db, tablas } = dbLectura([fila(), fila({ datos: {} })]);
    const lista = await listarDesviacionesDeVehiculo(db, VEHICULO);
    expect(lista).toHaveLength(1);
    expect(tablas).toEqual([desviacionesCombustible]);
  });

  it('lee una por su id; null si no existe', async () => {
    expect((await desviacionDeVehiculo(dbLectura([fila()]).db, VEHICULO, 'x'))?.vehiculo_id).toBe(
      VEHICULO,
    );
    expect(await desviacionDeVehiculo(dbLectura([]).db, VEHICULO, 'x')).toBeNull();
  });

  it('para Booster lista todas, sin las que no validan', async () => {
    const { db, tablas } = dbLectura([
      fila(),
      fila({ estado: 'sin_confirmar' }),
      fila({ datos: {} }),
    ]);
    const lista = await listarDesviacionesPlataforma(db);
    expect(lista.map((d) => d.estado)).toEqual(['confirmada', 'sin_confirmar']);
    expect(tablas).toEqual([desviacionesCombustible]);
  });

  it('para Booster lee una con su camión y su empresa; null si no existe o no valida', async () => {
    const con = { patente: 'ABCD12', empresa: 'Transportes de Prueba SpA' };
    const leida = await desviacionPlataforma(dbLectura([fila(con)]).db, 'x');
    expect(leida?.patente).toBe('ABCD12');
    expect(leida?.empresa).toBe('Transportes de Prueba SpA');
    expect(leida?.desviacion.vehiculo_id).toBe(VEHICULO);
    expect(await desviacionPlataforma(dbLectura([]).db, 'x')).toBeNull();
    expect(await desviacionPlataforma(dbLectura([fila({ ...con, datos: {} })]).db, 'x')).toBeNull();
  });

  it('la fila de una lista trae el estado del informe: manda la resolución', () => {
    const d = desviacionGuardadaDeFila(
      fila({
        estado: 'sin_confirmar',
        resolucion: 'explicada',
        causa: 'Lectura alta después de una carga parcial.',
        resueltaEn: new Date('2026-12-05T15:00:00Z'),
      }),
    );
    if (!d) {
      throw new Error('la fila debía validar');
    }
    expect(desviacionListadaDe(d)).toMatchObject({ id: d.id, estado: 'explicada' });
    expect(desviacionListadaDe({ ...d, resolucion: null }).estado).toBe('por_analizar');
  });

  describe('resolverDesviacion', () => {
    const ahora = new Date('2026-12-06T12:00:00Z');
    const entrada = {
      desviacionId: '33333333-3333-4333-8333-333333333333',
      resolucion: 'explicada' as const,
      causa: 'Lectura alta después de una carga parcial.',
      usuarioId: 'u-booster',
      ahora,
    };
    function dbResolver(actualizadas: unknown[], filas: unknown[]) {
      const cambios: Record<string, unknown>[] = [];
      const lectura = dbLectura(filas).db as unknown as { select: unknown };
      const db = {
        select: lectura.select,
        update: (tabla: unknown) => {
          expect(tabla).toBe(desviacionesCombustible);
          return {
            set: (valores: Record<string, unknown>) => {
              cambios.push(valores);
              return { where: () => ({ returning: async () => actualizadas }) };
            },
          };
        },
      };
      return { db: db as never, cambios };
    }

    it('escribe la conclusión, la causa, quién y cuándo, y devuelve la desviación', async () => {
      const resuelta = fila({
        patente: 'ABCD12',
        empresa: 'Transportes de Prueba SpA',
        resolucion: 'explicada',
        causa: entrada.causa,
        resueltaEn: ahora,
        resueltaPorNombre: 'Persona de Booster',
      });
      const { db, cambios } = dbResolver([{ id: entrada.desviacionId }], [resuelta]);
      const d = await resolverDesviacion(db, entrada);
      expect(cambios).toEqual([
        {
          resolucion: 'explicada',
          causa: entrada.causa,
          resueltaEn: ahora,
          resueltaPor: 'u-booster',
          actualizadaEn: ahora,
        },
      ]);
      expect(d?.resolucion).toEqual({
        tipo: 'explicada',
        causa: entrada.causa,
        resuelta_en: ahora.toISOString(),
        resuelta_por: 'Persona de Booster',
      });
    });

    it('una desviación que no existe → null, sin leer', async () => {
      const { db } = dbResolver([], [fila()]);
      expect(await resolverDesviacion(db, entrada)).toBeNull();
    });
  });
});
