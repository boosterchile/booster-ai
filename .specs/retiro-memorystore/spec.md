# Retiro de Memorystore Redis (booster-ai-redis)

Estado: propuesta (PR en borrador, sin fusionar). Pedido del PO el 2026-12-30.

## Problema

Memorystore `booster-ai-redis` (BASIC 1 GB, `booster-ai-494222`) cuesta ~USD 50/mes
(~CLP 50.000) y guarda solo datos efímeros: contadores de límites de intentos,
tickets del SSE, dedupe y cachés. Cloud SQL (1 vCPU / 6 GB) ya está pagado y
puede guardar lo mismo sin costo extra. Redis no puede pasar a memoria local:
el api escala hasta 20 instancias y los límites de seguridad deben ser
compartidos entre ellas.

## Inventario de usos y reemplazo

| # | Dónde | Qué guarda (clave) | Comandos | Reemplazo | Si falla |
|---|---|---|---|---|---|
| 1 | `middleware/rate-limit-signup.ts` (signup, `onboarding-admin`, `auth/activar`, invitar cuenta) | `rl:<prefijo>:<ip>` | INCR + EXPIRE NX | Postgres, upsert atómico | 503 (cerrado) |
| 2 | `middleware/rate-limit-pin.ts` (driver-activate, login-rut, restablecer clave, código nuevo) | `rl:<prefijo>:<rut>`, `…:ip:<ip>` | INCR + EXPIRE NX, DEL | Postgres | 503 (cerrado) |
| 3 | `middleware/rate-limit-public-tracking.ts` | `rl:public-tracking:<ip>` | INCR + EXPIRE NX | Postgres | 503 (cerrado) |
| 4 | `middleware/rate-limit-transport-documents.ts` | `rl:transport-docs:<uid>` | INCR + EXPIRE NX | Postgres | 503 (cerrado) |
| 5 | `middleware/rate-limit-impersonate.ts` | `rl:impersonate:<uid>` | INCR + EXPIRE NX | Postgres | 503 (cerrado) |
| 6 | `services/sse-ticket.ts` (chat SSE) | `sse-ticket:<hex>` 60 s | SET EX, GETDEL | Postgres (`DELETE … RETURNING`, un solo uso) | 401 / 503 (cerrado) |
| 7 | `services/dispatch-safety-notification.ts` | `safety:dedupe:<imei>:<tipo>` 600 s | SET NX EX | Postgres (`ON CONFLICT … WHERE vencida`) | error → Pub/Sub reintenta |
| 8 | `services/cache-combustible-flota.ts` (Booster Fleet) | `fleet:combustible:v2:*` 24 h | GET, SET EX | Postgres (caché compartida; en memoria no: valores grandes y lectura de varios segundos) | lee de la base |
| 9 | `services/observability/cache.ts` | `obs:*` | GET, SET EX, DEL | Postgres (evita repetir consultas BigQuery por instancia) | consulta directa |
| 10 | whatsapp-bot `conversation/store.ts` | `bot:session:<tel>` 30 min | GET, SET EX, DEL | Postgres vía `POST /internal/almacen-bot` del api (el bot no llega a Cloud SQL) | mensaje de error al usuario |
| 11 | whatsapp-bot `routes/webhook.ts` | `bot:dedup:<MessageSid>` 1 h | SET NX EX | ídem | procesa igual (abierto, como hoy) |

No usan Redis en código: telemetry-processor, telemetry-tcp-gateway (límite en
memoria por pod, a propósito), matching-engine, document-service,
notification-service. telemetry-processor solo recibe `REDIS_*` por env.

## Diseño

- `ClienteKv` (`apps/api/src/services/almacen-efimero/tipos.ts`): el subconjunto
  de ioredis que se usa, con la misma forma. `ioredis` y
  `AlmacenEfimeroPostgres` son intercambiables; la lógica de los middlewares y
  sus tests no cambian.
- Tabla `almacen_efimero (clave text PK, valor text, expira_en timestamptz)`,
  UNLOGGED (migración 0110, expand-only). Misma durabilidad que el Redis BASIC.
- Una sentencia por comando, atómica; hora de la base (`now()`). INCR + EXPIRE
  NX se funde en un upsert. Claves > 400 bytes → SHA-256.
- Limpieza de vencidas cada 5 min (DELETE por tandas de 5.000), no bloqueante.
- `ALMACEN_EFIMERO=redis|postgres`. Sin valor: `redis` si hay `REDIS_HOST`,
  si no `postgres`. `REDIS_HOST` pasa a opcional.

## Criterios de aceptación

1. Dado `ALMACEN_EFIMERO=postgres`, cuando llegan 6 signup desde una IP por dos
   instancias, entonces el 6.º es 429 — `test/integration/almacen-efimero.integration.test.ts`.
