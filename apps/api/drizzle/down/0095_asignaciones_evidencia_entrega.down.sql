-- REVERSE-SQL MANUAL — 0095_asignaciones_evidencia_entrega
-- Expand-only: seis columnas nuevas en asignaciones. Bajarlas pierde la
-- evidencia de posición y el nombre de quien recibió de las entregas ya
-- confirmadas; los certificados ya emitidos no cambian.

ALTER TABLE asignaciones
  DROP CONSTRAINT IF EXISTS ck_asignaciones_entrega_posicion_estado;

ALTER TABLE asignaciones
  DROP COLUMN IF EXISTS entrega_posicion_estado,
  DROP COLUMN IF EXISTS entrega_distancia_m,
  DROP COLUMN IF EXISTS entrega_latitud,
  DROP COLUMN IF EXISTS entrega_longitud,
  DROP COLUMN IF EXISTS entrega_posicion_fuente,
  DROP COLUMN IF EXISTS entrega_receptor_nombre;
