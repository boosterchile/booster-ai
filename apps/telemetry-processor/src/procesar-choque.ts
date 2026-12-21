import {
  CRASH_VALUE_CALIBRATED,
  CRASH_VALUE_NOT_CALIBRATED,
  type CrashTrace,
} from '@booster-ai/codec8-parser';
import type { Logger } from '@booster-ai/logger';
import type { SafetyEvent } from '@booster-ai/shared-schemas';
import { buildCrashSafetyEvent } from './build-crash-safety-event.js';
import {
  type ClasificacionChoque,
  type PuntoVelocidad,
  avisaAlCliente,
  clasificarChoque,
  velocidadAntesDelImpacto,
  velocidadMinimaPosterior,
} from './clasificar-choque.js';
import type { PersistCrashTraceResult } from './persist-crash-trace.js';

/**
 * Procesa un choque: guarda la traza, espera los puntos posteriores al
 * impacto, clasifica, deja el log que alimenta las alertas y avisa al
 * cliente si corresponde (.specs/alerta-choque-sin-ruido).
 *
 * CONTRATO con infrastructure/telemetry-monitoring.tf: los log-metrics de
 * choque filtran `jsonPayload.message` por los literales `choque
 * clasificado` y `equipo sin calibrar`, y `jsonPayload.clasificacion`.
 * No renombrarlos sin actualizar el Terraform.
 */

/**
 * Espera máxima por los puntos alrededor del impacto. El registro del
 * impacto llega ~5 s después del golpe y los de la traza entre 30 y 105 s
 * después (medido en producción, dic-2026). Un choque con detención se
 * avisa apenas se ve; «por revisar» se decide recién al agotarla.
 */
export const ESPERA_MAX_MS = 120_000;
/** Cada cuánto se relee `telemetria_puntos` mientras se espera. */
export const INTERVALO_LECTURA_MS = 5_000;

export interface ResultadoChoque {
  crashId: string;
  gcsPath: string;
  clasificacion: ClasificacionChoque;
  avisoAlCliente: boolean;
}

export async function procesarChoque(opts: {
  trace: CrashTrace;
  imei: string;
  vehicleId: string | null;
  messageId: string;
  persistir: () => Promise<PersistCrashTraceResult>;
  leerPuntos: () => Promise<PuntoVelocidad[]>;
  leerPatente: () => Promise<string | null>;
  publicarAviso: (event: SafetyEvent) => Promise<void>;
  esperar: (ms: number) => Promise<void>;
  ahora: () => number;
  logger: Logger;
}): Promise<ResultadoChoque> {
  const { trace, imei, vehicleId, messageId, logger } = opts;

  // 1. La traza forense se guarda antes de esperar nada.
  const { crashId, gcsPath } = await opts.persistir();
  logger.info({ messageId, crashId, gcsPath, imei, vehicleId }, 'crash-trace persistido');

  // 2. Clasificar con los puntos alrededor del impacto.
  const { clasificacion, puntos } = await clasificarConEspera({
    velocidadImpactoKmh: trace.impactSpeedKmh,
    leerPuntos: opts.leerPuntos,
    esperar: opts.esperar,
    ahora: opts.ahora,
    logger,
    imei,
    crashId,
  });

  let patente: string | null = null;
  try {
    patente = await opts.leerPatente();
  } catch (err) {
    logger.error({ err, imei, vehicleId, crashId }, 'no se pudo leer la patente del choque');
  }

  // 3. Log que alimenta las alertas: warn si vale P0, info si queda por revisar.
  const avisar = avisaAlCliente(clasificacion);
  const campos = {
    clasificacion,
    io247: trace.crashEventValue,
    equipoCalibrado: equipoCalibrado(trace.crashEventValue),
    velocidadKmh: trace.impactSpeedKmh,
    velocidadAntesKmh: velocidadAntesDelImpacto(trace.impactSpeedKmh, puntos),
    velocidadMinDespuesKmh: velocidadMinimaPosterior(puntos),
    peakGForce: trace.peakGForce,
    imei,
    vehicleId,
    patente,
    crashId,
    messageId,
  };
  if (avisar) {
    logger.warn(campos, 'choque clasificado');
  } else {
    logger.info(campos, 'choque clasificado');
  }

  if (trace.crashEventValue === CRASH_VALUE_NOT_CALIBRATED) {
    logger.warn({ imei, vehicleId, patente, crashId }, 'equipo sin calibrar');
  }

  // 4. Aviso al cliente solo si vale P0.
  if (avisar) {
    await opts.publicarAviso(
      buildCrashSafetyEvent({
        imei,
        vehicleId,
        occurredAtMs: Number(trace.crashTimestampMs),
      }),
    );
  }

  return { crashId, gcsPath, clasificacion, avisoAlCliente: avisar };
}

/** true con IO 247 = 1, false con 6; null si el valor no dice nada. */
function equipoCalibrado(io247: number | null): boolean | null {
  if (io247 === CRASH_VALUE_CALIBRATED) {
    return true;
  }
  return io247 === CRASH_VALUE_NOT_CALIBRATED ? false : null;
}

/**
 * Relee los puntos hasta que la regla pueda decidir o se agote la espera.
 * Si la lectura falla se sigue intentando; agotada la espera sin puntos,
 * un camión que venía andando queda como `sin_datos_posteriores`: una
 * falla nuestra no esconde un choque.
 */
async function clasificarConEspera(opts: {
  velocidadImpactoKmh: number;
  leerPuntos: () => Promise<PuntoVelocidad[]>;
  esperar: (ms: number) => Promise<void>;
  ahora: () => number;
  logger: Logger;
  imei: string;
  crashId: string;
}): Promise<{ clasificacion: ClasificacionChoque; puntos: PuntoVelocidad[] }> {
  const inicio = opts.ahora();
  let puntos: PuntoVelocidad[] = [];
  let falloRegistrado = false;

  for (;;) {
    try {
      puntos = await opts.leerPuntos();
    } catch (err) {
      if (!falloRegistrado) {
        falloRegistrado = true;
        opts.logger.error(
          { err, imei: opts.imei, crashId: opts.crashId },
          'no se pudieron leer los puntos alrededor del choque',
        );
      }
    }

    const esperaAgotada = opts.ahora() - inicio >= ESPERA_MAX_MS;
    const clasificacion = clasificarChoque({
      velocidadAntesKmh: velocidadAntesDelImpacto(opts.velocidadImpactoKmh, puntos),
      posteriores: puntos,
      esperaAgotada,
    });
    if (clasificacion !== null) {
      return { clasificacion, puntos };
    }
    await opts.esperar(INTERVALO_LECTURA_MS);
  }
}
