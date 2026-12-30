-- Migration 0110 — almacén efímero en Postgres (retiro de Memorystore Redis).
-- .specs/retiro-memorystore/spec.md
--
-- Reemplaza a Memorystore (booster-ai-redis, BASIC 1 GB) para lo que el api y
-- el bot de WhatsApp guardaban ahí: contadores de límites de intentos
-- (compartidos entre instancias de Cloud Run), tickets de un solo uso del SSE,
-- dedupe de eventos de seguridad y de webhooks de Twilio, sesiones del bot y
-- cachés. Lo usa `src/services/almacen-efimero/postgres.ts` solo cuando
-- `ALMACEN_EFIMERO=postgres`; con `redis` la tabla queda vacía.
--
-- UNLOGGED a propósito: no escribe WAL (menos carga sobre la instancia de
-- 1 vCPU) y tras una caída Postgres la vacía. Es la misma durabilidad del
-- Redis BASIC, que no persistía: nada de lo guardado acá hay que recuperar.
-- Sin datos de tenant (claves técnicas: prefijo:ip, prefijo:rut, ticket), igual que en Redis.
--
-- Expand-only (ADR-066): tabla nueva, la revisión anterior del api no la lee.
-- Reverse manual en drizzle/down/0110_almacen_efimero.down.sql.

CREATE UNLOGGED TABLE IF NOT EXISTS almacen_efimero (
  clave text PRIMARY KEY,
  valor text NOT NULL,
  expira_en timestamptz
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_almacen_efimero_expira_en
  ON almacen_efimero (expira_en)
  WHERE expira_en IS NOT NULL;
