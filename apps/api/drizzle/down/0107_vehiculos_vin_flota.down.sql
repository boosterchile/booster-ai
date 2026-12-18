-- REVERSE-SQL MANUAL — 0107_vehiculos_vin_flota
-- Borra el VIN de las siete patentes, solo donde sigue siendo el de esta
-- carga. Un VIN distinto escrito después en esas patentes no se toca.

UPDATE vehiculos SET vin = NULL, actualizado_en = now() WHERE patente = 'RCPC20' AND vin = '1M1AN4HYXNM003236';
UPDATE vehiculos SET vin = NULL, actualizado_en = now() WHERE patente = 'JLKT54' AND vin = '1M1AW07Y4HM081099';
UPDATE vehiculos SET vin = NULL, actualizado_en = now() WHERE patente = 'KZXB64' AND vin = '9BSR6X200K3941966';
UPDATE vehiculos SET vin = NULL, actualizado_en = now() WHERE patente = 'KZBB26' AND vin = '9BSR6X200K3942041';
UPDATE vehiculos SET vin = NULL, actualizado_en = now() WHERE patente = 'PLFL57' AND vin = '9BSR6X200M3983906';
UPDATE vehiculos SET vin = NULL, actualizado_en = now() WHERE patente = 'VFZH68' AND vin = '9BSR6X200S4103962';
UPDATE vehiculos SET vin = NULL, actualizado_en = now() WHERE patente = 'JWTH77' AND vin = '1M1AW07Y0HM084792';
