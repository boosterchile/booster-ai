import { z } from 'zod';
import { booleanFlag } from '../booleanFlag.js';

export const redisEnvSchema = z.object({
  // Opcional desde el retiro de Memorystore (.specs/retiro-memorystore): sin
  // REDIS_HOST el almacén efímero va a Postgres. Vacío sigue siendo inválido.
  REDIS_HOST: z.string().min(1).optional(),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional(),
  // booleanFlag (NO z.coerce.boolean): "false" debe parsear false —
  // auditoría 2026-06-09; mismo footgun corregido en apps/api 2026-05-13.
  REDIS_TLS: booleanFlag(false),
  // PEM del server CA de Memorystore (transitEncryptionMode SERVER_AUTHENTICATION).
  // El cert lo firma una CA privada por-instancia que NO está en el bundle público
  // del sistema; sin pinnearla, ioredis falla con UNABLE_TO_VERIFY_LEAF_SIGNATURE.
  // Opcional: dev local corre sin TLS. Ver apps/api/src/lib/redis-tls.ts.
  REDIS_CA_CERT: z.string().optional(),
});

export type RedisEnv = z.infer<typeof redisEnvSchema>;

/**
 * Backend del almacén efímero (límites de intentos, tickets SSE, dedupe,
 * cachés, sesiones del bot). `redis` = Memorystore; `postgres` = tabla
 * `almacen_efimero` en Cloud SQL (en el bot: vía el api). Sin valor, se elige
 * `redis` si hay REDIS_HOST y `postgres` si no. Spec .specs/retiro-memorystore.
 */
export const almacenEfimeroEnvSchema = z.object({
  ALMACEN_EFIMERO: z.enum(['redis', 'postgres']).optional(),
});

export type BackendAlmacenEfimero = 'redis' | 'postgres';

/**
 * Decide el backend. Lanza si se pide `redis` sin REDIS_HOST, para que el
 * servicio no arranque a medias (fail-fast, como el resto de la config).
 */
export function resolverAlmacenEfimero(env: {
  ALMACEN_EFIMERO?: BackendAlmacenEfimero | undefined;
  REDIS_HOST?: string | undefined;
}): BackendAlmacenEfimero {
  const backend = env.ALMACEN_EFIMERO ?? (env.REDIS_HOST ? 'redis' : 'postgres');
  if (backend === 'redis' && !env.REDIS_HOST) {
    throw new Error('ALMACEN_EFIMERO=redis requiere REDIS_HOST');
  }
  return backend;
}
