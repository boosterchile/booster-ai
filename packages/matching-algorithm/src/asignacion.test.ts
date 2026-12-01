import { describe, expect, it } from 'vitest';
import {
  FORMAS_ASIGNACION,
  INVITADOS_POR_DEFECTO,
  clasificarDesistimiento,
  consecuenciaDesistimiento,
  formaPorDefecto,
  formasDisponibles,
  modalidadPorPlazo,
  plazoEleccion,
  plazoInvitacionDirecta,
  puntajeConDesistimientos,
  suspensionPorHistorial,
} from './asignacion.js';

/**
 * Reglas puras de ADR-095 y de las decisiones del PO en
 * `.specs/asignacion-el-generador-elige` §9. Matching: prueba primero.
 */
const MIN = 60_000;
const HORA = 60 * MIN;
const AHORA = new Date('2026-12-02T12:00:00.000Z');
const en = (ms: number) => new Date(AHORA.getTime() + ms);

describe('modalidad por plazo, forma por defecto y formas disponibles', () => {
  it('inmediata si el retiro empieza a menos de 24 horas de publicar; si no, programada', () => {
    expect(modalidadPorPlazo({ publicadaEn: AHORA, inicioVentana: en(24 * HORA - MIN) })).toBe(
      'inmediata',
    );
    expect(modalidadPorPlazo({ publicadaEn: AHORA, inicioVentana: en(24 * HORA) })).toBe(
      'programada',
    );
    expect(modalidadPorPlazo({ publicadaEn: AHORA, inicioVentana: en(3 * 24 * HORA) })).toBe(
      'programada',
    );
  });

  it('por defecto: automática la inmediata y «Elijo yo» la programada', () => {
    expect(formaPorDefecto('inmediata')).toBe('automatica');
    expect(formaPorDefecto('programada')).toBe('elijo_yo');
  });

  it('las cuatro formas con tiempo para elegir; con el retiro a menos de 2 h 30 solo automática y directa', () => {
    expect(FORMAS_ASIGNACION).toEqual(['automatica', 'elijo_yo', 'pido_ofertas', 'directa']);
    expect(formasDisponibles({ publicadaEn: AHORA, inicioVentana: en(2.5 * HORA) })).toEqual([
      ...FORMAS_ASIGNACION,
    ]);
    expect(formasDisponibles({ publicadaEn: AHORA, inicioVentana: en(2.5 * HORA - MIN) })).toEqual([
      'automatica',
      'directa',
    ]);
  });

  it('se invita a 5 por defecto', () => {
    expect(INVITADOS_POR_DEFECTO).toBe(5);
  });
});

describe('plazoEleccion', () => {
  it('inmediata: 30 minutos por defecto', () => {
    expect(plazoEleccion({ publicadaEn: AHORA, inicioVentana: en(10 * HORA) })).toEqual({
      ok: true,
      hasta: en(30 * MIN),
    });
  });

  it('programada: 24 horas por defecto', () => {
    expect(plazoEleccion({ publicadaEn: AHORA, inicioVentana: en(5 * 24 * HORA) })).toEqual({
      ok: true,
      hasta: en(24 * HORA),
    });
  });

  it('el plazo que pide el generador se respeta', () => {
    expect(
      plazoEleccion({ publicadaEn: AHORA, inicioVentana: en(10 * HORA), minutos: 90 }),
    ).toEqual({ ok: true, hasta: en(90 * MIN) });
  });

  it('nunca pasa de 2 horas antes del inicio de la ventana de retiro', () => {
    // Inmediata a 4 horas: pedir 3 horas se recorta a las 2 horas que quedan.
    expect(
      plazoEleccion({ publicadaEn: AHORA, inicioVentana: en(4 * HORA), minutos: 180 }),
    ).toEqual({ ok: true, hasta: en(2 * HORA) });
    // Programada a 25 horas: las 24 por defecto se recortan a 23.
    expect(plazoEleccion({ publicadaEn: AHORA, inicioVentana: en(25 * HORA) })).toEqual({
      ok: true,
      hasta: en(23 * HORA),
    });
  });

  it('sin tiempo para elegir no hay plazo', () => {
    expect(plazoEleccion({ publicadaEn: AHORA, inicioVentana: en(2 * HORA + 29 * MIN) })).toEqual({
      ok: false,
      motivo: 'sin_tiempo_para_elegir',
    });
  });

  it('un plazo pedido que no es un entero positivo de minutos se rechaza', () => {
    for (const minutos of [0, -5, 12.5, Number.NaN]) {
      expect(
        plazoEleccion({ publicadaEn: AHORA, inicioVentana: en(10 * HORA), minutos }),
        String(minutos),
      ).toEqual({ ok: false, motivo: 'plazo_invalido' });
    }
  });
});

