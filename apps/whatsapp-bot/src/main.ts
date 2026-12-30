import { buildRedisTlsOptions, resolverAlmacenEfimero } from '@booster-ai/config';
import { createLogger, registrarErroresNoControlados } from '@booster-ai/logger';
import { TwilioWhatsAppClient } from '@booster-ai/whatsapp-client';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import Redis from 'ioredis';
import type { AlmacenBot } from './almacen/tipos.js';
import { AlmacenBotViaApi } from './almacen/via-api.js';
import { config } from './config.js';
import { ConversationStore } from './conversation/store.js';
import { healthRouter } from './routes/health.js';
import { createWebhookRoutes } from './routes/webhook.js';
import { ApiClient } from './services/api-client.js';

const logger = createLogger({
  service: config.SERVICE_NAME,
  version: config.SERVICE_VERSION,
  level: config.LOG_LEVEL,
  pretty: config.NODE_ENV === 'development',
});
// T10-16: fallas no controladas → fatal con stack → Error Reporting.
registrarErroresNoControlados(logger);

// Almacén del bot: sesiones de conversación + dedupe de webhooks de Twilio.
// `ALMACEN_EFIMERO` elige (.specs/retiro-memorystore): `postgres` = vía
// `POST /internal/almacen-bot` del api (que guarda en Cloud SQL; el bot no
// llega a la base), `redis` = Memorystore como antes.
//
// Redis: lazy connect no, pero con retryStrategy para que el startup no se
// caiga si Memorystore arranca lento. TLS: `buildRedisTlsOptions` pinnea la CA
// privada de Memorystore (REDIS_CA_CERT) sin rejectUnauthorized:false. Misma
// postura que apps/api. Ver packages/config/src/redis-tls.ts.
const backendAlmacen = resolverAlmacenEfimero(config);
let redis: Redis | null = null;
let almacen: AlmacenBot;
if (backendAlmacen === 'postgres') {
  almacen = new AlmacenBotViaApi({
    apiUrl: config.API_URL,
    audience: config.API_OIDC_AUDIENCE,
    logger,
  });
} else {
  const redisTls = buildRedisTlsOptions({
    tls: config.REDIS_TLS,
    caCert: config.REDIS_CA_CERT,
    requireCa: config.NODE_ENV === 'production',
  });
  redis = new Redis({
    ...(config.REDIS_HOST ? { host: config.REDIS_HOST } : {}),
    port: config.REDIS_PORT,
    ...(config.REDIS_PASSWORD ? { password: config.REDIS_PASSWORD } : {}),
    ...(redisTls ? { tls: redisTls } : {}),
    // Reintentar conexión con backoff exponencial — sin esto, una caída de Redis
    // tira el proceso entero.
    retryStrategy: (times) => Math.min(times * 200, 2000),
    maxRetriesPerRequest: 3,
    lazyConnect: false,
  });
  redis.on('error', (err) => {
    // Loggear pero no crashear — los handlers del bot manejan errores de Redis
    // localmente. Si Redis se cae, las conversaciones nuevas fallan pero el bot
    // sigue serving (puede responder con mensaje de error gracioso).
    logger.error({ err }, 'redis connection error');
  });
  redis.on('connect', () => logger.info('redis connected'));
  almacen = redis;
}
logger.info({ backend: backendAlmacen }, 'almacen-bot: backend elegido');

const whatsAppClient = new TwilioWhatsAppClient({
  accountSid: config.TWILIO_ACCOUNT_SID,
  authToken: config.TWILIO_AUTH_TOKEN,
  fromNumber: config.TWILIO_FROM_NUMBER,
  logger,
});

const apiClient = new ApiClient({
  apiUrl: config.API_URL,
  audience: config.API_OIDC_AUDIENCE,
  logger,
});

const store = new ConversationStore(almacen, config.CONVERSATION_TTL_MS, logger);

const app = new Hono();

// Request logging
app.use('*', async (c, next) => {
  const start = Date.now();
  await next();
  logger.info(
    {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      duration_ms: Date.now() - start,
    },
    'request',
  );
});

app.use('*', secureHeaders());

app.route('/', healthRouter);
app.route(
  '/',
  createWebhookRoutes({
    store,
    whatsAppClient,
    apiClient,
    redis: almacen,
    authToken: config.TWILIO_AUTH_TOKEN,
    webhookUrl: config.TWILIO_WEBHOOK_URL,
    statusWebhookUrl: config.TWILIO_STATUS_CALLBACK_URL,
    logger,
  }),
);

app.onError((err, c) => {
  logger.error({ err }, 'unhandled error');
  return c.json({ error: 'internal_server_error' }, 500);
});

app.notFound((c) => c.json({ error: 'not_found' }, 404));

const server = serve(
  {
    fetch: app.fetch,
    port: config.PORT,
  },
  (info) => {
    logger.info({ port: info.port, env: config.NODE_ENV }, 'booster-ai-whatsapp-bot listening');
  },
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    logger.info({ signal }, 'shutdown signal received');
    server.close(() => {
      // Cerrar Redis después del HTTP server para drenar requests in-flight.
      if (!redis) {
        process.exit(0);
      }
      redis.quit().finally(() => process.exit(0));
    });
  });
}
