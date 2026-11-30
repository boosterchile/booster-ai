import { describe, expect, it } from 'vitest';
import {
  MAX_MENSAJES_POR_HORA,
  type MensajeReciente,
  puedeEnviarMensajeCorto,
} from './mensajes-cortos.js';

const AHORA = new Date('2026-11-30T15:00:00.000Z');
const hace = (
  min: number,
  codigo = 'porton_trasero',
  hora: string | null = null,
): MensajeReciente => ({
  codigo,
  hora,
  creadoEn: new Date(AHORA.getTime() - min * 60_000),
});
const nuevo = { codigo: 'preguntar_al_llegar', hora: null };

describe('puedeEnviarMensajeCorto', () => {
  it('con el viaje asignado o en camino, y sin mensajes previos, se envía', () => {
    for (const estado of ['asignado', 'recogido']) {
      expect(
        puedeEnviarMensajeCorto({ estadoAsignacion: estado, recientes: [], nuevo, ahora: AHORA }),
      ).toBe('ok');
    }
  });

  it('con el viaje entregado o cancelado no se envía', () => {
    for (const estado of ['entregado', 'cancelado']) {
      expect(
        puedeEnviarMensajeCorto({ estadoAsignacion: estado, recientes: [], nuevo, ahora: AHORA }),
      ).toBe('viaje_cerrado');
    }
  });

  it('el séptimo mensaje en una hora se rechaza; los de hace más de una hora no cuentan', () => {
    const seis = Array.from({ length: MAX_MENSAJES_POR_HORA }, (_, i) => hace(i * 9 + 1));
    expect(
      puedeEnviarMensajeCorto({
        estadoAsignacion: 'recogido',
        recientes: seis,
        nuevo,
        ahora: AHORA,
      }),
    ).toBe('limite_mensajes');
    const viejos = seis.map((m, i) => (i < 2 ? { ...m, creadoEn: hace(61 + i).creadoEn } : m));
    expect(
      puedeEnviarMensajeCorto({
        estadoAsignacion: 'recogido',
        recientes: viejos,
        nuevo,
        ahora: AHORA,
      }),
    ).toBe('ok');
  });

  it('el mismo mensaje no se repite dentro de 10 minutos', () => {
    expect(
      puedeEnviarMensajeCorto({
        estadoAsignacion: 'recogido',
        recientes: [hace(9, 'preguntar_al_llegar')],
        nuevo,
        ahora: AHORA,
      }),
    ).toBe('limite_mensajes');
    expect(
      puedeEnviarMensajeCorto({
        estadoAsignacion: 'recogido',
        recientes: [hace(11, 'preguntar_al_llegar')],
        nuevo,
        ahora: AHORA,
      }),
    ).toBe('ok');
  });

  it('recibo_hasta con otra hora no es el mismo mensaje', () => {
    expect(
      puedeEnviarMensajeCorto({
        estadoAsignacion: 'recogido',
        recientes: [hace(2, 'recibo_hasta', '18:00')],
        nuevo: { codigo: 'recibo_hasta', hora: '17:30' },
        ahora: AHORA,
      }),
    ).toBe('ok');
  });
});

// --- lectura y escritura, con un doble de base de datos ---------------------
import { vi } from 'vitest';
import {
  enviarMensajeCorto,
  listarMensajesCortos,
  marcarMensajesLeidos,
} from './mensajes-cortos.js';

function dbCon(colas: { selects: unknown[][] }) {
  const selects = [...colas.selects];
  const inserts: Array<Record<string, unknown>> = [];
  const sets: Array<Record<string, unknown>> = [];
  const chain: Record<string, unknown> = {
    from: vi.fn(() => chain),
    where: vi.fn(() => chain),
    orderBy: vi.fn(() => chain),
    limit: vi.fn(async () => selects.shift() ?? []),
  };
  return {
    inserts,
    sets,
    db: {
      select: vi.fn(() => chain),
      insert: vi.fn(() => ({
        values: vi.fn((v: Record<string, unknown>) => {
          inserts.push(v);
          return { returning: vi.fn(async () => [{ id: 'm-nuevo', creadoEn: AHORA }]) };
        }),
      })),
      update: vi.fn(() => ({
        set: vi.fn((v: Record<string, unknown>) => {
          sets.push(v);
          return { where: vi.fn(async () => undefined) };
        }),
      })),
    } as never,
  };
}

describe('enviarMensajeCorto', () => {
  const base = {
    assignmentId: 'a1',
    codigo: 'porton_trasero' as const,
    hora: null,
    ahora: AHORA,
  };

  it('quien recibe: se guarda como destinatario y sin usuario', async () => {
    const { db, inserts } = dbCon({ selects: [[{ status: 'recogido' }], []] });
    const r = await enviarMensajeCorto({ ...base, db, remitente: 'destinatario', userId: null });
    expect(r).toEqual({ ok: true, id: 'm-nuevo', creadoEn: AHORA });
    expect(inserts).toEqual([
      {
        asignacionId: 'a1',
        remitente: 'destinatario',
        codigo: 'porton_trasero',
        hora: null,
        enviadoPor: null,
      },
    ]);
  });

  it('generador: se guarda con su usuario', async () => {
    const { db, inserts } = dbCon({ selects: [[{ status: 'asignado' }], []] });
    await enviarMensajeCorto({ ...base, db, remitente: 'generador', userId: 'u-gen' });
    expect(inserts[0]).toMatchObject({ remitente: 'generador', enviadoPor: 'u-gen' });
  });

  it('asignación inexistente, viaje cerrado o límite: no inserta', async () => {
    const casos: Array<[unknown[][], string]> = [
      [[[]], 'assignment_not_found'],
      [[[{ status: 'entregado' }], []], 'viaje_cerrado'],
      [[[{ status: 'recogido' }], [hace(2)]], 'limite_mensajes'],
    ];
    for (const [selects, code] of casos) {
      const { db, inserts } = dbCon({ selects });
      const r = await enviarMensajeCorto({ ...base, db, remitente: 'destinatario', userId: null });
      expect(r).toEqual({ ok: false, code });
      expect(inserts).toEqual([]);
    }
  });
});

describe('listarMensajesCortos', () => {
  it('arma el texto del catálogo y omite códigos que ya no existen', async () => {
    const { db } = dbCon({
      selects: [
        [
          {
            id: 'm2',
            remitente: 'generador',
            codigo: 'recibo_hasta',
            hora: '18:00',
            creadoEn: AHORA,
            leidoEn: null,
          },
          {
            id: 'm1',
            remitente: 'destinatario',
            codigo: 'codigo_retirado',
            hora: null,
            creadoEn: AHORA,
            leidoEn: null,
          },
          {
            id: 'm0',
            remitente: 'destinatario',
            codigo: 'porton_trasero',
            hora: null,
            creadoEn: AHORA,
            leidoEn: AHORA,
          },
        ],
      ],
    });
    const mensajes = await listarMensajesCortos({ db, assignmentId: 'a1' });
    expect(mensajes.map((m) => [m.id, m.texto, m.leido_en])).toEqual([
      ['m2', 'Hoy recibimos hasta las 18:00.', null],
      ['m0', 'Recibo por el portón de atrás.', AHORA.toISOString()],
    ]);
  });
});

describe('marcarMensajesLeidos', () => {
  it('pone la hora de lectura', async () => {
    const { db, sets } = dbCon({ selects: [] });
    await marcarMensajesLeidos({ db, assignmentId: 'a1', ids: ['m1'], ahora: AHORA });
    expect(sets).toEqual([{ leidoEn: AHORA }]);
  });
});
