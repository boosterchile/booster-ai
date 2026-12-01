import { describe, expect, it } from 'vitest';
import { ESTADOS_CARGA_ACTIVOS } from './estados-carga.js';
import {
  type CargaEnLista,
  ordenarPorUrgencia,
  quePasaAhora,
  resumenDeActivas,
} from './que-pasa-ahora.js';

/** Martes 1 de diciembre de 2026, 12:00 en Santiago (15:00 UTC). */
const AHORA = new Date('2026-12-01T15:00:00.000Z');
const MIN = 60_000;
const HORA = 60 * MIN;
const en = (ms: number) => new Date(AHORA.getTime() + ms).toISOString();

function carga(parcial: Partial<CargaEnLista> = {}): CargaEnLista {
  return {
    status: 'ofertas_enviadas',
    created_at: en(-20 * MIN),
    pickup_window_start: en(21 * HORA),
    pickup_window_end: en(25 * HORA),
    forma_asignacion: 'automatica',
    plazo_eleccion_hasta: null,
    postulantes: 0,
    ofertas_pendientes: 3,
    transportista_nombre: null,
    retirado_en: null,
    ...parcial,
  };
}

describe('quePasaAhora — hay que elegir', () => {
  it('con postulantes dice «Te toca a ti», cuántos y hasta cuándo', () => {
    const q = quePasaAhora(
      carga({
        status: 'esperando_eleccion',
        forma_asignacion: 'elijo_yo',
        postulantes: 2,
        plazo_eleccion_hasta: en(3 * HORA),
      }),
      AHORA,
    );
    expect(q).toEqual({
      etiqueta: 'Te toca a ti',
      tono: 'te_toca',
      frase: '2 transportistas postularon. Puedes elegir hasta hoy a las 15:00.',
      transportista: 'Por elegir',
      accion: 'Elegir transportista',
    });
  });

  it('en «Pido ofertas» habla de ofertas; con uno, en singular', () => {
    expect(
      quePasaAhora(
        carga({
          status: 'esperando_eleccion',
          forma_asignacion: 'pido_ofertas',
          postulantes: 1,
          plazo_eleccion_hasta: en(26 * HORA),
        }),
        AHORA,
      ).frase,
    ).toBe('1 transportista hizo su oferta. Puedes elegir hasta mañana a las 14:00.');
  });

  it('sin el conteo (un api anterior) igual dice que le toca elegir', () => {
    const q = quePasaAhora(
      carga({ status: 'esperando_eleccion', postulantes: undefined, forma_asignacion: undefined }),
      AHORA,
    );
    expect(q.tono).toBe('te_toca');
    expect(q.frase).toBe('Hay transportistas esperando tu elección.');
  });
});

describe('quePasaAhora — buscando transportista', () => {
  it('automática con invitaciones vivas: hace cuánto se publicó y cuántos la evalúan', () => {
    expect(quePasaAhora(carga(), AHORA)).toEqual({
      etiqueta: 'Buscando transportista',
      tono: 'espera',
      frase: 'Publicada hace 20 minutos. La están evaluando 3 transportistas.',
      transportista: 'Sin asignar',
      accion: 'Ver',
    });
    expect(quePasaAhora(carga({ ofertas_pendientes: 1 }), AHORA).frase).toBe(
      'Publicada hace 20 minutos. La está evaluando 1 transportista.',
    );
  });

  it('automática con las invitaciones vencidas: sigue abierta hasta el retiro', () => {
    expect(
      quePasaAhora(carga({ ofertas_pendientes: 0, created_at: en(-3 * HORA) }), AHORA).frase,
    ).toBe(
      'Publicada hace 3 horas. Las invitaciones vencieron; sigue abierta para que un transportista la tome hasta el retiro.',
    );
  });

  it('recién publicada, todavía sin invitaciones', () => {
    expect(
      quePasaAhora(carga({ status: 'esperando_match', created_at: en(-30_000) }), AHORA).frase,
    ).toBe('Publicada hace un momento. Estamos buscando transportistas.');
    expect(quePasaAhora(carga({ status: 'emparejando' }), AHORA).etiqueta).toBe(
      'Buscando transportista',
    );
  });

  it('«Elijo yo» y «Pido ofertas» sin postulantes: nadie todavía, y hasta cuándo', () => {
    const elijo = quePasaAhora(
      carga({ forma_asignacion: 'elijo_yo', plazo_eleccion_hasta: en(50 * HORA) }),
      AHORA,
    );
    expect(elijo.etiqueta).toBe('Esperando postulantes');
    expect(elijo.frase).toBe(
      'Todavía nadie postuló. El plazo para elegir termina el jueves 3 de diciembre a las 14:00.',
    );
    expect(
      quePasaAhora(
        carga({ forma_asignacion: 'pido_ofertas', plazo_eleccion_hasta: en(3 * HORA) }),
        AHORA,
      ).frase,
    ).toBe('Todavía no llegan ofertas. El plazo para elegir termina hoy a las 15:00.');
  });

  it('«Directa»: el invitado tiene hasta el plazo para aceptar', () => {
    expect(
      quePasaAhora(
        carga({ forma_asignacion: 'directa', plazo_eleccion_hasta: en(3 * HORA) }),
        AHORA,
      ),
    ).toMatchObject({
      etiqueta: 'Esperando respuesta',
      frase: 'El transportista que invitaste tiene hasta hoy a las 15:00 para aceptar.',
    });
  });
});