describe('desistimiento del transportista (ADR-095 §4)', () => {
  it('a tiempo hasta 2 horas antes de la ventana y con el camión sin salir', () => {
    expect(
      clasificarDesistimiento({ ahora: AHORA, inicioVentana: en(2 * HORA), camionSalio: false }),
    ).toEqual({ tardio: false });
  });

  it('tardío a menos de 2 horas, o si el camión ya salió', () => {
    expect(
      clasificarDesistimiento({
        ahora: AHORA,
        inicioVentana: en(2 * HORA - MIN),
        camionSalio: false,
      }),
    ).toEqual({ tardio: true, motivo: 'menos_de_2_horas' });
    expect(
      clasificarDesistimiento({ ahora: AHORA, inicioVentana: en(10 * HORA), camionSalio: true }),
    ).toEqual({ tardio: true, motivo: 'camion_en_camino' });
  });

  const tardio = (diasAtras: number, extra: Record<string, unknown> = {}) => ({
    en: new Date(AHORA.getTime() - diasAtras * 24 * HORA),
    tardio: true,
    noPresentacion: false,
    causaAcreditada: false,
    ...extra,
  });

  it('el primer tardío en 90 días es un aviso; el segundo, 7 días; el tercero, 30 y revisión', () => {
    expect(consecuenciaDesistimiento([tardio(0)], AHORA)).toEqual({
      tipo: 'aviso',
      puntos: 1,
    });
    expect(consecuenciaDesistimiento([tardio(0), tardio(40)], AHORA)).toEqual({
      tipo: 'suspension',
      dias: 7,
      revision: false,
      puntos: 2,
    });
    expect(consecuenciaDesistimiento([tardio(0), tardio(40), tardio(80)], AHORA)).toEqual({
      tipo: 'suspension',
      dias: 30,
      revision: true,
      puntos: 3,
    });
  });

  it('no presentarse cuenta dos', () => {
    expect(consecuenciaDesistimiento([tardio(0, { noPresentacion: true })], AHORA)).toEqual({
      tipo: 'suspension',
      dias: 7,
      revision: false,
      puntos: 2,
    });
  });

  it('no cuentan los de hace más de 90 días, los hechos a tiempo ni los de causa acreditada', () => {
    expect(
      consecuenciaDesistimiento(
        [
          tardio(91),
          tardio(10, { tardio: false }),
          tardio(5, { causaAcreditada: true }),
          tardio(3, { noPresentacion: true, causaAcreditada: true }),
        ],
        AHORA,
      ),
    ).toEqual({ tipo: 'ninguna', puntos: 0 });
  });
});

