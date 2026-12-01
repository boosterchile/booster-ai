-- Migration 0099 — la asignación sustituida.
-- Spec: .specs/asignacion-el-generador-elige/spec.md, frente 4 parte 1 (ADR-095 §4).
--
-- Cuando un transportista desiste, la carga vuelve a buscar transportista y
-- recibe otra asignación. La del que desistió queda en la tabla, cancelada y
-- marcada como sustituida.
--
--   * asignaciones.sustituida_en: cuándo dejó de ser la asignación del viaje.
--     NULL = es la asignación del viaje (vigente, entregada o cancelada por el
--     generador). Hoy todas las filas la tienen en NULL.
--   * uq_asignaciones_viaje_vigente: una sola asignación no sustituida por
--     viaje. Convive con el UNIQUE de viaje_id, que sigue hasta la parte 2.
--
-- Expand-only (ADR-066): una columna nullable y un índice parcial sobre una
-- tabla chica. Nada la escribe todavía. Una revisión previa del api no la lee:
-- el rollback de código es seguro.
-- Reverse manual en drizzle/down/0099_asignacion_sustituida.down.sql.

ALTER TABLE "asignaciones" ADD COLUMN IF NOT EXISTS "sustituida_en" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_asignaciones_viaje_vigente" ON "asignaciones" ("viaje_id") WHERE "sustituida_en" IS NULL;
