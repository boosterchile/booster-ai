import http from 'node:http';
import { type AvlPacket, type AvlRecord, extractCrashTrace } from '@booster-ai/codec8-parser';
import {
  createLogger,
  registrarErroresDePool,
  registrarErroresNoControlados,
} from '@booster-ai/logger';
import { BigQuery } from '@google-cloud/bigquery';
import { type Message, PubSub, type Subscription } from '@google-cloud/pubsub';
import { Storage } from '@google-cloud/storage';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { loadConfig } from './config.js';
import {
  createBigQueryCrashTraceIndexer,
  createGcsCrashTraceUploader,
} from './crash-trace-adapters.js';
import { leerPuntosTrasBloqueo } from './leer-contexto-bloqueo-gps.js';
import { leerPatente, leerPuntosAlrededor } from './leer-contexto-choque.js';
import { eventoBloqueoGpsCritico, logPanicEvents, publishPanicEvents } from './panic-events.js';
import { crashTraceMessageSchema, persistCrashTrace } from './persist-crash-trace.js';
import { persistGreenDrivingFromRecord } from './persist-green-driving.js';
import { persistRecord, recordMessageSchema } from './persist.js';
import { crearRegistroDeBloqueos, procesarBloqueoGps } from './procesar-bloqueo-gps.js';
import { procesarChoque } from './procesar-choque.js';
import { publishSafetyEvent } from './publish-safety-events.js';

/**
 * telemetry-processor: consumer Pub/Sub de dos topics:
 *
 *   1. `telemetry-events-processor-sub` → records individuales →
 *      persistRecord en `telemetria_puntos`.
 *
 *   2. `crash-traces-processor-sub` (Wave 2 B3) → packet completo de
 *      Crash → extractCrashTrace + procesarChoque (traza a GCS + BigQuery,
 *      clasificación, log de alertas y aviso al cliente).
 *
 * Diseño:
 *   - Cada subscription corre con su propio flow control y ack policy.
 *   - Por mensaje: zod parse → persist → ack/nack.
 *   - ack inmediato si valida + persistió.
 *   - nack si error transitorio (DB / GCS / BQ).
 *   - ack + log si validación falla (mensaje malformado).
 *
 * Health probe HTTP en /health para Cloud Run liveness.
 */

/** Tope de cada lectura de puntos durante la espera de un choque o un bloqueo de GPS. */
const TOPE_LECTURA_CHOQUE_MS = 10_000;

