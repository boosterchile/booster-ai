import { describe, expect, it } from 'vitest';
import {
  type BalanceMesEntrada,
  type ConsumoNivelEntrada,
  type DesviacionConfirmadaEntrada,
  type EntradaPanelBoosterFleet,
  type MantencionEntrada,
  type NivelSinCalibrarEntrada,
  type TrayectoBoosterFleet,
  type VehiculoBoosterFleet,
  calcularDocumental,
  clasificarMantencion,
  componerPanelBoosterFleet,
  fechaEnZona,
  panelBoosterFleetSchema,
  programarMantencionSchema,
  resumirDocumental,
} from './booster-fleet.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const D = '44444444-4444-4444-8444-444444444444';
const CONDUCTOR = '55555555-5555-4555-8555-555555555555';
const M1 = '66666666-6666-4666-8666-666666666666';
const M2 = '77777777-7777-4777-8777-777777777777';
const HOY = '2026-11-17';

function vehiculo(
  id: string,
  patente: string,
  extra: Partial<VehiculoBoosterFleet> = {},
): VehiculoBoosterFleet {
  return {
    id,
    patente,
    estado: 'activo',
    tieneTeltonika: true,
    ...extra,
  };
}

function trayecto(
  vehiculoId: string,
  extra: Partial<TrayectoBoosterFleet> = {},
): TrayectoBoosterFleet {
  return {
    id: `${vehiculoId}:2026-11-12T10:00:00.000Z`,
    inicio: '2026-11-12T10:00:00.000Z',
    fin: '2026-11-12T14:00:00.000Z',
    eventoDesde: null,
    eventoHasta: null,
    eventoLitros: null,
    eventLat: null,
    eventLon: null,
    vehiculoId,
    litrosConsumidos: 30,
    kmCubiertos: 100,
    kmPorLitro: 100 / 30,
    notaCombustible: null,
    posibleRoboCombustible: false,
    posibleRoboHormiga: false,
    fuenteCombustible: 'consumo_can',
    ...extra,
  };
}

function confirmada(
  vehiculoId: string,
  extra: Partial<DesviacionConfirmadaEntrada>,
): DesviacionConfirmadaEntrada {
  return {
    vehiculoId,
    tipo: 'golpe',
    desde: '2026-11-13T06:00:00.000Z',
    hasta: '2026-11-13T06:40:00.000Z',
    litros: 50,
    toleranciaL: 10,
    lat: -33.45,
    lon: -70.6,
    ...extra,
  };
}

function entrada(parcial: Partial<EntradaPanelBoosterFleet> = {}): EntradaPanelBoosterFleet {
  return {
    hoy: HOY,
    desde: '2026-11-10T12:00:00.000Z',
    hasta: '2026-11-17T12:00:00.000Z',
    truncado: false,
    mantencionesTruncadas: false,
    vehiculos: [],
    trayectos: [],
    documentosVehiculo: [],
    conductores: [],
    documentosConductor: [],
    mantenciones: [],
    ...parcial,
  };
}

function mantencion(parcial: Partial<MantencionEntrada> = {}): MantencionEntrada {
  return {
    id: M1,
    vehiculoId: A,
    patente: 'AAAA11',
    tipo: 'preventiva',
    titulo: 'Cambio de aceite',
    programadaPara: '2026-12-20',
    kilometrajeObjetivo: 120_000,
    realizadaEn: null,
    canceladaEn: null,
    notas: null,
    ...parcial,
  };
}

describe('fechaEnZona', () => {
  it('usa el día de America/Santiago, no el UTC', () => {
    expect(fechaEnZona(new Date('2026-11-17T02:00:00.000Z'), 'America/Santiago')).toBe(
      '2026-11-16',
    );
    expect(fechaEnZona(new Date('2026-11-17T15:00:00.000Z'), 'America/Santiago')).toBe(
      '2026-11-17',
    );
  });

  it('una zona inválida cae a America/Santiago', () => {
    expect(fechaEnZona(new Date('2026-11-17T02:00:00.000Z'), 'No/Existe')).toBe('2026-11-16');
  });
});

