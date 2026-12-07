import { TIPOS_PENDIENTE_PANEL, VERSION_METODO_COMBUSTIBLE } from '@booster-ai/shared-schemas';
import { describe, expect, it, vi } from 'vitest';
import { armarAnalisisCombustible } from './analisis-combustible.js';
import { pendientesPanel } from './pendientes-panel.js';

/**
 * `.specs/frente10-panel-pendientes`: el armado de los pendientes del panel.
 * Las consultas se prueban contra Postgres en
 * `test/integration/pendientes-panel.integration.test.ts`.
 */
const AHORA = new Date('2026-12-07T15:00:00.000Z');
const DIA = 86_400_000;

/** Cada `select` resuelve con el siguiente arreglo de la cola, termine donde termine la cadena. */
function dbCon(selects: unknown[][]) {
  const cola = [...selects];
  const select = vi.fn(() => {
    const chain: Record<string, unknown> = {};
    for (const paso of ['from', 'innerJoin', 'leftJoin', 'where']) {
      chain[paso] = vi.fn(() => chain);
    }
    chain.then = (resolver: (filas: unknown[]) => unknown) =>
      Promise.resolve(cola.shift() ?? []).then(resolver);
    return chain;
  });
  return { db: { select } as never, restantes: () => cola.length };
}

function analisis(fuente: 'ninguna' | 'nivel', dejoDeEnviarEn: string | null) {
  return armarAnalisisCombustible({
    puntos: [],
    capacidadDeclaradaL: 560,
    fuenteCombustibleCan: '83',
    deteccion: {
      fuente,
      lecturas_recientes: 500,
      en_movimiento: true,
      dejo_de_enviar_en: dejoDeEnviarEn,
      contador: {
        detectado: false,
        porcentaje_recientes: 0,
        ultima_lectura_en: null,
        avance_l: null,
      },
      nivel: {
        detectado: fuente === 'nivel',
        porcentaje_recientes: fuente === 'nivel' ? 100 : 0,
        ultima_lectura_en: null,
        valores_distintos: fuente === 'nivel' ? 12 : 0,
      },
    },
    cargas: [],
    desde: new Date(AHORA.getTime() - 30 * DIA),
    hasta: AHORA,
    ahora: AHORA,
  });
}

const cuenta = (n: number, desde: string | null) => [{ n: String(n), desde }];