/** Rechaza si la promesa no termina dentro de `ms`. */
function conTope<T>(promesa: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`lectura sin respuesta en ${ms} ms`)), ms);
    promesa.then(
      (valor) => {
        clearTimeout(timer);
        resolve(valor);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({
    service: '@booster-ai/telemetry-processor',
    version: process.env.SERVICE_VERSION ?? '0.0.0-dev',
    level: config.LOG_LEVEL,
    pretty: config.NODE_ENV === 'development',
  });
  // T10-16: fallas no controladas → fatal con stack → Error Reporting.
  registrarErroresNoControlados(logger);

  logger.info(
    {
      project: config.GOOGLE_CLOUD_PROJECT,
      subscription: config.PUBSUB_SUBSCRIPTION_TELEMETRY,
      crashSubscription: config.PUBSUB_SUBSCRIPTION_CRASH_TRACES,
      crashBucket: config.GCS_CRASH_TRACES_BUCKET || '(disabled)',
      maxInFlight: config.MAX_MESSAGES_IN_FLIGHT,
    },
    'telemetry-processor starting',
  );

  const pool = new pg.Pool({
    connectionString: config.DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30_000,
  });
  registrarErroresDePool(pool, logger);
  const db = drizzle(pool);

  const pubsub = new PubSub({ projectId: config.GOOGLE_CLOUD_PROJECT });

  // -------------------------------------------------------------------------
  // CONSUMER 1: telemetry-events (records individuales)
  // -------------------------------------------------------------------------

  const subscription: Subscription = pubsub.subscription(config.PUBSUB_SUBSCRIPTION_TELEMETRY, {
    flowControl: { maxMessages: config.MAX_MESSAGES_IN_FLIGHT },
  });

  const bloqueosTomados = crearRegistroDeBloqueos(() => Date.now());

  const messageHandler = async (message: Message): Promise<void> => {
    const start = Date.now();
    try {
      const body = JSON.parse(message.data.toString('utf-8'));
      const parsed = recordMessageSchema.safeParse(body);
      if (!parsed.success) {
        logger.error(
          {
            messageId: message.id,
            errors: parsed.error.issues,
            bodyPreview: message.data.toString('utf-8').slice(0, 200),
          },
          'mensaje pubsub malformado, ack para descartar (no reintentar)',
        );
        message.ack();
        return;
      }

      // Seguridad física (Unplug/GnssJamming): el warn con eventName
      // alimenta el log-metric de desconexión y deja el rastro de cada
      // registro de bloqueo. ANTES del persist a propósito: el evento
      // alerta aunque el device esté pendiente o el insert falle (spec
      // fix-telemetry-panic-event-alerts). El bloqueo de GPS crítico se
      // clasifica más abajo, después de guardar el punto.
      logPanicEvents({ logger, msg: parsed.data, messageId: message.id });
      void publishPanicEvents({
        msg: parsed.data,
        topicName: config.SAFETY_EVENTS_TOPIC,
        logger,
        publish: (a) => publishSafetyEvent(a),
      });

      // Bloqueo de GPS crítico: espera a ver si termina, clasifica, deja
      // el log de las alertas y avisa al cliente si vale P0
      // (.specs/alerta-jamming-sin-ruido). Se toma una sola vez por evento.
      const eventoBloqueo = eventoBloqueoGpsCritico(parsed.data);
      const clasificarBloqueo = async (): Promise<void> => {
        const { imei, vehicleId } = parsed.data;
        const eventoMs = Number(parsed.data.record.timestampMs);
        if (!eventoBloqueo || !bloqueosTomados.tomar(`${imei}:${eventoMs}`)) {
          return;
        }
        await procesarBloqueoGps({
          imei,
          vehicleId,
          messageId: message.id,
          eventoMs,
          evento: eventoBloqueo,
          leerPuntos: () =>
            conTope(leerPuntosTrasBloqueo({ db, imei, eventoMs }), TOPE_LECTURA_CHOQUE_MS),
          leerPatente: () => leerPatente({ db, vehicleId, imei }),
          publicarAviso: (event) =>
            publishSafetyEvent({ topicName: config.SAFETY_EVENTS_TOPIC, event, logger }),
          esperar: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          ahora: () => Date.now(),
          logger,
        });
      };

      let result: Awaited<ReturnType<typeof persistRecord>>;
      try {
        result = await persistRecord({ db, logger, msg: parsed.data });
      } catch (err) {
        // Si el punto no se pudo guardar, el bloqueo se clasifica igual
        // antes del nack: una base caída no deja un bloqueo sin alerta.
        await clasificarBloqueo();
        throw err;
      }

      // Phase 2 PR-I2 — extraer y persistir eventos green-driving del
      // mismo record. Solo aplica si el record tiene IO 253 o IO 255
      // (caso minoritario: 5-50 eventos por trip vs ~100 puntos por
      // trip). El extractor es side-effect-free; persistencia falla
      // silenciosa (loggea + sigue) para no bloquear el ack del punto
      // principal — los eventos no son críticos para el lifecycle del
      // viaje, son solo input al scoring.
      let greenDrivingInserted = 0;
      try {
        const gdResult = await persistGreenDrivingFromRecord({
          db,
          logger,
          msg: parsed.data,
        });
        greenDrivingInserted = gdResult.insertedCount;
      } catch (err) {
        logger.error(
          {
            err,
            messageId: message.id,
            imei: parsed.data.imei,
            vehicleId: parsed.data.vehicleId,
          },
          'green-driving persist falló, ack del record igual (no bloquea)',
        );
      }

      const latencyMs = Date.now() - start;

      // La espera del bloqueo (hasta 5 min 30 s) va con el punto ya
      // guardado y antes del ack: si el proceso muere en la espera,
      // Pub/Sub reentrega el mensaje y el bloqueo no se pierde.
      await clasificarBloqueo();

      message.ack();

      logger.info(
        {
          messageId: message.id,
          imei: parsed.data.imei,
          vehicleId: parsed.data.vehicleId,
          inserted: result.inserted,
          isFirstPointForVehicle: result.isFirstPointForVehicle,
          greenDrivingInserted,
          latencyMs,
        },
        result.inserted ? 'record persistido' : 'record duplicado (skip)',
      );

      if (result.isFirstPointForVehicle) {
        logger.info(
          { vehicleId: parsed.data.vehicleId, imei: parsed.data.imei },
          'PRIMER punto de telemetría para este vehículo (TODO: insert evento_viaje telemetria_primera_recibida)',
        );
      }
    } catch (err) {
      logger.error({ err, messageId: message.id }, 'error procesando, nack para reintento');
      message.nack();
    }
  };

  subscription.on('message', (m) => void messageHandler(m));
  subscription.on('error', (err) => {
    logger.error({ err }, 'subscription error');
  });

  // -------------------------------------------------------------------------
  // CONSUMER 2: crash-traces (packet completo, Wave 2 B3)
  // -------------------------------------------------------------------------

  const crashSubscription: Subscription | null = config.GCS_CRASH_TRACES_BUCKET
    ? pubsub.subscription(config.PUBSUB_SUBSCRIPTION_CRASH_TRACES, {
        // Crash Traces son raros y caros de procesar (upload GCS + insert BQ).
        // Bajamos el flow control para no saturar.
        flowControl: { maxMessages: 5 },
      })
    : null;

  if (crashSubscription) {
    const storage = new Storage({ projectId: config.GOOGLE_CLOUD_PROJECT });
    const bigquery = new BigQuery({ projectId: config.GOOGLE_CLOUD_PROJECT });
    const uploader = createGcsCrashTraceUploader(storage);
    const indexer = createBigQueryCrashTraceIndexer(bigquery);

    const crashHandler = async (message: Message): Promise<void> => {
      const start = Date.now();
      try {
        const body = JSON.parse(message.data.toString('utf-8'));
        const parsed = crashTraceMessageSchema.safeParse(body);
        if (!parsed.success) {
          logger.error(
            {
              messageId: message.id,
              errors: parsed.error.issues,
              bodyPreview: message.data.toString('utf-8').slice(0, 200),
            },
            'crash-trace malformado, ack para descartar',
          );
          message.ack();
          return;
        }

        const packet = deserializeAvlPacket(parsed.data.packet);
        const trace = extractCrashTrace(packet);
        if (!trace) {
          // El gateway solo publica packets con el registro del impacto.
          // Uno que solo trae registros de traza (IO 247 de 2 a 5) no es
          // un choque nuevo: se descarta. Sus puntos ya están en
          // telemetria_puntos por el camino de records.
          logger.warn(
            { messageId: message.id, imei: parsed.data.imei },
            'crash-trace sin registro de impacto, descartando',
          );
          message.ack();
          return;
        }

        const { imei, vehicleId } = parsed.data;
        const impactoMs = Number(trace.crashTimestampMs);
        // Guarda la traza, espera los puntos posteriores, clasifica, deja
        // el log de las alertas y avisa al cliente si vale P0. El mensaje
        // se confirma al final: si el proceso muere en la espera, Pub/Sub
        // lo reentrega y el choque no se pierde.
        const result = await procesarChoque({
          trace,
          imei,
          vehicleId,
          messageId: message.id,
          persistir: () =>
            persistCrashTrace({
              trace,
              vehicleId,
              imei,
              uploader,
              indexer,
              bucketName: config.GCS_CRASH_TRACES_BUCKET,
              bigQueryDatasetId: config.BIGQUERY_CRASH_DATASET,
              bigQueryTableId: config.BIGQUERY_CRASH_TABLE,
              logger,
            }),
          // Con tope: una consulta colgada no debe frenar la espera, que
          // solo se evalúa entre lecturas.
          leerPuntos: () =>
            conTope(leerPuntosAlrededor({ db, imei, impactoMs }), TOPE_LECTURA_CHOQUE_MS),
          leerPatente: () => leerPatente({ db, vehicleId, imei }),
          publicarAviso: (event) =>
            publishSafetyEvent({ topicName: config.SAFETY_EVENTS_TOPIC, event, logger }),
          esperar: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          ahora: () => Date.now(),
          logger,
        });

        message.ack();
        logger.info(
          {
            messageId: message.id,
            crashId: result.crashId,
            clasificacion: result.clasificacion,
            imei,
            latencyMs: Date.now() - start,
          },
          'choque procesado',
        );
      } catch (err) {
        // Aborta el ack — Pub/Sub reintenta. Tras N fallos va al DLQ y
        // dispara la métrica `crash_trace_persistence_failures`.
        logger.error(
          { err, messageId: message.id },
          'error persistiendo crash-trace, nack para reintento',
        );
        message.nack();
      }
    };

    crashSubscription.on('message', (m) => void crashHandler(m));
    crashSubscription.on('error', (err) => {
      logger.error({ err }, 'crash-trace subscription error');
    });
  } else {
    logger.warn('GCS_CRASH_TRACES_BUCKET no configurado — crash-trace consumer DESHABILITADO');
  }

  // -------------------------------------------------------------------------
  // Health probe HTTP
  // -------------------------------------------------------------------------

  const healthServer = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', service: 'telemetry-processor' }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  healthServer.listen(config.HEALTH_PORT, () => {
    logger.info({ port: config.HEALTH_PORT }, 'health probe listening');
  });

  // -------------------------------------------------------------------------
  // Graceful shutdown
  // -------------------------------------------------------------------------

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutdown requested');
    try {
      await subscription.close();
      logger.info('subscription closed');
    } catch (e) {
      logger.error({ err: e }, 'error closing subscription');
    }
    if (crashSubscription) {
      try {
        await crashSubscription.close();
        logger.info('crash-trace subscription closed');
      } catch (e) {
        logger.error({ err: e }, 'error closing crash-trace subscription');
      }
    }
    healthServer.close();
    try {
      await pool.end();
      logger.info('pg pool closed');
    } catch (e) {
      logger.error({ err: e }, 'error closing pg pool');
    }
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

