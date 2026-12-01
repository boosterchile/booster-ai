import { describe, expect, it } from 'vitest';
import {
  FACTOR_VIAL_RETORNO,
  UMBRAL_RETORNO_CON_CARGA,
  VENTANA_RETORNO_HORAS,
  type ViajeParaRetorno,
  mesEnSantiago,
  resumirRetornos,
} from '../src/retornos.js';

/**
 * Geometría de las pruebas: todos los puntos van sobre el meridiano −70, así
 * que un grado de latitud son 111,19 km en línea recta y 144,55 km de retorno
 * (× 1,3). El viaje base va de −33 a −34: su retorno mide 144,55 km.
 */
const KM_POR_GRADO = (6371 * Math.PI) / 180;
const LARGO = KM_POR_GRADO * FACTOR_VIAL_RETORNO;

const punto = (lat: number) => ({ lat, lng: -70 });
const ORIGEN = punto(-33);
const DESTINO = punto(-34);

/** 2026-11-10 12:00 en Santiago (UTC−3 en noviembre). */
const ENTREGA = new Date('2026-11-10T15:00:00Z');
const horasDespues = (h: number) => new Date(ENTREGA.getTime() + h * 3_600_000);
/** Con la ventana de 48 h ya cerrada para una entrega en `ENTREGA`. */
const AHORA_CERRADA = new Date('2026-11-20T15:00:00Z');

function entregado(extra: Partial<ViajeParaRetorno> = {}): ViajeParaRetorno {
  return {
    viajeId: 'v1',
    vehiculoId: 'camion-a',
    origen: ORIGEN,
    destino: DESTINO,
    retiradoEn: horasDespues(-6),
    entregadoEn: ENTREGA,
    esBoosterSpot: true,
    ...extra,
  };
}

function siguiente(lat: number, extra: Partial<ViajeParaRetorno> = {}): ViajeParaRetorno {
  return {
    viajeId: 'v2',
    vehiculoId: 'camion-a',
    origen: punto(lat),
    destino: punto(-36),
    retiradoEn: horasDespues(5),
    entregadoEn: null,
    esBoosterSpot: true,
    ...extra,
  };
}

describe('resumirRetornos: constantes aceptadas por el PO', () => {
  it('ventana de 48 horas (R1) y umbral de la mitad del retorno (R2)', () => {
    expect(VENTANA_RETORNO_HORAS).toBe(48);
    expect(UMBRAL_RETORNO_CON_CARGA).toBe(0.5);
    expect(FACTOR_VIAL_RETORNO).toBe(1.3);
  });
});

