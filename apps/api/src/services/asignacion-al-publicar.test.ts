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

describe('resolverAsignacionAlPublicar con «Directa»', () => {
  const INVITADO = '0b5f4c1e-2a3d-4e6f-8a9b-1c2d3e4f5a6b';
  const directa = { ...base, formasActivas: ['elijo_yo', 'directa'] };
  const conocido = { conocido: true, disponible: true };
  const pedido = { forma: 'directa' as const, transportista_empresa_id: INVITADO };

  it('guarda al invitado, el plazo de la invitación y a qué forma pasa si no acepta', () => {
    expect(resolverAsignacionAlPublicar({ ...directa, pedido, invitado: conocido })).toEqual({
      ok: true,
      valores: {
        formaAsignacion: 'directa',
        plazoEleccionHasta: en(24 * HORA),
        invitadosMax: null,
        transportistaInvitadoEmpresaId: INVITADO,
        // Por defecto, la forma que corresponde al tipo de carga: programada → «Elijo yo».
        formaSiNoAcepta: 'elijo_yo',
      },
    });
  });

  it('una carga inmediata pasa por defecto a la automática', () => {
    const r = resolverAsignacionAlPublicar({
      ...directa,
      inicioVentana: en(10 * HORA),
      pedido,
      invitado: conocido,
    });
    expect(r).toMatchObject({
      ok: true,
      valores: { formaSiNoAcepta: 'automatica', plazoEleccionHasta: en(30 * MIN) },
    });
  });

  it('respeta la forma siguiente y el plazo que eligió el generador', () => {
    const r = resolverAsignacionAlPublicar({
      ...directa,
      pedido: { ...pedido, si_no_acepta: 'automatica', plazo_minutos: 120 },
      invitado: conocido,
    });
    expect(r).toMatchObject({
      ok: true,
      valores: { formaSiNoAcepta: 'automatica', plazoEleccionHasta: en(2 * HORA) },
    });
  });

  it('con «Elijo yo» apagada, la forma siguiente por defecto es la automática y pedirla se rechaza', () => {
    const soloDirecta = { ...base, formasActivas: ['directa'] };
    expect(
      resolverAsignacionAlPublicar({ ...soloDirecta, pedido, invitado: conocido }),
    ).toMatchObject({ ok: true, valores: { formaSiNoAcepta: 'automatica' } });
    expect(
      resolverAsignacionAlPublicar({
        ...soloDirecta,
        pedido: { ...pedido, si_no_acepta: 'elijo_yo' },
        invitado: conocido,
      }),
    ).toEqual({ ok: false, code: 'forma_siguiente_no_disponible' });
  });

  it('con el retiro a menos de 2 h 30 se puede invitar, y la forma siguiente es la automática', () => {
    const r = resolverAsignacionAlPublicar({
      ...directa,
      inicioVentana: en(2 * HORA),
      pedido,
      invitado: conocido,
    });
    expect(r).toMatchObject({
      ok: true,
      valores: { formaSiNoAcepta: 'automatica', plazoEleccionHasta: en(HORA) },
    });
  });

  it('se rechaza sin invitado, con uno que no es conocido y con uno que no está disponible', () => {
    expect(
      resolverAsignacionAlPublicar({
        ...directa,
        pedido: { forma: 'directa' },
        invitado: conocido,
      }),
    ).toEqual({ ok: false, code: 'falta_transportista_invitado' });
    expect(resolverAsignacionAlPublicar({ ...directa, pedido })).toEqual({
      ok: false,
      code: 'transportista_no_conocido',
    });
    expect(
      resolverAsignacionAlPublicar({
        ...directa,
        pedido,
        invitado: { conocido: false, disponible: true },
      }),
    ).toEqual({ ok: false, code: 'transportista_no_conocido' });
    expect(
      resolverAsignacionAlPublicar({
        ...directa,
        pedido,
        invitado: { conocido: true, disponible: false },
      }),
    ).toEqual({ ok: false, code: 'transportista_no_disponible' });
  });

  it('apagada se rechaza, aunque el invitado sea conocido', () => {
    expect(resolverAsignacionAlPublicar({ ...base, pedido, invitado: conocido })).toEqual({
      ok: false,
      code: 'forma_no_activa',
    });
  });
});