/**
 * Reconstruye un `AvlPacket` desde el mensaje serializado: convierte
 * `timestampMs` (string en JSON) a BigInt para que `extractCrashTrace`
 * pueda compararlos numéricamente.
 *
 * IO entries con `value` como string se convierten a BigInt cuando
 * `byteSize === 8` (el gateway serializa BigInts como string para
 * preservar precisión).
 */
function deserializeAvlPacket(
  raw: import('zod').infer<typeof crashTraceMessageSchema.shape.packet>,
): AvlPacket {
  const records: AvlRecord[] = raw.records.map((r) => ({
    timestampMs: BigInt(r.timestampMs),
    priority: r.priority,
    gps: r.gps,
    io: {
      eventIoId: r.io.eventIoId,
      totalIo: r.io.totalIo,
      entries: r.io.entries.map((e) => ({
        id: e.id,
        // value: si es string + byteSize 8 → BigInt; si es string en otros tamaños
        // (no debería pasar) lo dejamos como número parseado defensivamente.
        value:
          typeof e.value === 'string'
            ? e.byteSize === 8
              ? BigInt(e.value)
              : Number(e.value)
            : e.value,
        byteSize: e.byteSize,
      })),
    },
  }));
  return {
    codecId: raw.codecId,
    recordCount: raw.recordCount,
    records,
  };
}

main().catch((err) => {
  const bootstrapLogger = createLogger({
    service: '@booster-ai/telemetry-processor',
    level: 'fatal',
  });
  bootstrapLogger.fatal({ err }, 'Fatal startup error');
  process.exit(1);
});