describe('resumirRetornos: estado de cada retorno', () => {
  it('sin viaje siguiente y con la ventana cerrada, el retorno es vacío', () => {
    const r = resumirRetornos([entregado()], AHORA_CERRADA, { mes: '2026-11' });
    expect(r.retornos).toEqual({ conCarga: 0, vacios: 1, porResolver: 0 });
    expect(r.detalle[0]).toMatchObject({ estado: 'vacio', fraccion: 0, viajeSiguienteId: null });
    expect(r.detalle[0]?.largoKm).toBeCloseTo(LARGO, 3);
    expect(r.kmVacios).toBe(145);
    expect(r.kmEvitados).toBe(0);
    expect(r.kmEvitadosSpot).toBe(0);
  });

  it('sin viaje siguiente y con la ventana abierta, queda por resolver y no entra en ninguna cifra', () => {
    const r = resumirRetornos([entregado()], horasDespues(47), { mes: '2026-11' });
    expect(r.retornos).toEqual({ conCarga: 0, vacios: 0, porResolver: 1 });
    expect(r.detalle[0]?.estado).toBe('por_resolver');
    expect(r.kmVacios).toBe(0);
    expect(r.kmEvitados).toBe(0);
    expect(r.viajesEntregados).toBe(1);
  });

  it('la ventana se cierra justo a las 48 horas', () => {
    const r = resumirRetornos([entregado()], horasDespues(48), { mes: '2026-11' });
    expect(r.detalle[0]?.estado).toBe('vacio');
  });

  it('un viaje siguiente que parte en el destino cubre todo el retorno (f = 1)', () => {
    const r = resumirRetornos([entregado(), siguiente(-34)], AHORA_CERRADA, { mes: '2026-11' });
    expect(r.retornos).toEqual({ conCarga: 1, vacios: 0, porResolver: 0 });
    expect(r.detalle[0]).toMatchObject({
      estado: 'con_carga',
      fraccion: 1,
      viajeSiguienteId: 'v2',
    });
    expect(r.kmVacios).toBe(0);
    expect(r.kmEvitados).toBe(145);
    expect(r.kmEvitadosSpot).toBe(145);
  });

  it('a menos del 10 % del largo del retorno también cuenta como f = 1', () => {
    const r = resumirRetornos([entregado(), siguiente(-33.95)], AHORA_CERRADA, { mes: '2026-11' });
    expect(r.detalle[0]).toMatchObject({ estado: 'con_carga', fraccion: 1 });
  });

  it('a un cuarto del camino de vuelta, f = 0,75 y el retorno va con carga', () => {
    const r = resumirRetornos([entregado(), siguiente(-33.75)], AHORA_CERRADA, { mes: '2026-11' });
    expect(r.detalle[0]).toMatchObject({ estado: 'con_carga', fraccion: 0.75 });
    // 144,55 km × 0,75 = 108,41 evitados; × 0,25 = 36,14 vacíos.
    expect(r.kmEvitados).toBe(108);
    expect(r.kmVacios).toBe(36);
  });

  it('justo a la mitad (f = 0,5) va con carga', () => {
    const r = resumirRetornos([entregado(), siguiente(-33.5)], AHORA_CERRADA, { mes: '2026-11' });
    expect(r.detalle[0]).toMatchObject({ estado: 'con_carga', fraccion: 0.5 });
  });

  it('pasado el medio camino (f = 0,4) el retorno es vacío, y sus kilómetros se reparten', () => {
    const r = resumirRetornos([entregado(), siguiente(-33.4)], AHORA_CERRADA, { mes: '2026-11' });
    expect(r.retornos).toEqual({ conCarga: 0, vacios: 1, porResolver: 0 });
    expect(r.detalle[0]).toMatchObject({ estado: 'vacio', fraccion: 0.4, viajeSiguienteId: 'v2' });
    // 144,55 km × 0,6 = 86,73 vacíos; × 0,4 = 57,82 evitados.
    expect(r.kmVacios).toBe(87);
    expect(r.kmEvitados).toBe(58);
  });

  it('un viaje siguiente que no cubre el retorno lo deja vacío aunque la ventana siga abierta', () => {
    const r = resumirRetornos([entregado(), siguiente(-33.4)], horasDespues(10), {
      mes: '2026-11',
    });
    expect(r.detalle[0]?.estado).toBe('vacio');
  });

  it('un viaje siguiente que parte tan lejos como el origen, o más, no cubre nada (f = 0)', () => {
    const enElOrigen = resumirRetornos([entregado(), siguiente(-33)], AHORA_CERRADA, {
      mes: '2026-11',
    });
    expect(enElOrigen.detalle[0]).toMatchObject({ estado: 'vacio', fraccion: 0 });
    const masLejos = resumirRetornos([entregado(), siguiente(-36)], AHORA_CERRADA, {
      mes: '2026-11',
    });
    expect(masLejos.detalle[0]).toMatchObject({ estado: 'vacio', fraccion: 0 });
    expect(masLejos.kmVacios).toBe(145);
  });

  it('un viaje retirado fuera de la ventana no cuenta como siguiente', () => {
    const r = resumirRetornos(
      [entregado(), siguiente(-34, { retiradoEn: horasDespues(49) })],
      AHORA_CERRADA,
      { mes: '2026-11' },
    );
    expect(r.detalle[0]).toMatchObject({ estado: 'vacio', fraccion: 0, viajeSiguienteId: null });
  });

  it('un viaje retirado antes de la entrega no cuenta como siguiente', () => {
    const r = resumirRetornos(
      [entregado(), siguiente(-34, { retiradoEn: horasDespues(-1) })],
      AHORA_CERRADA,
      { mes: '2026-11' },
    );
    expect(r.detalle[0]).toMatchObject({ estado: 'vacio', viajeSiguienteId: null });
  });

  it('el siguiente es el primero que retira, no el que mejor calza', () => {
    const r = resumirRetornos(
      [
        entregado(),
        siguiente(-34, { viajeId: 'v3', retiradoEn: horasDespues(20) }),
        siguiente(-33.4, { viajeId: 'v2', retiradoEn: horasDespues(5) }),
      ],
      AHORA_CERRADA,
      { mes: '2026-11' },
    );
    expect(r.detalle[0]).toMatchObject({ viajeSiguienteId: 'v2', fraccion: 0.4, estado: 'vacio' });
  });
});

describe('resumirRetornos: ubicación', () => {
  it('un viaje sin origen o sin destino no entra y se cuenta aparte', () => {
    const r = resumirRetornos(
      [entregado({ destino: null }), entregado({ viajeId: 'v9', origen: null })],
      AHORA_CERRADA,
      { mes: '2026-11' },
    );
    expect(r.viajesEntregados).toBe(2);
    expect(r.sinUbicacion).toBe(2);
    expect(r.retornos).toEqual({ conCarga: 0, vacios: 0, porResolver: 0 });
    expect(r.detalle.map((d) => d.estado)).toEqual(['sin_ubicacion', 'sin_ubicacion']);
    expect(r.kmVacios).toBe(0);
  });

  it('un retorno de largo nulo (origen y destino en el mismo punto) tampoco entra', () => {
    const r = resumirRetornos([entregado({ destino: ORIGEN })], AHORA_CERRADA, { mes: '2026-11' });
    expect(r.sinUbicacion).toBe(1);
    expect(r.retornos.vacios).toBe(0);
  });

  it('si el viaje siguiente no tiene origen conocido, el retorno no entra', () => {
    const r = resumirRetornos([entregado(), siguiente(-34, { origen: null })], AHORA_CERRADA, {
      mes: '2026-11',
    });
    expect(r.sinUbicacion).toBe(1);
    expect(r.detalle[0]).toMatchObject({ estado: 'sin_ubicacion', viajeSiguienteId: 'v2' });
  });
});

