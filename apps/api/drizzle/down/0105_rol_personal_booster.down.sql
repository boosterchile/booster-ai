-- REVERSE-SQL MANUAL — 0105_rol_personal_booster
-- Quita las tres columnas y el tipo. PIERDE el rol de cada persona del
-- personal, el de los códigos de confirmación pendientes y el de las
-- invitaciones pendientes. Quién es del personal no se pierde: lo dice
-- usuarios.es_admin_plataforma, que esta reversa no toca.
-- Aplicarla solo con el api en una revisión que no lea estas columnas.

ALTER TABLE invitaciones_correo_cuenta DROP COLUMN IF EXISTS rol;
ALTER TABLE confirmaciones_acceso_booster DROP COLUMN IF EXISTS rol;
ALTER TABLE usuarios DROP COLUMN IF EXISTS rol_personal_booster;
DROP TYPE IF EXISTS rol_personal_booster;