describe('pendientesPanel', () => {
  it('sin nada pendiente: los siete tipos en cero y sin fechas', async () => {
    const { db } = dbCon([]);
    const r = await pendientesPanel({ db, ahora: AHORA });
    expect(r.calculado_en).toBe(AHORA.toISOString());
    expect(r.pendientes.map((p) => p.tipo)).toEqual([...TIPOS_PENDIENTE_PANEL]);
    for (const p of r.pendientes) {
      expect(p).toMatchObject({ cantidad: 0, desde: null, vence_en: null, origen_proximo: null });
    }
  });

  it('arma cada tipo con su cantidad y su antigüedad', async () => {
    const creado = new Date('2026-10-01T00:00:00.000Z');
    const { db, restantes } = dbCon([
      // Invitaciones: enlaces de alta, códigos de activación, invitaciones por correo.
      [{ venceEn: new Date('2026-12-09T15:00:00.000Z') }, { venceEn: null }],
      [
        { venceEn: new Date('2026-12-10T15:00:00.000Z'), esPersonal: true },
        { venceEn: new Date('2026-12-11T15:00:00.000Z'), esPersonal: false },
        { venceEn: null, esPersonal: false },
      ],
      [
        { venceEn: new Date('2026-12-08T15:00:00.000Z'), tipo: 'stakeholder' },
        { venceEn: new Date('2026-12-12T15:00:00.000Z'), tipo: 'personal_booster' },
      ],
      // Solicitudes de acceso.
      cuenta(2, '2026-09-09T12:00:00.000Z'),
      // Camiones con equipo: uno dejó de enviar, uno sin análisis, uno con un
      // análisis de otra versión, uno que sí envía.
      [
        {
          id: 'dejo',
          creadoEn: creado,
          resultado: analisis('ninguna', '2026-11-20T00:00:00.000Z'),
        },
        { id: 'sin-analisis', creadoEn: creado, resultado: null },
        {
          id: 'version-vieja',
          creadoEn: new Date('2026-11-01T00:00:00.000Z'),
          resultado: { ...analisis('nivel', null), version_metodo: VERSION_METODO_COMBUSTIBLE - 1 },
        },
        { id: 'envia', creadoEn: creado, resultado: analisis('nivel', null) },
      ],
      // Equipos asociados: el camión sin análisis espera desde su asociación más reciente.
      [
        { vehiculoId: 'sin-analisis', asignadoEn: new Date('2026-10-05T00:00:00.000Z') },
        { vehiculoId: 'sin-analisis', asignadoEn: new Date('2026-10-15T00:00:00.000Z') },
        { vehiculoId: 'sin-analisis', asignadoEn: new Date('2026-10-10T00:00:00.000Z') },
        { vehiculoId: null, asignadoEn: null },
      ],
      cuenta(1, '2026-12-01T00:00:00.000Z'),
      cuenta(3, '2026-11-30T00:00:00.000Z'),
      cuenta(0, '2026-11-29T00:00:00.000Z'),
      cuenta(4, '2026-11-28T00:00:00.000Z'),
    ]);

    const r = await pendientesPanel({ db, ahora: AHORA });
    expect(restantes()).toBe(0);
    expect(r.pendientes).toEqual([
      {
        tipo: 'solicitudes_acceso',
        cantidad: 2,
        desde: '2026-09-09T12:00:00.000Z',
        vence_en: null,
        origen_proximo: null,
      },
      {
        tipo: 'invitaciones_por_vencer',
        cantidad: 5,
        desde: null,
        vence_en: '2026-12-08T15:00:00.000Z',
        origen_proximo: 'correo_stakeholder',
      },
      {
        tipo: 'camiones_sin_lectura',
        cantidad: 3,
        desde: '2026-10-15T00:00:00.000Z',
        vence_en: null,
        origen_proximo: null,
      },
      {
        tipo: 'equipos_sin_vehiculo',
        cantidad: 1,
        desde: '2026-12-01T00:00:00.000Z',
        vence_en: null,
        origen_proximo: null,
      },
      {
        tipo: 'solicitudes_booster',
        cantidad: 3,
        desde: '2026-11-30T00:00:00.000Z',
        vence_en: null,
        origen_proximo: null,
      },
      // Con cero pendientes no hay antigüedad, aunque la consulta traiga una fecha.
      {
        tipo: 'desistimientos_por_resolver',
        cantidad: 0,
        desde: null,
        vence_en: null,
        origen_proximo: null,
      },
      {
        tipo: 'desviaciones_por_revisar',
        cantidad: 4,
        desde: '2026-11-28T00:00:00.000Z',
        vence_en: null,
        origen_proximo: null,
      },
    ]);
  });

  it('el origen de la invitación más próxima dice dónde se reenvía', async () => {
    const venceEn = new Date('2026-12-08T15:00:00.000Z');
    const casos: Array<[unknown[][], string]> = [
      [[[{ venceEn }], [], []], 'enlace_alta'],
      [[[], [{ venceEn, esPersonal: true }], []], 'codigo_personal'],
      [[[], [{ venceEn, esPersonal: false }], []], 'codigo_empresa'],
      [[[], [], [{ venceEn, tipo: 'personal_booster' }]], 'correo_personal'],
    ];
    for (const [selects, origen] of casos) {
      const r = await pendientesPanel({ db: dbCon(selects).db, ahora: AHORA });
      expect(r.pendientes[1]).toMatchObject({ cantidad: 1, origen_proximo: origen });
    }
  });

  it('sin `ahora` usa el reloj', async () => {
    const r = await pendientesPanel({ db: dbCon([]).db });
    expect(Math.abs(new Date(r.calculado_en).getTime() - Date.now())).toBeLessThan(5_000);
  });
});
