-- REVERSE-SQL MANUAL — 0094_analisis_combustible
-- Expand-only: tabla nueva y derivada. Bajarla pierde solo análisis que el
-- trabajo vuelve a calcular; ninguna otra tabla depende de ella.

DROP INDEX IF EXISTS idx_analisis_combustible_empresa;
DROP TABLE IF EXISTS analisis_combustible;
