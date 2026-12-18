-- Migration 0106 — vehiculos.vin: el VIN en la ficha del camión.
-- Spec: .specs/vin-ficha-camion/spec.md (entrega 1; D1 a D5 aceptadas por el
-- PO el 2026-12-16).
--
-- `vin` es nula: ningún vehículo existente la tiene y no es obligatoria (D3).
-- El CHECK repite la forma que valida `vinSchema` (17 caracteres, letras y
-- dígitos, sin I, O ni Q); la ruta guarda el VIN ya normalizado a mayúsculas.
-- El índice único parcial impide el mismo VIN en dos vehículos de cualquier
-- empresa (D2) y deja convivir a todos los que no lo tienen.
--
-- Expand-only (ADR-066): columna nueva nula, ningún dato existente cambia.
-- Reverse manual en drizzle/down/0106_vehiculos_vin.down.sql.

ALTER TABLE vehiculos ADD COLUMN IF NOT EXISTS vin varchar(17);
--> statement-breakpoint
ALTER TABLE vehiculos ADD CONSTRAINT chk_vehiculos_vin
  CHECK (vin IS NULL OR vin ~ '^[A-HJ-NPR-Z0-9]{17}$');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_vehiculos_vin ON vehiculos (vin) WHERE vin IS NOT NULL;
