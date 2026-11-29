-- Migration 0094 — analisis_combustible: el análisis de combustible guardado.
-- Spec: .specs/desviacion-combustible-confiable/plan.md (entrega 3a).
--
-- Un trabajo programado calcula, camión por camión, el análisis de los últimos
-- 30 días (packages/fuel-deviation) y lo guarda acá. Booster Fleet y el panel
-- de Booster leen el resultado en vez de leer 30 días de telemetría al abrir
-- la pantalla. Una fila por vehículo; cada cálculo la reemplaza.
-- `resultado` se valida con Zod (analisisCombustibleSchema) al escribir y al
-- leer; si `version_metodo` no coincide con la del api, se trata como ausente.
--
-- Expand-only (ADR-066): tabla nueva, ninguna existente cambia.
-- Reverse manual en drizzle/down/0094_analisis_combustible.down.sql.

CREATE TABLE IF NOT EXISTS analisis_combustible (
  vehiculo_id uuid PRIMARY KEY REFERENCES vehiculos(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  version_metodo integer NOT NULL,
  calculado_en timestamp with time zone NOT NULL,
  desde timestamp with time zone NOT NULL,
  hasta timestamp with time zone NOT NULL,
  resultado jsonb NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_analisis_combustible_empresa
  ON analisis_combustible (empresa_id);
--> statement-breakpoint

COMMENT ON TABLE analisis_combustible IS
  'Análisis de combustible de los últimos 30 días por vehículo (packages/fuel-deviation), calculado por /admin/jobs/analizar-combustible. Se recalcula entero; no es fuente de verdad: se puede borrar y volver a calcular.';
