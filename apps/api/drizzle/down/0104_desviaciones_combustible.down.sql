-- REVERSE-SQL MANUAL — 0104_desviaciones_combustible
-- Expand-only: tabla nueva. Bajarla PIERDE las desviaciones guardadas y sus
-- resoluciones: las de más de 30 días no se pueden volver a calcular. Antes de
-- aplicarlo, respaldar la tabla. Ninguna otra tabla depende de ella.

DROP INDEX IF EXISTS idx_desviaciones_combustible_empresa;
DROP INDEX IF EXISTS uq_desviaciones_combustible_vehiculo_inicio;
DROP TABLE IF EXISTS desviaciones_combustible;
