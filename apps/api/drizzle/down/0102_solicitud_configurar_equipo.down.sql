-- Reverso MANUAL de 0102 (el migrator es forward-only, ADR-066).
--
-- Solo es seguro mientras ninguna solicitud use el tipo nuevo. Comprobar antes:
--   SELECT count(*) FROM solicitudes_booster
--   WHERE tipo = 'configurar_equipo_combustible';   -- debe ser 0

ALTER TABLE "solicitudes_booster" DROP CONSTRAINT IF EXISTS "chk_solicitudes_booster_tipo";
ALTER TABLE "solicitudes_booster" ADD CONSTRAINT "chk_solicitudes_booster_tipo"
  CHECK (tipo IN ('configurar_fuente_combustible'));
