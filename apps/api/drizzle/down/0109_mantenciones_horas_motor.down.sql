-- Reverse manual de 0109_mantenciones_horas_motor.sql (último recurso, ADR-066).
-- Borra las horas de motor objetivo y lo contado de cada mantención.
ALTER TABLE mantenciones_vehiculo
  DROP CONSTRAINT IF EXISTS ck_mantenciones_horas_motor_objetivo,
  DROP COLUMN IF EXISTS motor_contado_hasta,
  DROP COLUMN IF EXISTS segundos_motor,
  DROP COLUMN IF EXISTS horas_motor_objetivo;