describe('combustible', () => {
  it('la desviación confirmada gana aunque el camión no tenga Teltonika', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'ROBO11', { tieneTeltonika: false })],
        desviacionesConfirmadas: [
          confirmada(A, { tipo: 'golpe' }),
          confirmada(A, { tipo: 'hormiga', hasta: '2026-11-15T10:00:00.000Z' }),
        ],
      }),
    );
    expect(panel.configuracion.nombre).toBe('Booster Fleet');
    expect(panel.configuracion.servicio).toBe('gestion_de_flota');
    expect(panel.combustible.vehiculos[0]).toMatchObject({
      senal: 'posible_robo',
      alertas: ['golpe', 'hormiga'],
    });
    expect(panel.combustible.con_alerta).toBe(1);
  });

  it('sin equipo, sin movimiento y sin sensor quedan en ese orden', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [
          vehiculo(A, 'SIN001', { tieneTeltonika: false }),
          vehiculo(B, 'QUI002'),
          vehiculo(C, 'SEN003'),
        ],
        trayectos: [
          trayecto(C, {
            fuenteCombustible: null,
            litrosConsumidos: null,
            kmCubiertos: null,
            kmPorLitro: null,
          }),
        ],
      }),
    );
    expect(panel.combustible.vehiculos.map((v) => v.senal)).toEqual([
      'sin_telemetria',
      'sin_sensor',
      'sin_movimiento',
    ]);
  });

  it('solo nivel en % y dato no confiable no inventan L/100 km', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'CAP001'), vehiculo(B, 'DAT002')],
        trayectos: [
          trayecto(A, {
            fuenteCombustible: 'nivel_porcentaje',
            litrosConsumidos: null,
            kmCubiertos: null,
            kmPorLitro: null,
          }),
          trayecto(B, {
            litrosConsumidos: 12,
            kmCubiertos: null,
            kmPorLitro: null,
            notaCombustible: 'dato no confiable · cobertura baja',
          }),
        ],
      }),
    );
    const porPatente = new Map(panel.combustible.vehiculos.map((v) => [v.patente, v]));
    // Sin litros, un camión que solo trae el nivel en % pide cargas, no la capacidad.
    expect(porPatente.get('CAP001')).toMatchObject({
      senal: 'sin_calibrar',
      litros_por_100_km: null,
      alertas: [],
    });
    expect(porPatente.get('DAT002')).toMatchObject({
      senal: 'dato_no_confiable',
      litros: 12,
      litros_por_100_km: null,
    });
  });

  it('el consumo alto exige dos pares y superar el 25 %, no igualarlo', () => {
    const justo = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'AAA001'), vehiculo(B, 'BBB002'), vehiculo(C, 'CCC003')],
        trayectos: [
          trayecto(A, { litrosConsumidos: 40, kmPorLitro: 2.5 }),
          trayecto(B, { litrosConsumidos: 40, kmPorLitro: 2.5 }),
          trayecto(C, { litrosConsumidos: 50, kmPorLitro: 2 }),
        ],
      }),
    );
    expect(justo.combustible.vehiculos.find((v) => v.vehiculo_id === C)?.senal).toBe('en_orden');

    const sobre = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'AAA001'), vehiculo(B, 'BBB002'), vehiculo(C, 'CCC003')],
        trayectos: [
          trayecto(A, { litrosConsumidos: 40, kmPorLitro: 2.5 }),
          trayecto(B, { litrosConsumidos: 40, kmPorLitro: 2.5 }),
          trayecto(C, { litrosConsumidos: 51, kmPorLitro: 100 / 51 }),
        ],
      }),
    );
    expect(sobre.combustible.vehiculos.find((v) => v.vehiculo_id === C)?.senal).toBe(
      'consumo_alto',
    );
    expect(sobre.combustible.litros_por_100_km).toBe(43.7);

    const unPar = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'AAA001'), vehiculo(C, 'CCC003')],
        trayectos: [
          trayecto(A, { litrosConsumidos: 20, kmPorLitro: 5 }),
          trayecto(C, { litrosConsumidos: 80, kmPorLitro: 1.25 }),
        ],
      }),
    );
    expect(unPar.combustible.vehiculos.every((v) => v.senal === 'en_orden')).toBe(true);
  });

  it('bajo 50 km confiables no se compara, y un tramo corto queda en orden', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [
          vehiculo(A, 'COR001'),
          vehiculo(B, 'BAS002'),
          vehiculo(C, 'BAS003'),
          vehiculo(M1, 'SHO004'),
        ],
        trayectos: [
          trayecto(A, { kmCubiertos: 40, litrosConsumidos: 20, kmPorLitro: 2 }),
          trayecto(B),
          trayecto(C),
          trayecto(M1, {
            litrosConsumidos: 4,
            kmCubiertos: null,
            kmPorLitro: null,
            notaCombustible: 'El nivel no bajó',
          }),
        ],
        truncado: true,
      }),
    );
    expect(panel.combustible.vehiculos.find((v) => v.vehiculo_id === A)?.senal).toBe('en_orden');
    expect(panel.combustible.truncado).toBe(true);
    expect(panel.combustible.litros).toBe(84);
  });

  it('ignora el trayecto de un vehículo que no está en la flota y al retirado', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'ACT001'), vehiculo(B, 'RET002', { estado: 'retirado' })],
        trayectos: [trayecto(B, { litrosConsumidos: 80 }), trayecto(D, { litrosConsumidos: 80 })],
      }),
    );
    expect(panel.combustible.vehiculos.map((v) => v.patente)).toEqual(['ACT001']);
    expect(panel.combustible.litros).toBeNull();
  });
});

