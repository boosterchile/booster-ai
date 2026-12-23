import type { Logger } from '@booster-ai/logger';
import type { SafetyEvent } from '@booster-ai/shared-schemas';
import {
  type ClasificacionBloqueoGps,
  type EventoBloqueo,
  JAMMING_CRITICO,
  type PuntoBloqueo,
  VENTANA_BLOQUEO_MS,
  avisaBloqueoAlCliente,
  clasificarBloqueoGps,
  desplazamientoMaximoM,
  ignicionFinal,
  terminoDelBloqueo,
} from './clasificar-bloqueo-gps.js';

/**
 * Procesa un bloqueo de GPS crítico: espera a ver si termina, clasifica,
 * deja el log que alimenta las alertas y avisa al cliente si corresponde
 * (.specs/alerta-jamming-sin-ruido).
 *
 * CONTRATO con infrastructure/telemetry-monitoring.tf: los log-metrics de
 * bloqueo de GPS filtran `jsonPayload.message` por el literal `bloqueo de
 * gps clasificado` y `jsonPayload.clasificacion`. No renombrarlos sin
 * actualizar el Terraform.
 */

/**
 * Espera máxima desde la hora del evento: la ventana de 5 minutos más 30 s
 * para los puntos que vienen en tránsito.
 */
export const ESPERA_BLOQUEO_MS = VENTANA_BLOQUEO_MS + 30_000;
/** Cada cuánto se relee `telemetria_puntos` mientras se espera. */
export const INTERVALO_LECTURA_BLOQUEO_MS = 15_000;
/**
 * Espera mínima desde que el mensaje empieza a procesarse, aunque el evento
 * sea viejo. Un registro que el equipo guardó sin señal, o que esperó en
 * una cola, llega junto con sus puntos posteriores: se procesan en
 * paralelo y sin orden, y hay que darles tiempo de quedar guardados.
 */
export const ESPERA_MINIMA_BLOQUEO_MS = 60_000;
/** Cuánto se recuerda un evento ya tomado para no clasificarlo dos veces. */
export const RECUERDO_BLOQUEO_MS = 3_600_000;

/**
 * Recuerda en memoria los eventos de bloqueo ya tomados por esta
 * instancia. Un registro repetido (retransmisión del equipo, copia por
 * SMS, duplicado de Pub/Sub o reintento tras un fallo) no se clasifica ni
 * avisa dos veces. La memoria se pierde si el proceso muere: la reentrega
 * de un mensaje que quedó a medias sí se clasifica.
 */
export function crearRegistroDeBloqueos(ahora: () => number): {
  tomar: (clave: string) => boolean;
} {
  const vistos = new Map<string, number>();
  return {
    tomar(clave: string): boolean {
      const t = ahora();
      for (const [k, visto] of vistos) {
        if (t - visto > RECUERDO_BLOQUEO_MS) {
          vistos.delete(k);
        }
      }
      if (vistos.has(clave)) {
        return false;
      }
      vistos.set(clave, t);
      return true;
    },
  };
}

export interface ResultadoBloqueoGps {
  clasificacion: ClasificacionBloqueoGps;
  avisoAlCliente: boolean;
}

export async function procesarBloqueoGps(opts: {
  imei: string;
  vehicleId: string | null;
  messageId: string;
  /** Hora del evento según el equipo, en ms. */
  eventoMs: number;
  evento: EventoBloqueo;
  leerPuntos: () => Promise<PuntoBloqueo[]>;
  leerPatente: () => Promise<string | null>;
  publicarAviso: (event: SafetyEvent) => Promise<void>;
  esperar: (ms: number) => Promise<void>;
  ahora: () => number;
  logger: Logger;
}): Promise<ResultadoBloqueoGps> {
  const { imei, vehicleId, messageId, evento, logger } = opts;

  const { clasificacion, puntos, lecturaFallida } = await clasificarConEspera(opts);

  let patente: string | null = null;
  try {
    patente = await opts.leerPatente();
  } catch (err) {
    logger.error({ err, imei, vehicleId }, 'no se pudo leer la patente del bloqueo de gps');
  }

  // Log que alimenta las alertas: warn si vale P0, info si queda por revisar.
  const avisar = avisaBloqueoAlCliente(clasificacion);
  const campos = {
    clasificacion,
    ignicionEnEvento: evento.ignicion,
    ignicionFinal: ignicionFinal(evento, puntos),
    desplazamientoM: Math.round(desplazamientoMaximoM(evento, puntos)),
    terminoALosMs: terminoDelBloqueo(puntos),
    puntosPosteriores: puntos.filter((punto) => punto.offsetMs > 0).length,
    lecturaFallida,
    imei,
    vehicleId,
    patente,
    messageId,
  };
  if (avisar) {
    logger.warn(campos, 'bloqueo de gps clasificado');
  } else {
    logger.info(campos, 'bloqueo de gps clasificado');
  }

  if (avisar) {
    await opts.publicarAviso({
      eventType: 'jamming',
      imei,
      ...(vehicleId ? { vehicleId } : {}),
      occurredAt: new Date(opts.eventoMs).toISOString(),
      rawValue: JAMMING_CRITICO,
    });
  }

  return { clasificacion, avisoAlCliente: avisar };
}

/**
 * Relee los puntos hasta que la regla pueda decidir o se agote la espera.
 *
 * La espera se cuenta desde la hora del evento: un mensaje reentregado no
 * la repite entera. Tiene un piso de `ESPERA_MINIMA_BLOQUEO_MS` desde que
 * empezó el proceso, para que un evento viejo no se decida antes de que
 * lleguen sus puntos, y un techo de la espera completa, por si el reloj
 * del equipo viene adelantado.
 *
 * Si la lectura falla se sigue intentando. Agotada la espera sin haber
 * leído nunca, con el motor encendido queda `sin_datos_posteriores`: una
 * falla nuestra no esconde un bloqueo.
 */
async function clasificarConEspera(opts: {
  imei: string;
  eventoMs: number;
  evento: EventoBloqueo;
  leerPuntos: () => Promise<PuntoBloqueo[]>;
  esperar: (ms: number) => Promise<void>;
  ahora: () => number;
  logger: Logger;
}): Promise<{
  clasificacion: ClasificacionBloqueoGps;
  puntos: PuntoBloqueo[];
  lecturaFallida: boolean;
}> {
  const inicio = opts.ahora();
  const limite = Math.max(
    inicio + ESPERA_MINIMA_BLOQUEO_MS,
    Math.min(opts.eventoMs + ESPERA_BLOQUEO_MS, inicio + ESPERA_BLOQUEO_MS),
  );
  let puntos: PuntoBloqueo[] = [];
  let lecturaFallida = false;
  let falloRegistrado = false;

  for (;;) {
    try {
      puntos = await opts.leerPuntos();
      lecturaFallida = false;
    } catch (err) {
      lecturaFallida = true;
      if (!falloRegistrado) {
        falloRegistrado = true;
        opts.logger.error(
          { err, imei: opts.imei },
          'no se pudieron leer los puntos tras el bloqueo de gps',
        );
      }
    }

    const restante = limite - opts.ahora();
    const clasificacion = clasificarBloqueoGps({
      evento: opts.evento,
      posteriores: puntos,
      esperaAgotada: restante <= 0,
    });
    if (clasificacion !== null) {
      return { clasificacion, puntos, lecturaFallida };
    }
    await opts.esperar(Math.min(INTERVALO_LECTURA_BLOQUEO_MS, restante));
  }
}
