-- REVERSE-SQL MANUAL — 0096_mensajes_cortos_viaje
-- Expand-only: una tabla nueva. Bajarla pierde los mensajes cortos enviados;
-- ninguna otra tabla depende de ella.

DROP INDEX IF EXISTS idx_mensajes_cortos_asignacion_fecha;

DROP TABLE IF EXISTS mensajes_cortos_viaje;