describe('documental', () => {
  it('cada vehículo lista los obligatorios que faltan', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'DOC001')],
        documentosVehiculo: [
          { duenoId: A, tipo: 'soap', fechaVencimiento: '2026-12-01' },
          { duenoId: A, tipo: 'permiso_circulacion', fechaVencimiento: '2027-03-01' },
          { duenoId: A, tipo: 'revision_tecnica', fechaVencimiento: null },
          { duenoId: A, tipo: 'seguro_carga', fechaVencimiento: '2026-11-20' },
          { duenoId: A, tipo: 'padron', fechaVencimiento: null },
          { duenoId: A, tipo: 'poliza_responsabilidad', fechaVencimiento: '2027-01-01' },
        ],
      }),
    );
    const vehiculoDoc = panel.documental.vehiculos[0];
    expect(vehiculoDoc?.al_dia).toBe(false);
    expect(vehiculoDoc?.estado).toBe('sin_fecha');
    expect(vehiculoDoc?.documentos.map((d) => d.tipo)).toEqual([
      'padron',
      'revision_tecnica',
      'seguro_carga',
      'soap',
      'permiso_circulacion',
    ]);
    expect(panel.documental.vehiculos_con_hallazgo).toBe(1);
    expect(panelBoosterFleetSchema.parse(panel).configuracion.slug).toBe('booster-fleet');
  });

  it('vence hoy está por vencer; a 31 días está vigente; ayer está vencido', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'HOY001'), vehiculo(B, 'LEJ002'), vehiculo(C, 'VEN003')],
        documentosVehiculo: [
          ...['revision_tecnica', 'permiso_circulacion', 'soap'].flatMap((tipo) => [
            { duenoId: A, tipo, fechaVencimiento: HOY },
            { duenoId: B, tipo, fechaVencimiento: '2026-12-18' },
            { duenoId: C, tipo, fechaVencimiento: '2026-11-16' },
          ]),
        ],
      }),
    );
    const porId = new Map(panel.documental.vehiculos.map((v) => [v.vehiculo_id, v]));
    expect(porId.get(A)?.al_dia).toBe(false);
    expect(porId.get(A)?.documentos[0]?.estado).toBe('por_vencer');
    expect(porId.get(B)?.al_dia).toBe(true);
    expect(porId.get(C)?.estado).toBe('vencido');
    expect(panel.documental.vehiculos.map((v) => v.vehiculo_id)).toEqual([C, A, B]);
  });

  it('si hay una fila vigente y otra vencida del mismo tipo, manda la vigente', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'REN001')],
        documentosVehiculo: ['revision_tecnica', 'permiso_circulacion', 'soap'].flatMap((tipo) => [
          { duenoId: A, tipo, fechaVencimiento: '2027-02-01' },
          { duenoId: A, tipo, fechaVencimiento: '2027-06-01' },
        ]),
      }),
    );
    expect(panel.documental.vehiculos[0]?.al_dia).toBe(true);
    expect(panel.documental.vehiculos[0]?.documentos[0]?.fecha_vencimiento).toBe('2027-06-01');
  });

  it('la licencia sin archivo y el psicotécnico faltante no dejan al conductor al día', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        conductores: [
          {
            id: CONDUCTOR,
            nombre: 'Ana Soto',
            rut: '12.345.678-5',
            licenciaVencimiento: '2027-01-01',
          },
          {
            id: D,
            nombre: 'Benito Díaz',
            rut: '9.876.543-2',
            licenciaVencimiento: '2026-01-01',
          },
        ],
        documentosConductor: [
          { duenoId: D, tipo: 'licencia_conducir', fechaVencimiento: '2027-08-01' },
          { duenoId: D, tipo: 'examen_psicotecnico', fechaVencimiento: '2027-08-01' },
          { duenoId: CONDUCTOR, tipo: 'curso_b6', fechaVencimiento: '2026-11-20' },
        ],
      }),
    );
    const ana = panel.documental.conductores.find((c) => c.conductor_id === CONDUCTOR);
    const benito = panel.documental.conductores.find((c) => c.conductor_id === D);
    expect(ana?.documentos.find((d) => d.tipo === 'licencia_conducir')).toMatchObject({
      estado: 'sin_archivo',
      archivo: false,
    });
    expect(ana?.documentos.find((d) => d.tipo === 'examen_psicotecnico')?.estado).toBe('faltante');
    expect(ana?.documentos.some((d) => d.tipo === 'curso_b6')).toBe(true);
    expect(ana?.al_dia).toBe(false);
    expect(benito?.al_dia).toBe(false);
    expect(benito?.documentos.find((d) => d.tipo === 'licencia_conducir')?.estado).toBe('vencido');
    expect(panel.documental.conductores_al_dia).toBe(0);
    expect(panel.documental.conductores.map((c) => c.nombre)[0]).toBe('Benito Díaz');
  });

  it('una fecha ilegible queda sin fecha', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'MAL001')],
        documentosVehiculo: [
          { duenoId: A, tipo: 'revision_tecnica', fechaVencimiento: 'ayer' },
          { duenoId: A, tipo: 'permiso_circulacion', fechaVencimiento: '2027-01-01' },
          { duenoId: A, tipo: 'soap', fechaVencimiento: '2027-01-01' },
        ],
      }),
    );
    expect(panel.documental.vehiculos[0]?.documentos[0]).toMatchObject({
      tipo: 'revision_tecnica',
      estado: 'sin_fecha',
    });
  });
});