describe('suspensión por historial de desistimientos (ADR-095 §4)', () => {
  const DIA = 24 * 3_600_000;
  const hace = (
    dias: number,
    extra: Partial<{ noPresentacion: boolean; causaAcreditada: boolean; tardio: boolean }> = {},
  ) => ({
    en: new Date(AHORA.getTime() - dias * DIA),
    tardio: true,
    noPresentacion: false,
    causaAcreditada: false,
    ...extra,
  });

  it('sin tardíos, o con uno solo, no hay suspensión', () => {
    expect(suspensionPorHistorial([], AHORA)).toEqual({ hasta: null, revision: false, puntos: 0 });
    expect(suspensionPorHistorial([hace(1)], AHORA)).toEqual({
      hasta: null,
      revision: false,
      puntos: 1,
    });
    expect(
      suspensionPorHistorial([hace(1, { tardio: false }), hace(2, { tardio: false })], AHORA).hasta,
    ).toBeNull();
  });

  it('el segundo tardío en 90 días suspende 7 días desde ese desistimiento', () => {
    const r = suspensionPorHistorial([hace(30), hace(2)], AHORA);
    expect(r).toEqual({ hasta: new Date(AHORA.getTime() + 5 * DIA), revision: false, puntos: 2 });
  });

  it('el tercero suspende 30 días y abre revisión', () => {
    const r = suspensionPorHistorial([hace(40), hace(20), hace(1)], AHORA);
    expect(r).toEqual({ hasta: new Date(AHORA.getTime() + 29 * DIA), revision: true, puntos: 3 });
  });

  it('una no presentación cuenta dos: suspende 7 días por sí sola', () => {
    const r = suspensionPorHistorial([hace(0, { noPresentacion: true })], AHORA);
    expect(r).toEqual({ hasta: new Date(AHORA.getTime() + 7 * DIA), revision: false, puntos: 2 });
  });

  it('una suspensión ya cumplida no sigue vigente', () => {
    expect(suspensionPorHistorial([hace(60), hace(50)], AHORA).hasta).toBeNull();
  });

  it('con la causa acreditada el desistimiento no cuenta y la suspensión se levanta', () => {
    const r = suspensionPorHistorial([hace(30), hace(2, { causaAcreditada: true })], AHORA);
    expect(r).toEqual({ hasta: null, revision: false, puntos: 1 });
  });

  it('dos tardíos separados por más de 90 días no suspenden', () => {
    expect(suspensionPorHistorial([hace(95), hace(1)], AHORA).hasta).toBeNull();
  });
});

describe('puntaje con desistimientos (ADR-095 §4: cada uno baja la posición)', () => {
  it('resta 100 por punto y no baja de cero', () => {
    expect(puntajeConDesistimientos(850, 0)).toBe(850);
    expect(puntajeConDesistimientos(850, 2)).toBe(650);
    expect(puntajeConDesistimientos(150, 3)).toBe(0);
  });
});

describe('plazo de la invitación directa (ADR-095 §1; decisión 6 de la spec)', () => {
  const MIN = 60_000;
  const en = (ms: number) => new Date(AHORA.getTime() + ms);
  const plazo = (retiroEnMin: number, minutos?: number) =>
    plazoInvitacionDirecta({
      publicadaEn: AHORA,
      inicioVentana: en(retiroEnMin * MIN),
      ...(minutos === undefined ? {} : { minutos }),
    });

  it('dura lo mismo que el plazo para elegir: 24 horas la programada y 30 minutos la inmediata', () => {
    expect(plazo(72 * 60)).toEqual({ ok: true, hasta: en(24 * 60 * MIN) });
    expect(plazo(10 * 60)).toEqual({ ok: true, hasta: en(30 * MIN) });
  });

  it('respeta lo pedido, sin pasar de 2 horas antes del retiro', () => {
    expect(plazo(72 * 60, 90)).toEqual({ ok: true, hasta: en(90 * MIN) });
    expect(plazo(5 * 60, 600)).toEqual({ ok: true, hasta: en(3 * 60 * MIN) });
  });

  it('con el retiro a menos de 2 h 30 la invitación igual existe: dura hasta la mitad del tiempo que queda', () => {
    // «Directa» se ofrece también ahí (decisión 3): queda la otra mitad para la forma siguiente.
    expect(plazo(120)).toEqual({ ok: true, hasta: en(60 * MIN) });
    expect(plazo(40, 600)).toEqual({ ok: true, hasta: en(20 * MIN) });
  });

  it('con el retiro ya empezado no hay invitación, y un plazo inválido se rechaza', () => {
    expect(plazo(0)).toEqual({ ok: false, motivo: 'sin_tiempo_para_elegir' });
    expect(plazo(-30)).toEqual({ ok: false, motivo: 'sin_tiempo_para_elegir' });
    expect(plazo(72 * 60, 0)).toEqual({ ok: false, motivo: 'plazo_invalido' });
  });
});
