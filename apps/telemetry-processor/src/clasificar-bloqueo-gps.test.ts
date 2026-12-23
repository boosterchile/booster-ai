import { describe, expect, it } from 'vitest';
import {
  type EventoBloqueo,
  type PuntoBloqueo,
  VENTANA_BLOQUEO_MS,
  avisaBloqueoAlCliente,
  clasificarBloqueoGps,
  desplazamientoMaximoM,
  ignicionFinal,
  terminoDelBloqueo,
} from './clasificar-bloqueo-gps.js';
import { EPISODIOS_REALES } from './episodios-bloqueo-gps.fixture.js';

const LAT = -33;
const LON = -70;
/** Un grado de latitud son unos 111 km: 0,003° ≈ 333 m. */
const LAT_A_333_M = LAT + 0.003;
const LAT_A_111_M = LAT + 0.001;

const evento = (ignicion: boolean | null): EventoBloqueo => ({
  ignicion,
  latitud: LAT,
  longitud: LON,
});

function punto(offsetMs: number, extra: Partial<PuntoBloqueo> = {}): PuntoBloqueo {
  return {
    offsetMs,
    eventIoId: 0,
    io318: null,
    ignicion: null,
    satelites: 0,
    latitud: LAT,
    longitud: LON,
    ...extra,
  };
}

const termino = (offsetMs: number, valor: 0 | 1): PuntoBloqueo =>
  punto(offsetMs, { eventIoId: 318, io318: valor });

describe('clasificarBloqueoGps', () => {
  it('termina (318 = 0) a los 2 min: por revisar sin agotar la espera', () => {
    expect(
      clasificarBloqueoGps({
        evento: evento(true),
        posteriores: [punto(30_000, { ignicion: true }), termino(120_000, 0)],
        esperaAgotada: false,
      }),
    ).toBe('por_revisar');
  });

  it('baja a advertencia (318 = 1) a los 3 min 41 s: por revisar', () => {
    expect(
      clasificarBloqueoGps({
        evento: evento(true),
        posteriores: [termino(221_000, 1)],
        esperaAgotada: false,
      }),
    ).toBe('por_revisar');
  });

  it('sin término y espera en curso: todavía no decide', () => {
    expect(
      clasificarBloqueoGps({
        evento: evento(true),
        posteriores: [punto(60_000, { ignicion: true })],
        esperaAgotada: false,
      }),
    ).toBeNull();
  });

  it('sin término a los 5 min y última ignición encendida: bloqueo confirmado', () => {
    expect(
      clasificarBloqueoGps({
        evento: evento(false),
        posteriores: [punto(60_000, { ignicion: false }), punto(280_000, { ignicion: true })],
        esperaAgotada: true,
      }),
    ).toBe('bloqueo_confirmado');
  });

  it('un término pasada la ventana de 5 min no lo salva', () => {
    expect(
      clasificarBloqueoGps({
        evento: evento(true),
        posteriores: [punto(100_000, { ignicion: true }), termino(VENTANA_BLOQUEO_MS + 1_000, 0)],
        esperaAgotada: true,
      }),
    ).toBe('bloqueo_confirmado');
  });

  it('otro crítico (318 = 2) dentro de la ventana no cuenta como término', () => {
    expect(
      clasificarBloqueoGps({
        evento: evento(true),
        posteriores: [punto(90_000, { eventIoId: 318, io318: 2, ignicion: true })],
        esperaAgotada: true,
      }),
    ).toBe('bloqueo_confirmado');
  });

  it('sin término, motor apagado y sin desplazamiento: por revisar', () => {
    expect(
      clasificarBloqueoGps({
        evento: evento(false),
        posteriores: [
          punto(60_000, { ignicion: false, satelites: 4, latitud: LAT_A_111_M }),
          punto(250_000, { ignicion: false }),
        ],
        esperaAgotada: true,
      }),
    ).toBe('por_revisar');
  });

  it('sin término, motor apagado y un punto con satélites a más de 300 m: confirmado', () => {
    expect(
      clasificarBloqueoGps({
        evento: evento(false),
        posteriores: [punto(200_000, { ignicion: false, satelites: 5, latitud: LAT_A_333_M })],
        esperaAgotada: true,
      }),
    ).toBe('bloqueo_confirmado');
  });

  it('un punto lejano sin satélites no cuenta como desplazamiento', () => {
    expect(
      clasificarBloqueoGps({
        evento: evento(false),
        posteriores: [punto(200_000, { ignicion: false, satelites: 0, latitud: LAT_A_333_M })],
        esperaAgotada: true,
      }),
    ).toBe('por_revisar');
  });

  it('la ignición apagada al final manda sobre la encendida del evento', () => {
    expect(
      clasificarBloqueoGps({
        evento: evento(true),
        posteriores: [punto(90_000, { ignicion: false })],
        esperaAgotada: true,
      }),
    ).toBe('por_revisar');
  });

  it('motor encendido y ningún punto posterior: sin datos posteriores', () => {
    expect(
      clasificarBloqueoGps({ evento: evento(true), posteriores: [], esperaAgotada: true }),
    ).toBe('sin_datos_posteriores');
  });

  it('ignición desconocida y ningún punto posterior: sin datos posteriores', () => {
    expect(
      clasificarBloqueoGps({ evento: evento(null), posteriores: [], esperaAgotada: true }),
    ).toBe('sin_datos_posteriores');
  });

  it('motor apagado y ningún punto posterior: por revisar', () => {
    expect(
      clasificarBloqueoGps({ evento: evento(false), posteriores: [], esperaAgotada: true }),
    ).toBe('por_revisar');
  });

  it('ningún punto posterior y espera en curso: todavía no decide', () => {
    expect(
      clasificarBloqueoGps({ evento: evento(true), posteriores: [], esperaAgotada: false }),
    ).toBeNull();
  });

  it('ignora puntos anteriores o iguales al evento', () => {
    expect(
      clasificarBloqueoGps({
        evento: evento(true),
        posteriores: [termino(-5_000, 0), termino(0, 0)],
        esperaAgotada: true,
      }),
    ).toBe('sin_datos_posteriores');
  });
});