describe('mantenciones', () => {
  it('clasifica vencida, próxima, programada y realizada; omite la cancelada', () => {
    const ayer = clasificarMantencion(mantencion({ programadaPara: '2026-11-16' }), HOY);
    const hoy = clasificarMantencion(mantencion({ programadaPara: HOY }), HOY);
    const en15 = clasificarMantencion(mantencion({ programadaPara: '2026-12-02' }), HOY);
    const lejos = clasificarMantencion(mantencion({ programadaPara: '2026-12-03' }), HOY);
    const hecha = clasificarMantencion(
      mantencion({ programadaPara: '2026-11-01', realizadaEn: '2026-11-10T15:00:00.000Z' }),
      HOY,
    );
    const cancelada = clasificarMantencion(
      mantencion({ canceladaEn: '2026-11-10T15:00:00.000Z' }),
      HOY,
    );
    const rota = clasificarMantencion(mantencion({ programadaPara: 'no-fecha' }), HOY);
    expect(ayer?.estado).toBe('vencida');
    expect(hoy?.estado).toBe('proxima');
    expect(en15?.estado).toBe('proxima');
    expect(lejos?.estado).toBe('programada');
    expect(hecha?.estado).toBe('realizada');
    expect(cancelada).toBeNull();
    expect(rota?.estado).toBe('vencida');
  });

  it('lee un panel del api anterior, que no manda horas ni lo que falta', () => {
    const panel = componerPanelBoosterFleet(entrada({ mantenciones: [mantencion()] }));
    const viejo = JSON.parse(JSON.stringify(panel));
    for (const item of viejo.mantenciones.items) {
      item.horas_motor_objetivo = undefined;
      item.faltan_km = undefined;
      item.faltan_horas_motor = undefined;
    }
    expect(panelBoosterFleetSchema.parse(viejo).mantenciones.items[0]).toMatchObject({
      horas_motor_objetivo: null,
      faltan_km: null,
      faltan_horas_motor: null,
    });
  });

  const LEJOS = '2027-06-01';
  it.each([
    // [caso, objetivo km, odómetro, objetivo h, horas, estado, faltan km, faltan h]
    ['faltan 1.001 km', 100_000, 98_999, null, null, 'programada', 1001, null],
    ['faltan 1.000 km', 100_000, 99_000, null, null, 'proxima', 1000, null],
    ['falta 1 km', 100_000, 99_999, null, null, 'proxima', 1, null],
    ['llegó al kilometraje', 100_000, 100_000, null, null, 'vencida', 0, null],
    ['se pasó', 100_000, 100_300, null, null, 'vencida', -300, null],
    ['sin lectura de kilómetros', 100_000, null, null, null, 'programada', null, null],
    ['faltan 50,1 h', null, null, 250, 199.9, 'programada', null, 50.1],
    ['faltan 50 h', null, null, 250, 200, 'proxima', null, 50],
    ['llegó a las horas', null, null, 250, 250, 'vencida', null, 0],
    ['sin lectura de horas', null, null, 250, null, 'programada', null, null],
    ['manda lo primero: km', 100_000, 100_000, 250, 10, 'vencida', 0, 240],
    ['manda lo primero: horas', 100_000, 50_000, 250, 210, 'proxima', 50_000, 40],
    ['odómetro sin objetivo', null, 98_000, null, 12, 'programada', null, null],
  ] as const)('%s', (_caso, kmObjetivo, odometroKm, hObjetivo, horasMotor, estado, km, h) => {
    const m = clasificarMantencion(
      mantencion({
        programadaPara: LEJOS,
        kilometrajeObjetivo: kmObjetivo,
        odometroKm,
        horasMotorObjetivo: hObjetivo,
        horasMotor,
      }),
      HOY,
    );
    expect(m).toMatchObject({ estado, faltan_km: km, faltan_horas_motor: h });
  });

  it('la fecha vencida manda aunque falten kilómetros; realizada no cuenta lo que falta', () => {
    const base = { kilometrajeObjetivo: 100_000, odometroKm: 10_000 };
    expect(
      clasificarMantencion(mantencion({ ...base, programadaPara: '2026-11-16' }), HOY)?.estado,
    ).toBe('vencida');
    expect(
      clasificarMantencion(
        mantencion({ ...base, odometroKm: 200_000, realizadaEn: '2026-11-10T15:00:00.000Z' }),
        HOY,
      ),
    ).toMatchObject({ estado: 'realizada', faltan_km: null });
  });

  it('ordena el panel y marca el camión que está en taller', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'TAL001', { estado: 'mantenimiento' }), vehiculo(B, 'RUT002')],
        mantenciones: [
          mantencion({ id: M2, programadaPara: '2026-12-20', titulo: 'Lejana' }),
          mantencion({ programadaPara: '2026-11-01', titulo: 'Atrasada' }),
          mantencion({
            id: D,
            vehiculoId: B,
            patente: 'RUT002',
            programadaPara: '2026-11-01',
            realizadaEn: '2026-11-02T12:00:00.000Z',
            titulo: 'Hecha',
          }),
          mantencion({
            id: C,
            canceladaEn: '2026-11-02T12:00:00.000Z',
            titulo: 'No va',
          }),
        ],
        mantencionesTruncadas: true,
      }),
    );
    expect(panel.mantenciones.items.map((item) => item.titulo)).toEqual([
      'Atrasada',
      'Lejana',
      'Hecha',
    ]);
    expect(panel.mantenciones).toMatchObject({
      vencidas: 1,
      proximas: 0,
      programadas: 1,
      truncadas: true,
      en_taller: [{ vehiculo_id: A, patente: 'TAL001' }],
    });
  });
});

