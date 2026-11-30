-- Migration 0096 — mensajes_cortos_viaje: mensajes cortos hacia quien conduce.
-- Spec: .specs/mensajes-cortos-conductor/spec.md (rediseño, frente 3;
-- decisiones del PO del 2026-11-30).
--
-- Quien genera la carga y quien la recibe (enlace público, sin cuenta) eligen
-- una frase de una lista cerrada; Booster se la lee por audio al conductor.
-- La fila guarda el código, no el texto: no hay texto libre que guardar.
-- `enviado_por` es NULL para quien recibe, que no tiene usuario.
--
-- Expand-only (ADR-066): tabla nueva, ninguna existente cambia. Una revisión
-- previa del api la ignora.
-- Reverse manual en drizzle/down/0096_mensajes_cortos_viaje.down.sql.

CREATE TABLE IF NOT EXISTS mensajes_cortos_viaje (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asignacion_id uuid NOT NULL REFERENCES asignaciones(id) ON DELETE RESTRICT,
  remitente varchar(20) NOT NULL,
  codigo varchar(40) NOT NULL,
  hora varchar(5),
  enviado_por uuid REFERENCES usuarios(id) ON DELETE RESTRICT,
  creado_en timestamp with time zone NOT NULL DEFAULT now(),
  leido_en timestamp with time zone,
  CONSTRAINT chk_mensajes_cortos_remitente
    CHECK (remitente IN ('generador', 'destinatario')),
  CONSTRAINT chk_mensajes_cortos_hora
    CHECK (hora IS NULL OR hora ~ '^[0-2][0-9]:[0-5][0-9]$')
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_mensajes_cortos_asignacion_fecha
  ON mensajes_cortos_viaje (asignacion_id, creado_en DESC);
--> statement-breakpoint

COMMENT ON TABLE mensajes_cortos_viaje IS
  'Mensajes cortos predefinidos hacia quien conduce un viaje, del generador o de quien recibe. Guarda el código del catálogo (shared-schemas), nunca texto libre. leido_en = cuándo el teléfono del conductor lo leyó.';
