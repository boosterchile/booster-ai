-- Migration 0109 — mantenciones por horas de motor.
-- .specs/aprovechar-teltonika/spec.md (entrega 4, decisión D3, aceptada por
-- el PO el 2026-12-22).
--
-- `horas_motor_objetivo` son las horas de motor desde que se programa la
-- mantención. `segundos_motor` es lo ya contado desde la telemetría y
-- `motor_contado_hasta`, hasta cuándo (NULL: desde `creado_en`). Los suma el
-- trabajo horario de análisis; el panel agrega en vivo lo que falta.
--
-- Expand-only (ADR-066): tres columnas nuevas, nullable o con default. No toca
-- datos existentes y la revisión anterior del api no las lee.
-- Reverse manual en drizzle/down/0109_mantenciones_horas_motor.down.sql.

ALTER TABLE mantenciones_vehiculo
  ADD COLUMN horas_motor_objetivo integer,
  ADD COLUMN segundos_motor integer NOT NULL DEFAULT 0,
  ADD COLUMN motor_contado_hasta timestamptz;
--> statement-breakpoint

ALTER TABLE mantenciones_vehiculo
  ADD CONSTRAINT ck_mantenciones_horas_motor_objetivo
  CHECK (horas_motor_objetivo IS NULL OR horas_motor_objetivo >= 1);