describe('programarMantencionSchema', () => {
  it('recorta el título y descarta notas vacías', () => {
    const parsed = programarMantencionSchema.parse({
      vehiculo_id: A,
      tipo: 'correctiva',
      titulo: '  Freno  ',
      programada_para: '2026-11-20',
      notas: '   ',
    });
    expect(parsed.titulo).toBe('Freno');
    expect(parsed.notas).toBeUndefined();
  });

  it('rechaza un día imposible y un título corto', () => {
    expect(
      programarMantencionSchema.safeParse({
        vehiculo_id: A,
        tipo: 'preventiva',
        titulo: 'ok',
        programada_para: '2026-02-31',
      }).success,
    ).toBe(false);
  });
});

describe('desviación en el panel: solo la confirmada por balance (D1)', () => {
  const golpe = confirmada(A, {
    tipo: 'golpe',
    desde: '2026-11-13T06:12:00.000Z',
    hasta: '2026-11-13T06:52:00.000Z',
    litros: 62,
    toleranciaL: 11.2,
    lat: -34.98,
    lon: -71.23,
  });

  it('trae la ventana, los litros con su tolerancia y el lugar', () => {
    const panel = componerPanelBoosterFleet(
      entrada({ vehiculos: [vehiculo(A, 'DESV11')], desviacionesConfirmadas: [golpe] }),
    );
    expect(panel.combustible.vehiculos[0]?.senal).toBe('posible_robo');
    expect(panel.combustible.vehiculos[0]?.desviacion).toEqual({
      trayecto_id: null,
      inicio: '2026-11-13T06:12:00.000Z',
      fin: '2026-11-13T06:52:00.000Z',
      tipo: 'golpe',
      desde: '2026-11-13T06:12:00.000Z',
      hasta: '2026-11-13T06:52:00.000Z',
      litros: 62,
      litros_tolerancia: 11.2,
      lat: -34.98,
      lon: -71.23,
      total: 1,
    });
    expect(panelBoosterFleetSchema.safeParse(panel).success).toBe(true);
  });

  it('un trayecto marcado por la regla vieja ya no levanta desviación', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'BIEN11')],
        trayectos: [trayecto(A, { posibleRoboCombustible: true, posibleRoboHormiga: true })],
      }),
    );
    const fila = panel.combustible.vehiculos[0];
    expect(fila?.senal).not.toBe('posible_robo');
    expect(fila?.alertas).toEqual([]);
    expect(fila && 'desviacion' in fila).toBe(false);
  });

  it('con dos confirmadas entrega la más reciente y cuenta dos', () => {
    const anterior = confirmada(A, {
      tipo: 'hormiga',
      desde: '2026-11-01T03:00:00.000Z',
      hasta: '2026-11-11T05:00:00.000Z',
      litros: 140,
    });
    const panel = componerPanelBoosterFleet(
      entrada({ vehiculos: [vehiculo(A, 'DESV11')], desviacionesConfirmadas: [anterior, golpe] }),
    );
    expect(panel.combustible.vehiculos[0]?.desviacion).toMatchObject({ tipo: 'golpe', total: 2 });
    expect(panel.combustible.vehiculos[0]?.alertas).toEqual(['golpe', 'hormiga']);
  });

  it('la baja con lugar manda sobre la pérdida acumulada, aunque esta termine después', () => {
    const acumulada = confirmada(A, {
      tipo: 'hormiga',
      desde: '2026-11-01T03:00:00.000Z',
      hasta: '2026-11-17T12:00:00.000Z',
      litros: 140,
      lat: null,
      lon: null,
    });
    const panel = componerPanelBoosterFleet(
      entrada({ vehiculos: [vehiculo(A, 'DESV11')], desviacionesConfirmadas: [acumulada, golpe] }),
    );
    expect(panel.combustible.vehiculos[0]?.desviacion).toMatchObject({
      tipo: 'golpe',
      litros: 62,
      total: 2,
    });
  });

  it('la pérdida acumulada se informa como gradual y sin lugar', () => {
    const acumulada = confirmada(A, {
      tipo: 'hormiga',
      desde: '2026-11-01T03:00:00.000Z',
      hasta: '2026-11-17T12:00:00.000Z',
      litros: 180,
      toleranciaL: 70,
      lat: null,
      lon: null,
    });
    const panel = componerPanelBoosterFleet(
      entrada({ vehiculos: [vehiculo(A, 'DESV11')], desviacionesConfirmadas: [acumulada] }),
    );
    expect(panel.combustible.vehiculos[0]?.desviacion).toMatchObject({
      tipo: 'hormiga',
      litros: 180,
      litros_tolerancia: 70,
      lat: null,
      lon: null,
    });
  });

  it('una confirmada de un camión retirado o ajeno no aparece', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'BIEN11')],
        desviacionesConfirmadas: [confirmada('otro-vehiculo', {})],
      }),
    );
    expect(panel.combustible.vehiculos[0]?.senal).not.toBe('posible_robo');
  });
});

