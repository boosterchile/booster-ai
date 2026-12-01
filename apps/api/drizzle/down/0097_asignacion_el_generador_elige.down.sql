-- REVERSE-SQL MANUAL — 0097_asignacion_el_generador_elige
-- Expand-only. Bajarla pierde las formas de asignar guardadas en las cargas,
-- las suspensiones y los desistimientos registrados. Antes de aplicarla,
-- ninguna carga puede estar en 'esperando_eleccion' ni ninguna oferta en
-- 'postulada', 'elegida' o 'retirada'.
--
-- Los valores agregados a estado_viaje y estado_oferta NO se quitan: Postgres
-- no permite sacar un valor de un enum. Quedan sin uso.

DROP INDEX IF EXISTS idx_desistimientos_empresa_fecha;
DROP INDEX IF EXISTS uq_desistimientos_asignacion;
DROP TABLE IF EXISTS desistimientos_transportista;

ALTER TABLE empresas DROP COLUMN IF EXISTS spot_suspendida_hasta;

ALTER TABLE viajes
  DROP CONSTRAINT IF EXISTS chk_viajes_precio_maximo,
  DROP CONSTRAINT IF EXISTS chk_viajes_invitados_max,
  DROP CONSTRAINT IF EXISTS chk_viajes_forma_si_no_acepta,
  DROP CONSTRAINT IF EXISTS chk_viajes_forma_asignacion;

ALTER TABLE viajes
  DROP COLUMN IF EXISTS forma_si_no_acepta,
  DROP COLUMN IF EXISTS transportista_invitado_empresa_id,
  DROP COLUMN IF EXISTS precio_maximo_clp,
  DROP COLUMN IF EXISTS invitados_max,
  DROP COLUMN IF EXISTS plazo_eleccion_hasta,
  DROP COLUMN IF EXISTS forma_asignacion;