2. Dado 20 incrementos simultáneos, entonces el contador queda en 20 — ídem.
3. Dado 10 `SET NX` simultáneos de la misma clave, entonces solo uno es `OK` — ídem.
4. Dado un ticket SSE consumido dos veces a la vez, entonces solo uno vale — ídem.
5. Dado Postgres caído, cuando llega una request con límite, entonces 503 + `Retry-After: 30` — ídem y `postgres.test.ts`.
6. Dado el bot con `postgres`, cuando pide una clave que no es `bot:`, entonces 400 — `routes/internal-almacen-bot.test.ts`.
7. Dado `ALMACEN_EFIMERO=redis` (default de la fase 1), entonces el comportamiento es el de hoy — suites existentes de middlewares, sse-ticket, safety, bot.

## Carga en Cloud SQL (1 vCPU / 6 GB)

Por request con límite: 1–2 upserts de una fila por PK (~0,1–0,3 ms de CPU).
Ticket SSE: 2 sentencias por apertura de chat. Bot: 2–4 llamadas por mensaje.
A 10 operaciones/s (muy por encima del tráfico precomercial) es < 1 % de la
vCPU. Sin conexiones nuevas: usa el pool del api. UNLOGGED: sin WAL. Tamaño:
kilobytes, salvo la caché de combustible (un JSON por flota, ≤ 24 h).

## Plan de despliegue

El api tiene el tráfico fijado por revisión (`traffic_managed_externally`): un
apply crea una revisión con 0 % y la que sirve no cambia hasta el próximo
release. Los demás servicios pasan a la revisión nueva en el apply. Por eso
son tres PR y el orden importa.

1. **Fase 1 (código, este PR)**: `ClienteKv`, adaptador Postgres, migración
   0110, ruta interna del bot y variable `almacen_efimero` (default `redis`:
   nada cambia). Merge → release (la migración crea la tabla al arrancar).
2. **Cambio de backend**: `almacen_efimero = "postgres"` + apply. El bot pasa
   en el acto (sus datos van al api, que guarda donde esté su backend). El api
   pasa con el release siguiente. Validar 24–48 h (ver Verificación).
3. **Fase 2 (desconectar)**: saca `REDIS_*` y el mount `REDIS_PASSWORD` de
   todos los servicios; `ALMACEN_EFIMERO = "postgres"` fijo. Merge → apply →
   release (la revisión del api que sirve queda sin Redis). Memorystore sigue
   vivo: si algo falla, se vuelve atrás sin recrearlo.
4. **Fase 3 (borrar)**: borra `google_redis_instance.main`, la versión del
   secret `redis-auth`, outputs y variables. Solo con la revisión del api que
   sirve ya sin `REDIS_PASSWORD`: si no, sus arranques en frío fallarían al no
   encontrar la versión del secret. Merge → apply. Desde acá corre el ahorro.

Durante el canary del release que cambia el backend del api (paso 2), las dos
revisiones sirven a la vez con almacenes distintos: los límites quedan
partidos (hasta ~2× de intentos por ≤ 30 min) y un ticket SSE emitido en una
revisión no sirve en la otra (el chat cae al polling y reintenta). Para
evitarlo, ese release puede promoverse directo al 100 %.

## Rollback

- Paso 2: `almacen_efimero = "redis"` + apply (y release para el api). Los
  contadores parten en cero, como tras un reinicio de Redis.
- Fase 2: revertir el PR + apply + release.
- Fase 3: revertir el PR + apply recrea Memorystore (instancia nueva, ~10 min;
  host, CA y auth string se derivan solos) + fase 2 revertida.
- La tabla `almacen_efimero` puede quedarse: vacía no molesta.

## Fuera de alcance

- telemetry-processor: código intacto (no usa Redis). Fase 1 no lo toca. La
  fase 2 le saca `REDIS_*` del env, lo que rota su revisión una vez, igual que
  cada release; Pub/Sub (StreamingPull) reentrega lo no confirmado, sin
  pérdida. Conviene hacer ese apply en horario de poco tráfico y mirar
  `telemetry_consumer_stalled_p1`.
- Cloud SQL tier, GKE, LB.
- `iam.tf` (permiso `redis.instances.getAuthString` del rol de drift) y el
  contenedor del secret `redis-auth` en `security.tf`: archivos protegidos,
  queda como seguimiento con visto del PO.

## Verificación en prod (fase 1, tras el apply)

- Log `almacen-efimero: backend elegido` con `backend=postgres` en api y bot.
- `SELECT count(*), count(*) FILTER (WHERE expira_en <= now()) FROM almacen_efimero;`
  (`scripts/db/agent-query.sh`).
- Login con RUT, abrir un chat (SSE), seguimiento público, un mensaje al bot.
- Sin alzas de 503 ni de latencia del api en el SLO.