describe('balance del mes en el panel', () => {
  const balance: BalanceMesEntrada = {
    vehiculoId: A,
    desde: '2026-11-01T03:00:00.000Z',
    hasta: '2026-11-17T12:00:00.000Z',
    cargadoL: 1200,
    motorL: 1010,
    cambioEstanqueL: 20,
    faltanteL: 170,
    toleranciaL: 52.7,
    supera: true,
  };

  it('el camión con cargas registradas trae su balance del mes', () => {
    const panel = componerPanelBoosterFleet(
      entrada({ vehiculos: [vehiculo(A, 'AAAA11')], balancesMes: [balance] }),
    );
    expect(panel.combustible.vehiculos[0]?.balance_mes).toEqual({
      desde: '2026-11-01T03:00:00.000Z',
      hasta: '2026-11-17T12:00:00.000Z',
      cargado_l: 1200,
      motor_l: 1010,
      cambio_estanque_l: 20,
      faltante_l: 170,
      tolerancia_l: 52.7,
      supera: true,
    });
    expect(panel.combustible.vehiculos[0]?.registrar_cargas).toBeUndefined();
    expect(panelBoosterFleetSchema.safeParse(panel).success).toBe(true);
  });

  it('el camión que puede cuadrar y no tiene cargas del mes pide registrarlas', () => {
    const panel = componerPanelBoosterFleet(
      entrada({ vehiculos: [vehiculo(A, 'AAAA11')], vehiculosSinCargasMes: [A] }),
    );
    const fila = panel.combustible.vehiculos[0];
    expect(fila?.registrar_cargas).toBe(true);
    expect(fila && 'balance_mes' in fila).toBe(false);
    expect(panelBoosterFleetSchema.safeParse(panel).success).toBe(true);
  });

  it('sin análisis no trae ninguno de los dos campos', () => {
    const panel = componerPanelBoosterFleet(entrada({ vehiculos: [vehiculo(A, 'AAAA11')] }));
    const fila = panel.combustible.vehiculos[0];
    expect(fila && 'balance_mes' in fila).toBe(false);
    expect(fila && 'registrar_cargas' in fila).toBe(false);
  });
});

