-- REVERSE-SQL MANUAL — 0105_vehiculos_vin
-- Expand-only: columna nueva nula. Bajarla PIERDE los VIN guardados. Antes de
-- aplicarlo, respaldar `id` y `vin` de `vehiculos`. Nada más depende de ella.

DROP INDEX IF EXISTS uq_vehiculos_vin;
ALTER TABLE vehiculos DROP CONSTRAINT IF EXISTS chk_vehiculos_vin;
ALTER TABLE vehiculos DROP COLUMN IF EXISTS vin;