describe('episodios reales de producción', () => {
  it.each(EPISODIOS_REALES)('$nombre → por revisar', ({ evento: ev, posteriores }) => {
    expect(clasificarBloqueoGps({ evento: ev, posteriores, esperaAgotada: true })).toBe(
      'por_revisar',
    );
  });

  it('los cinco eventos están en el archivo de casos', () => {
    expect(EPISODIOS_REALES).toHaveLength(5);
  });
});

describe('funciones de apoyo', () => {
  it('terminoDelBloqueo devuelve el primer término dentro de la ventana', () => {
    expect(terminoDelBloqueo([termino(200_000, 1), termino(250_000, 0)])).toBe(200_000);
    expect(terminoDelBloqueo([termino(VENTANA_BLOQUEO_MS + 1, 0)])).toBeNull();
    expect(terminoDelBloqueo([punto(10_000, { io318: 0 })])).toBeNull();
  });

  it('ignicionFinal usa el último punto de la ventana que la trae', () => {
    expect(ignicionFinal(evento(true), [punto(10_000, { ignicion: false }), punto(20_000)])).toBe(
      false,
    );
    expect(ignicionFinal(evento(true), [punto(VENTANA_BLOQUEO_MS + 1, { ignicion: false })])).toBe(
      true,
    );
    expect(ignicionFinal(evento(null), [])).toBeNull();
  });

  it('desplazamientoMaximoM mide desde la posición del evento', () => {
    const d = desplazamientoMaximoM(evento(true), [
      punto(10_000, { satelites: 6, latitud: LAT_A_333_M }),
    ]);
    expect(d).toBeGreaterThan(320);
    expect(d).toBeLessThan(345);
  });

  it('desplazamientoMaximoM con evento en 0,0 mide desde el primer punto con satélites', () => {
    const sinPosicion: EventoBloqueo = { ignicion: true, latitud: 0, longitud: 0 };
    expect(
      desplazamientoMaximoM(sinPosicion, [
        punto(10_000, { satelites: 6 }),
        punto(20_000, { satelites: 6, latitud: LAT_A_111_M }),
      ]),
    ).toBeLessThan(120);
  });

  it('avisaBloqueoAlCliente: todo menos por revisar', () => {
    expect(avisaBloqueoAlCliente('bloqueo_confirmado')).toBe(true);
    expect(avisaBloqueoAlCliente('sin_datos_posteriores')).toBe(true);
    expect(avisaBloqueoAlCliente('por_revisar')).toBe(false);
  });
});