describe('quePasaAhora — con transportista', () => {
  it('asignada: cuándo es el retiro y quién lo hace', () => {
    expect(
      quePasaAhora(
        carga({ status: 'asignado', transportista_nombre: 'Transportes del Norte' }),
        AHORA,
      ),
    ).toEqual({
      etiqueta: 'Asignada',
      tono: 'en_curso',
      frase: 'El retiro es mañana a las 09:00.',
      transportista: 'Transportes del Norte',
      accion: 'Ver',
    });
  });

  it('asignada con la ventana de retiro terminada: el retiro no se ha registrado', () => {
    expect(
      quePasaAhora(
        carga({
          status: 'asignado',
          transportista_nombre: 'Transportes del Norte',
          pickup_window_start: en(-6 * HORA),
          pickup_window_end: en(-2 * HORA),
        }),
        AHORA,
      ).frase,
    ).toBe('La ventana de retiro terminó hoy a las 10:00 y el retiro todavía no se registra.');
  });

  it('en camino: a qué hora se retiró', () => {
    expect(
      quePasaAhora(
        carga({
          status: 'en_proceso',
          transportista_nombre: 'Transportes del Norte',
          retirado_en: en(-48 * MIN),
        }),
        AHORA,
      ),
    ).toEqual({
      etiqueta: 'En camino',
      tono: 'en_curso',
      frase: 'Se retiró hoy a las 11:12. Va camino a la entrega.',
      transportista: 'Transportes del Norte',
      accion: 'Ver en el mapa',
    });
    expect(quePasaAhora(carga({ status: 'en_proceso' }), AHORA).frase).toBe(
      'Va camino a la entrega.',
    );
  });
});

describe('quePasaAhora — toda carga activa tiene su frase', () => {
  const formas = ['automatica', 'elijo_yo', 'pido_ofertas', 'directa', undefined];

  it.each([...ESTADOS_CARGA_ACTIVOS])('%s, en todas las formas y sin fechas', (status) => {
    for (const forma_asignacion of formas) {
      for (const base of [carga(), carga({ pickup_window_start: null, pickup_window_end: null })]) {
        const q = quePasaAhora(
          { ...base, status, forma_asignacion, plazo_eleccion_hasta: null },
          AHORA,
        );
        expect(q.etiqueta).not.toBe('');
        expect(q.frase).toMatch(/\.$/);
        expect(q.frase).not.toMatch(/undefined|null|NaN|Invalid/);
        expect(q.accion).not.toBe('');
      }
    }
  });

  it('un borrador dice que no está publicado', () => {
    expect(quePasaAhora(carga({ status: 'borrador' }), AHORA)).toMatchObject({
      etiqueta: 'Borrador',
      frase: 'Todavía no está publicada.',
    });
  });
});

describe('resumen y orden', () => {
  const lista = [
    carga({ status: 'asignado' }),
    carga({ status: 'esperando_eleccion', postulantes: 2 }),
    carga(),
  ];

  it('las que esperan una elección van primero; el resto conserva su orden', () => {
    expect(ordenarPorUrgencia(lista).map((c) => c.status)).toEqual([
      'esperando_eleccion',
      'asignado',
      'ofertas_enviadas',
    ]);
  });

  it('el título dice cuántas hay y cuántas esperan una elección', () => {
    expect(resumenDeActivas(lista)).toBe('3 cargas activas. Una espera que elijas transportista.');
    expect(
      resumenDeActivas([...lista, carga({ status: 'esperando_eleccion', postulantes: 1 })]),
    ).toBe('4 cargas activas. 2 esperan que elijas transportista.');
    expect(resumenDeActivas([carga()])).toBe('1 carga activa.');
    expect(resumenDeActivas([])).toBe('No tienes cargas activas.');
  });
});
