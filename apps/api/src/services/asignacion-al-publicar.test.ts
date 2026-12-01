import { describe, expect, it } from 'vitest';
import { formasParaPublicar, resolverAsignacionAlPublicar } from './asignacion-al-publicar.js';

const MIN = 60_000;
const HORA = 60 * MIN;
const AHORA = new Date('2026-12-02T12:00:00.000Z');
const en = (ms: number) => new Date(AHORA.getTime() + ms);
const base = { publicadaEn: AHORA, inicioVentana: en(72 * HORA), formasActivas: ['elijo_yo'] };

describe('resolverAsignacionAlPublicar', () => {
  it('sin pedido, o con automática, la carga queda como siempre', () => {
    const automatica = {
      ok: true,
      valores: { formaAsignacion: 'automatica', plazoEleccionHasta: null, invitadosMax: null },
    };
    expect(resolverAsignacionAlPublicar({ ...base, pedido: undefined })).toEqual(automatica);
    expect(
      resolverAsignacionAlPublicar({ ...base, pedido: { forma: 'automatica', invitados: 9 } }),
    ).toEqual(automatica);
  });

  it('«Elijo yo» encendida: plazo por defecto de la programada e invitados por defecto', () => {
    expect(resolverAsignacionAlPublicar({ ...base, pedido: { forma: 'elijo_yo' } })).toEqual({
      ok: true,
      valores: { formaAsignacion: 'elijo_yo', plazoEleccionHasta: en(24 * HORA), invitadosMax: 5 },
    });
  });

  it('respeta el plazo y los invitados pedidos; «todos» queda sin tope', () => {
    expect(
      resolverAsignacionAlPublicar({
        ...base,
        pedido: { forma: 'elijo_yo', plazo_minutos: 90, invitados: 12 },
      }),
    ).toEqual({
      ok: true,
      valores: { formaAsignacion: 'elijo_yo', plazoEleccionHasta: en(90 * MIN), invitadosMax: 12 },
    });
    expect(
      resolverAsignacionAlPublicar({ ...base, pedido: { forma: 'elijo_yo', invitados: 'todos' } }),
    ).toMatchObject({ ok: true, valores: { invitadosMax: null } });
  });

  it('una forma que el PO no encendió se rechaza', () => {
    expect(
      resolverAsignacionAlPublicar({ ...base, formasActivas: [], pedido: { forma: 'elijo_yo' } }),
    ).toEqual({ ok: false, code: 'forma_no_activa' });
  });

  it('una forma encendida pero sin flujo construido se rechaza', () => {
    expect(
      resolverAsignacionAlPublicar({
        ...base,
        formasActivas: ['elijo_yo', 'pido_ofertas', 'directa'],
        pedido: { forma: 'pido_ofertas' },
      }),
    ).toEqual({ ok: false, code: 'forma_no_disponible' });
  });

  it('con el retiro a menos de 2 h 30 no hay tiempo para elegir', () => {
    expect(
      resolverAsignacionAlPublicar({
        ...base,
        inicioVentana: en(2 * HORA),
        pedido: { forma: 'elijo_yo' },
      }),
    ).toEqual({ ok: false, code: 'sin_tiempo_para_elegir' });
  });
});

describe('formasParaPublicar', () => {
  it('con «Elijo yo» apagada solo se ofrece la automática', () => {
    expect(
      formasParaPublicar({ ahora: AHORA, inicioVentana: en(72 * HORA), formasActivas: [] }),
    ).toMatchObject({ modalidad: 'programada', formas: ['automatica'], por_defecto: 'automatica' });
  });

  it('programada con «Elijo yo» encendida: se propone «Elijo yo» y 24 horas', () => {
    expect(
      formasParaPublicar({
        ahora: AHORA,
        inicioVentana: en(72 * HORA),
        formasActivas: ['elijo_yo'],
      }),
    ).toEqual({
      modalidad: 'programada',
      formas: ['automatica', 'elijo_yo'],
      por_defecto: 'elijo_yo',
      plazo_por_defecto_minutos: 24 * 60,
      invitados_por_defecto: 5,
    });
  });

  it('inmediata: se propone la automática y 30 minutos; sin tiempo, solo la automática', () => {
    expect(
      formasParaPublicar({
        ahora: AHORA,
        inicioVentana: en(6 * HORA),
        formasActivas: ['elijo_yo'],
      }),
    ).toMatchObject({
      modalidad: 'inmediata',
      formas: ['automatica', 'elijo_yo'],
      por_defecto: 'automatica',
      plazo_por_defecto_minutos: 30,
    });
    expect(
      formasParaPublicar({ ahora: AHORA, inicioVentana: en(HORA), formasActivas: ['elijo_yo'] }),
    ).toMatchObject({ formas: ['automatica'], plazo_por_defecto_minutos: null });
  });
});
