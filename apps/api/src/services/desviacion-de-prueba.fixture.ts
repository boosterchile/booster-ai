import { SeriesBuilder, honestCycles } from '@booster-ai/fuel-deviation/fixture';
import type { DesviacionGuardada, DeteccionFuente } from '@booster-ai/shared-schemas';
import { armarAnalisisYDesviaciones } from './analisis-combustible.js';

/**
 * La desviación de prueba del informe (`packages/fuel-report/test/desviacion-con-contador.json`):
 * un camión sintético con contador del motor al que le salen 60 L en una
 * detención de 40 minutos, con el contacto cortado del minuto 10 al 30 y una
 * sucursal en el lugar. Un test compara el archivo con lo que arma el servicio.
 */
export const ENTRADA_DESVIACION_DE_PRUEBA = {
  id: '33333333-3333-4333-8333-333333333333',
  vehiculoId: '22222222-2222-4222-8222-222222222222',
  sucursal: 'Bodega Norte',
} as const;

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

export function desviacionDePrueba(): DesviacionGuardada {
  const s = honestCycles(
    new SeriesBuilder({ capacityL: 560, startLiters: 200, withIgnition: true }),
    4,
  );
  s.refuel(560).drive(150, 70, 32).stop(25).drive(90, 70, 32);
  const inicioMs = s.nowMs + 60_000;
  s.stop(40, { extractL: 60, ignitionOff: [10, 30] })
    .drive(100, 70, 32)
    .stop(20)
    .drive(140, 70, 32);
  const parada = s.points.find((p) => p.tMs === inicioMs);
  const ahora = new Date(s.nowMs);
  const { desviaciones } = armarAnalisisYDesviaciones({
    puntos: s.points,
    capacidadDeclaradaL: 560,
    fuenteCombustibleCan: '83',
    deteccion: DETECCION,
    cargas: [],
    lugaresConNombre: [
      {
        nombre: ENTRADA_DESVIACION_DE_PRUEBA.sucursal,
        lat: parada?.lat ?? 0,
        lng: parada?.lng ?? 0,
      },
    ],
    desde: new Date(s.points[0]?.tMs ?? 0),
    hasta: ahora,
    ahora,
  });
  const d = desviaciones.find((x) => x.inicio.getTime() === inicioMs);
  if (!d) {
    throw new Error('La serie de prueba no produjo la desviación esperada.');
  }
  return {
    id: ENTRADA_DESVIACION_DE_PRUEBA.id,
    vehiculo_id: ENTRADA_DESVIACION_DE_PRUEBA.vehiculoId,
    desde: d.inicio.toISOString(),
    hasta: d.fin.toISOString(),
    estado: d.estado,
    datos: d.datos,
    evidencia: d.evidencia,
    resolucion: null,
  };
}
