-- REVERSE-SQL MANUAL — 0108_descargas_informe_recorrido
-- Expand-only: tabla nueva. Bajarla PIERDE el registro de quién descargó el
-- informe de recorrido de cada camión desde el panel; no se puede volver a
-- calcular. Antes de aplicarlo, respaldar la tabla. Ninguna otra tabla
-- depende de ella.

DROP INDEX IF EXISTS idx_descargas_informe_recorrido_creado;
DROP INDEX IF EXISTS idx_descargas_informe_recorrido_vehiculo;
DROP TABLE IF EXISTS descargas_informe_recorrido;
