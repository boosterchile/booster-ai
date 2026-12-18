-- Migration 0107 — VIN de siete camiones de la flota.
-- .specs/vin-ficha-camion/spec.md §10 (pedida por el PO el 2026-12-18).
--
-- TOCA DATOS: siete UPDATE de vehiculos.vin, uno por patente. Necesita el
-- visto del PO en el PR (CLAUDE.md). Los VIN los pasó el PO.
--
-- Cada sentencia escribe solo si la fila no tiene VIN y si ese VIN no está
-- en otra fila: no pisa un VIN cargado a mano, no choca con
-- `uq_vehiculos_vin` y repetirla no cambia nada. Donde la patente no existe
-- no hace nada.
--
-- No cambia el esquema. Reverse manual en
-- drizzle/down/0107_vehiculos_vin_flota.down.sql.

UPDATE vehiculos
   SET vin = '1M1AN4HYXNM003236', actualizado_en = now()
 WHERE patente = 'RCPC20'
   AND vin IS NULL
   AND NOT EXISTS (SELECT 1 FROM vehiculos otro WHERE otro.vin = '1M1AN4HYXNM003236');
--> statement-breakpoint

UPDATE vehiculos
   SET vin = '1M1AW07Y4HM081099', actualizado_en = now()
 WHERE patente = 'JLKT54'
   AND vin IS NULL
   AND NOT EXISTS (SELECT 1 FROM vehiculos otro WHERE otro.vin = '1M1AW07Y4HM081099');
--> statement-breakpoint

UPDATE vehiculos
   SET vin = '9BSR6X200K3941966', actualizado_en = now()
 WHERE patente = 'KZXB64'
   AND vin IS NULL
   AND NOT EXISTS (SELECT 1 FROM vehiculos otro WHERE otro.vin = '9BSR6X200K3941966');
--> statement-breakpoint

UPDATE vehiculos
   SET vin = '9BSR6X200K3942041', actualizado_en = now()
 WHERE patente = 'KZBB26'
   AND vin IS NULL
   AND NOT EXISTS (SELECT 1 FROM vehiculos otro WHERE otro.vin = '9BSR6X200K3942041');
--> statement-breakpoint

UPDATE vehiculos
   SET vin = '9BSR6X200M3983906', actualizado_en = now()
 WHERE patente = 'PLFL57'
   AND vin IS NULL
   AND NOT EXISTS (SELECT 1 FROM vehiculos otro WHERE otro.vin = '9BSR6X200M3983906');
--> statement-breakpoint

UPDATE vehiculos
   SET vin = '9BSR6X200S4103962', actualizado_en = now()
 WHERE patente = 'VFZH68'
   AND vin IS NULL
   AND NOT EXISTS (SELECT 1 FROM vehiculos otro WHERE otro.vin = '9BSR6X200S4103962');
--> statement-breakpoint

UPDATE vehiculos
   SET vin = '1M1AW07Y0HM084792', actualizado_en = now()
 WHERE patente = 'JWTH77'
   AND vin IS NULL
   AND NOT EXISTS (SELECT 1 FROM vehiculos otro WHERE otro.vin = '1M1AW07Y0HM084792');