describe('consumo por nivel en el panel (plan 3c)', () => {
  const B = '22222222-2222-4222-8222-222222222222';
  const porNivel: ConsumoNivelEntrada = {
    vehiculoId: A,
    km: 3000,
    litros: 1290,
    litrosPor100Km: 43,
  };

  it('el camión con sensor de nivel muestra el consumo del análisis, no la suma de trayectos', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'NIVE11'), vehiculo(B, 'CONT22')],
        // Los trayectos del camión con nivel no traen litros (plan 3c).
        trayectos: [
          trayecto(A, { litrosConsumidos: null, kmCubiertos: null, kmPorLitro: null }),
          trayecto(B),
        ],
        consumosNivel: [porNivel],
      }),
    );
    const nivel = panel.combustible.vehiculos.find((v) => v.vehiculo_id === A);
    expect(nivel).toMatchObject({
      litros: null,
      km: null,
      litros_por_100_km: 43,
      consumo_nivel: { km: 3000, litros: 1290, litros_por_100_km: 43, dias: 30 },
    });
    expect(nivel?.senal).toBe('en_orden');
    // Los totales de la flota (7 días) son solo de los camiones con contador.
    expect(panel.combustible.litros).toBe(30);
    expect(panel.combustible.km).toBe(100);
    expect(panelBoosterFleetSchema.safeParse(panel).success).toBe(true);
  });

  it('el consumo por nivel entra a la comparación contra la mediana de la flota', () => {
    const C = '33333333-3333-4333-8333-333333333333';
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'NIVE11'), vehiculo(B, 'CONT22'), vehiculo(C, 'CONT33')],
        trayectos: [
          trayecto(A, { litrosConsumidos: null, kmCubiertos: null, kmPorLitro: null }),
          trayecto(B),
          trayecto(C),
        ],
        consumosNivel: [{ ...porNivel, litrosPor100Km: 60, litros: 1800 }],
      }),
    );
    // B y C: 30 L/100 km. El de nivel, 60: sobre 1,25 × la mediana.
    expect(panel.combustible.vehiculos.find((v) => v.vehiculo_id === A)?.senal).toBe(
      'consumo_alto',
    );
  });

  it('con sensor de nivel y todavía sin análisis no inventa consumo', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'NIVE11')],
        trayectos: [trayecto(A, { litrosConsumidos: null, kmCubiertos: null, kmPorLitro: null })],
      }),
    );
    const fila = panel.combustible.vehiculos[0];
    expect(fila).toMatchObject({ litros: null, km: null, litros_por_100_km: null });
    expect(fila && 'consumo_nivel' in fila).toBe(false);
  });
});

describe('camión solo con nivel y sin calibrar (D1, fuente-combustible-por-datos)', () => {
  const sinCalibrar: NivelSinCalibrarEntrada = {
    vehiculoId: A,
    nivelPct: 62,
    leidoEn: '2026-11-17T11:40:00.000Z',
    cargasRegistradas: 1,
  };

  it('muestra el nivel en % y pide cargas, sin litros ni L/100 km', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'JLKT54')],
        trayectos: [
          trayecto(A, {
            litrosConsumidos: null,
            kmCubiertos: null,
            kmPorLitro: null,
            fuenteCombustible: 'nivel_litros',
          }),
        ],
        nivelesSinCalibrar: [sinCalibrar],
      }),
    );
    const fila = panel.combustible.vehiculos[0];
    expect(fila).toMatchObject({
      senal: 'sin_calibrar',
      litros: null,
      km: null,
      litros_por_100_km: null,
      nivel_sin_calibrar: {
        nivel_pct: 62,
        leido_en: '2026-11-17T11:40:00.000Z',
        cargas_registradas: 1,
        cargas_necesarias: 3,
      },
    });
    expect(fila && 'consumo_nivel' in fila).toBe(false);
    expect(panelBoosterFleetSchema.safeParse(panel).success).toBe(true);
  });

  it('pide cargas aunque falte la capacidad del estanque: con D1 la capacidad no da litros', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'JWTH77')],
        trayectos: [
          trayecto(A, {
            litrosConsumidos: null,
            kmCubiertos: null,
            kmPorLitro: null,
            fuenteCombustible: 'nivel_porcentaje',
          }),
        ],
        nivelesSinCalibrar: [
          { ...sinCalibrar, nivelPct: null, leidoEn: null, cargasRegistradas: 0 },
        ],
      }),
    );
    const fila = panel.combustible.vehiculos[0];
    expect(fila?.senal).toBe('sin_calibrar');
    expect(fila?.alertas).toEqual([]);
    expect(fila?.nivel_sin_calibrar).toEqual({
      nivel_pct: null,
      leido_en: null,
      cargas_registradas: 0,
      cargas_necesarias: 3,
    });
  });

  it('sin movimiento en 7 días gana a la falta de cargas', () => {
    const panel = componerPanelBoosterFleet(
      entrada({ vehiculos: [vehiculo(A, 'JLKT54')], nivelesSinCalibrar: [sinCalibrar] }),
    );
    expect(panel.combustible.vehiculos[0]?.senal).toBe('sin_movimiento');
    expect(panel.combustible.vehiculos[0]?.nivel_sin_calibrar?.nivel_pct).toBe(62);
  });
});

