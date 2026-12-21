-- Migration 0108 — descargas del informe de recorrido desde el panel.
-- .specs/informe-recorrido-descargable/spec.md (entrega 3, decisión D9,
-- aceptada por el PO el 2026-12-16).
--
-- El personal de Booster con el permiso `descargar_informe_recorrido`
-- (ADR-102) descarga desde «Flota» el informe de recorrido de un camión de
-- cualquier empresa. Cada descarga deja una fila: quién, de qué camión y
-- empresa, qué rango y con cuántos puntos. El api solo inserta; ninguna ruta
-- cambia ni borra filas.
--
-- Expand-only (ADR-066): una tabla nueva y dos índices. No toca datos
-- existentes y la revisión anterior del api no la lee.
-- Reverse manual en drizzle/down/0108_descargas_informe_recorrido.down.sql.

CREATE TABLE descargas_informe_recorrido (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id uuid NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  vehiculo_id uuid NOT NULL REFERENCES vehiculos(id) ON DELETE RESTRICT,
  empresa_id uuid NOT NULL REFERENCES empresas(id) ON DELETE RESTRICT,
  desde timestamptz NOT NULL,
  hasta timestamptz NOT NULL,
  puntos integer NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX idx_descargas_informe_recorrido_vehiculo
  ON descargas_informe_recorrido (vehiculo_id, creado_en);
--> statement-breakpoint

CREATE INDEX idx_descargas_informe_recorrido_creado
  ON descargas_informe_recorrido (creado_en);