describe('formasParaPublicar con «Directa»', () => {
  it('encendida se ofrece siempre, también con el retiro a menos de 2 h 30', () => {
    const f = (horas: number) =>
      formasParaPublicar({
        ahora: AHORA,
        inicioVentana: en(horas * HORA),
        formasActivas: ['elijo_yo', 'directa'],
      });
    expect(f(72).formas).toEqual(['automatica', 'elijo_yo', 'directa']);
    expect(f(2).formas).toEqual(['automatica', 'directa']);
    // Lo que se propone marcado no cambia: «Directa» nunca es la sugerida.
    expect(f(72).por_defecto).toBe('elijo_yo');
    expect(f(72).si_no_acepta).toEqual({
      formas: ['automatica', 'elijo_yo'],
      por_defecto: 'elijo_yo',
    });
    expect(f(2).si_no_acepta).toEqual({ formas: ['automatica'], por_defecto: 'automatica' });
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
      si_no_acepta: { formas: ['automatica', 'elijo_yo'], por_defecto: 'elijo_yo' },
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

describe('resolverAsignacionAlPublicar con «Pido ofertas»', () => {
  const conPido = { ...base, formasActivas: ['pido_ofertas'], preciosNuevosActivos: true };

  it('guarda la forma, el plazo, los invitados y el precio máximo', () => {
    expect(
      resolverAsignacionAlPublicar({
        ...conPido,
        pedido: { forma: 'pido_ofertas', precio_maximo_clp: 100_000, invitados: 8 },
      }),
    ).toEqual({
      ok: true,
      valores: {
        formaAsignacion: 'pido_ofertas',
        plazoEleccionHasta: en(24 * HORA),
        invitadosMax: 8,
        precioMaximoClp: 100_000,
      },
    });
  });

  it('sin máximo, la carga queda sin tope', () => {
    expect(
      resolverAsignacionAlPublicar({ ...conPido, pedido: { forma: 'pido_ofertas' } }),
    ).toMatchObject({
      ok: true,
      valores: { formaAsignacion: 'pido_ofertas', precioMaximoClp: null },
    });
  });

  it('con los precios nuevos apagados se rechaza con un error propio, aunque la forma esté encendida', () => {
    expect(
      resolverAsignacionAlPublicar({
        ...conPido,
        preciosNuevosActivos: false,
        pedido: { forma: 'pido_ofertas' },
      }),
    ).toEqual({ ok: false, code: 'precios_nuevos_no_activos' });
    expect(
      resolverAsignacionAlPublicar({
        ...base,
        formasActivas: ['pido_ofertas'],
        pedido: { forma: 'pido_ofertas' },
      }),
    ).toEqual({ ok: false, code: 'precios_nuevos_no_activos' });
  });

  it('apagada se rechaza; y sin tiempo para elegir, también', () => {
    expect(
      resolverAsignacionAlPublicar({
        ...conPido,
        formasActivas: ['elijo_yo'],
        pedido: { forma: 'pido_ofertas' },
      }),
    ).toEqual({ ok: false, code: 'forma_no_activa' });
    expect(
      resolverAsignacionAlPublicar({
        ...conPido,
        inicioVentana: en(2 * HORA),
        pedido: { forma: 'pido_ofertas' },
      }),
    ).toEqual({ ok: false, code: 'sin_tiempo_para_elegir' });
  });
});

describe('formasParaPublicar con «Pido ofertas»', () => {
  const f = (preciosNuevosActivos: boolean) =>
    formasParaPublicar({
      ahora: AHORA,
      inicioVentana: en(72 * HORA),
      formasActivas: ['elijo_yo', 'pido_ofertas', 'directa'],
      preciosNuevosActivos,
    }).formas;

  it('se ofrece solo con los precios nuevos encendidos', () => {
    expect(f(true)).toEqual(['automatica', 'elijo_yo', 'pido_ofertas', 'directa']);
    expect(f(false)).toEqual(['automatica', 'elijo_yo', 'directa']);
  });
});