describe('cobertura de la lectura', () => {
  it('con recorte, el panel dice desde cuándo son las cifras', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'AAAA11')],
        trayectos: [trayecto(A)],
        truncado: true,
        coberturaDesde: '2026-11-14T10:00:00.000Z',
      }),
    );
    expect(panel.combustible.truncado).toBe(true);
    expect(panel.combustible.cobertura_desde).toBe('2026-11-14T10:00:00.000Z');
    expect(panelBoosterFleetSchema.safeParse(panel).success).toBe(true);
  });

  it('con la ventana completa el campo no viene', () => {
    const panel = componerPanelBoosterFleet(
      entrada({ vehiculos: [vehiculo(A, 'AAAA11')], trayectos: [trayecto(A)] }),
    );
    expect('cobertura_desde' in panel.combustible).toBe(false);
  });
});

describe('vigencia de la lectura de combustible', () => {
  it('el panel dice cuándo se leyó el combustible y si está al día', () => {
    const panel = componerPanelBoosterFleet(
      entrada({
        vehiculos: [vehiculo(A, 'AAAA11')],
        trayectos: [trayecto(A)],
        leidoEn: '2026-11-18T12:00:00.000Z',
        alDia: false,
      }),
    );
    expect(panel.combustible.leido_en).toBe('2026-11-18T12:00:00.000Z');
    expect(panel.combustible.al_dia).toBe(false);
    expect(panelBoosterFleetSchema.safeParse(panel).success).toBe(true);
  });

  it('sin ese dato los campos no vienen y el panel sigue siendo válido', () => {
    const panel = componerPanelBoosterFleet(
      entrada({ vehiculos: [vehiculo(A, 'AAAA11')], trayectos: [trayecto(A)] }),
    );
    expect('leido_en' in panel.combustible).toBe(false);
    expect('al_dia' in panel.combustible).toBe(false);
    expect(panelBoosterFleetSchema.safeParse(panel).success).toBe(true);
  });
});

describe('un solo cálculo de documentos pendientes (una-sola-verdad-por-dato)', () => {
  const flota = {
    hoy: HOY,
    vehiculos: [vehiculo(A, 'DOC001'), vehiculo(B, 'RET002', { estado: 'retirado' as const })],
    documentosVehiculo: [
      // Vencido ayer.
      { duenoId: A, tipo: 'soap', fechaVencimiento: '2026-11-16' },
      // Por vencer dentro de 30 días.
      { duenoId: A, tipo: 'permiso_circulacion', fechaVencimiento: '2026-12-01' },
      // La revisión técnica falta.
      // Un documento de un camión retirado no cuenta.
      { duenoId: B, tipo: 'soap', fechaVencimiento: '2020-01-01' },
    ],
    conductores: [
      { id: CONDUCTOR, nombre: 'Ana Rojas', rut: '11111111-1', licenciaVencimiento: '2027-06-01' },
    ],
    documentosConductor: [
      { duenoId: CONDUCTOR, tipo: 'licencia_conducir', fechaVencimiento: '2027-06-01' },
      // El psicotécnico falta.
    ],
  };

  it('el panel de Booster Fleet y calcularDocumental entregan lo mismo', () => {
    const panel = componerPanelBoosterFleet(entrada(flota));
    expect(calcularDocumental(flota)).toEqual(panel.documental);
  });

  it('un documento que falta cuenta como pendiente, igual que el vencido y el por vencer', () => {
    const resumen = resumirDocumental(calcularDocumental(flota));
    expect(resumen).toEqual({
      pendientes: 4,
      vencidos: 1,
      por_vencer: 1,
      faltantes: 2,
      incompletos: 0,
      de_vehiculos: 3,
      de_conductores: 1,
    });
  });

  it('una flota al día no tiene pendientes', () => {
    const alDia = calcularDocumental({
      hoy: HOY,
      vehiculos: [vehiculo(A, 'DOC001')],
      documentosVehiculo: ['soap', 'permiso_circulacion', 'revision_tecnica'].map((tipo) => ({
        duenoId: A,
        tipo,
        fechaVencimiento: '2027-06-01',
      })),
      conductores: [],
      documentosConductor: [],
    });
    expect(resumirDocumental(alDia).pendientes).toBe(0);
  });
});