describe('resumirRetornos: camiones y mérito', () => {
  it('dos camiones no se mezclan: el viaje de otro camión no cubre el retorno', () => {
    const r = resumirRetornos(
      [entregado(), siguiente(-34, { vehiculoId: 'camion-b' })],
      AHORA_CERRADA,
      { mes: '2026-11' },
    );
    expect(r.detalle[0]).toMatchObject({ estado: 'vacio', viajeSiguienteId: null });
  });

  it('separa lo evitado con Booster Spot de lo evitado con un viaje propio (R3)', () => {
    const r = resumirRetornos(
      [
        entregado(),
        siguiente(-34, { esBoosterSpot: false }),
        entregado({ viajeId: 'b1', vehiculoId: 'camion-b', esBoosterSpot: false }),
        siguiente(-33.75, { viajeId: 'b2', vehiculoId: 'camion-b', esBoosterSpot: true }),
      ],
      AHORA_CERRADA,
      { mes: '2026-11' },
    );
    expect(r.retornos.conCarga).toBe(2);
    // Camión A: 144,55 evitados con un viaje propio. Camión B: 108,41 con Booster Spot.
    expect(r.kmEvitados).toBe(253);
    expect(r.kmEvitadosSpot).toBe(108);
    expect(r.detalle.find((d) => d.viajeId === 'v1')?.siguienteEsBoosterSpot).toBe(false);
    expect(r.detalle.find((d) => d.viajeId === 'b1')?.siguienteEsBoosterSpot).toBe(true);
  });

  it('una cadena de viajes: cada entrega mira solo su propio viaje siguiente', () => {
    const segundo = siguiente(-34, {
      destino: punto(-35),
      entregadoEn: horasDespues(12),
    });
    const r = resumirRetornos([entregado(), segundo], AHORA_CERRADA, { mes: '2026-11' });
    expect(r.viajesEntregados).toBe(2);
    expect(r.retornos).toEqual({ conCarga: 1, vacios: 1, porResolver: 0 });
    expect(r.detalle.find((d) => d.viajeId === 'v2')?.estado).toBe('vacio');
  });
});

describe('resumirRetornos: el mes se corta en hora de Santiago', () => {
  it('mesEnSantiago convierte el instante a la fecha de Santiago', () => {
    // 2026-12-01 00:30 en Santiago es 03:30 UTC del mismo día.
    expect(mesEnSantiago(new Date('2026-12-01T03:30:00Z'))).toBe('2026-12');
    // 2026-12-01 02:00 UTC todavía es 30 de noviembre en Santiago.
    expect(mesEnSantiago(new Date('2026-12-01T02:00:00Z'))).toBe('2026-11');
  });

  it('una entrega del día 1 a las 00:30 de Santiago cuenta en ese mes', () => {
    const viaje = entregado({ entregadoEn: new Date('2026-12-01T03:30:00Z') });
    const ahora = new Date('2026-12-15T12:00:00Z');
    expect(resumirRetornos([viaje], ahora, { mes: '2026-12' }).viajesEntregados).toBe(1);
    expect(resumirRetornos([viaje], ahora, { mes: '2026-11' }).viajesEntregados).toBe(0);
  });

  it('una entrega del 30 a las 23:00 de Santiago cuenta en noviembre aunque en UTC sea diciembre', () => {
    const viaje = entregado({ entregadoEn: new Date('2026-12-01T02:00:00Z') });
    const ahora = new Date('2026-12-15T12:00:00Z');
    expect(resumirRetornos([viaje], ahora, { mes: '2026-11' }).viajesEntregados).toBe(1);
    expect(resumirRetornos([viaje], ahora, { mes: '2026-12' }).viajesEntregados).toBe(0);
  });

  it('sin mes explícito usa el mes en curso de Santiago y devuelve la ventana', () => {
    const r = resumirRetornos([entregado()], AHORA_CERRADA);
    expect(r.mes).toBe('2026-11');
    expect(r.ventanaHoras).toBe(48);
    expect(r.viajesEntregados).toBe(1);
  });

  it('los viajes sin entregar no son retornos: solo sirven como viaje siguiente', () => {
    const r = resumirRetornos([siguiente(-34)], AHORA_CERRADA, { mes: '2026-11' });
    expect(r.viajesEntregados).toBe(0);
    expect(r.detalle).toEqual([]);
  });

  it('acepta otra ventana y otro umbral por opciones', () => {
    const r = resumirRetornos(
      [entregado(), siguiente(-33.4, { retiradoEn: horasDespues(100) })],
      AHORA_CERRADA,
      { mes: '2026-11', ventanaHoras: 168, umbralConCarga: 0.3 },
    );
    expect(r.ventanaHoras).toBe(168);
    expect(r.detalle[0]).toMatchObject({ estado: 'con_carga', fraccion: 0.4 });
  });
});
