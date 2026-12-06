-- Migration 0104 — desviaciones_combustible: las desviaciones guardadas.
-- Spec: .specs/informe-combustible-descargable/spec.md (entrega 2; D2 y D3
-- aceptadas por el PO el 2026-12-03).
--
-- El análisis de combustible se recalcula cada hora sobre 30 días y se
-- sobrescribe: una desviación del día 31 dejaba de existir. El trabajo guarda
-- acá cada desviación la primera vez que la encuentra (única por vehículo e
-- inicio), con la evidencia de su informe: nivel del día, recorrido, cronología
-- y comprobaciones. La refresca hasta que queda confirmada con la evidencia
-- completa (`congelada_en`) o sale de la ventana; después no cambia.
-- `datos` y `evidencia` se validan con Zod al escribir y al leer.
-- La resolución (`resolucion`, `causa`, `resuelta_en`, `resuelta_por`) la
-- escribe Booster (D2); la ruta llega en la entrega 3.
--
-- Expand-only (ADR-066): tabla nueva, ninguna existente cambia.
-- Reverse manual en drizzle/down/0104_desviaciones_combustible.down.sql.

CREATE TABLE IF NOT EXISTS desviaciones_combustible (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehiculo_id uuid NOT NULL REFERENCES vehiculos(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  inicio timestamp with time zone NOT NULL,
  fin timestamp with time zone NOT NULL,
  estado text NOT NULL,
  datos jsonb NOT NULL,
  evidencia jsonb NOT NULL,
  creada_en timestamp with time zone NOT NULL DEFAULT now(),
  actualizada_en timestamp with time zone NOT NULL DEFAULT now(),
  congelada_en timestamp with time zone,
  resolucion text,
  causa text,
  resuelta_en timestamp with time zone,
  resuelta_por uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  CONSTRAINT chk_desviaciones_combustible_estado
    CHECK (estado IN ('confirmada', 'sin_confirmar', 'descartada')),
  CONSTRAINT chk_desviaciones_combustible_resolucion
    CHECK (
      (resolucion IS NULL AND causa IS NULL AND resuelta_en IS NULL)
      OR (resolucion IN ('confirmada', 'explicada') AND causa IS NOT NULL AND resuelta_en IS NOT NULL)
    )
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_desviaciones_combustible_vehiculo_inicio
  ON desviaciones_combustible (vehiculo_id, inicio);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_desviaciones_combustible_empresa
  ON desviaciones_combustible (empresa_id);
--> statement-breakpoint

COMMENT ON TABLE desviaciones_combustible IS
  'Desviaciones de combustible guardadas con la evidencia de su informe (.specs/informe-combustible-descargable). Las crea /admin/jobs/analizar-combustible; a diferencia de analisis_combustible, no se puede volver a calcular cuando la telemetría sale de la ventana de 30 días.';
