-- Migration 0105 — rol del personal de Booster.
-- ADR-102 y .specs/roles-personal-booster/spec.md (decisiones D3 y D4,
-- aceptadas por el PO el 2026-12-16).
--
-- El personal de Booster pasa a tener un rol: `administrador` u `operaciones`.
-- Quién es del personal lo sigue diciendo `usuarios.es_admin_plataforma`
-- (ADR-028); el rol decide las acciones reservadas a parte del personal.
--
--   1. Tipo `rol_personal_booster`.
--   2. `usuarios.rol_personal_booster`: NULL en toda cuenta que no es del
--      personal. Una cuenta marcada sin rol entra al panel como `operaciones`.
--   3. `confirmaciones_acceso_booster.rol`: el rol que la cuenta recibe al
--      confirmar con su código. NULL otorga `operaciones`.
--   4. `invitaciones_correo_cuenta.rol`: el rol con que nace la cuenta de una
--      invitación del personal. NULL otorga `operaciones`.
--      El api de esta migración lee las dos columnas y todavía no las escribe:
--      el alta y la invitación con rol llegan en la entrega 2 de la spec.
--   5. Las cuentas que hoy son del personal quedan como `administrador`: nadie
--      pierde lo que hoy puede hacer (D3).
--
-- TOCA DATOS: el paso 5 es un UPDATE de usuarios.rol_personal_booster.
-- Necesita el visto del PO en el PR (CLAUDE.md). Solo escribe donde el rol es
-- NULL: repetir la sentencia no cambia nada más.
--
-- Expand-only (ADR-066): un tipo y tres columnas que admiten NULL, sin valor
-- por defecto. La revisión anterior del api no las lee. No se agrega una
-- restricción que ate la marca al rol: esa revisión marca cuentas sin
-- escribirles rol.
-- Reverse manual en drizzle/down/0105_rol_personal_booster.down.sql.

CREATE TYPE rol_personal_booster AS ENUM ('administrador', 'operaciones');
--> statement-breakpoint

ALTER TABLE usuarios ADD COLUMN rol_personal_booster rol_personal_booster;
--> statement-breakpoint

ALTER TABLE confirmaciones_acceso_booster ADD COLUMN rol rol_personal_booster;
--> statement-breakpoint

ALTER TABLE invitaciones_correo_cuenta ADD COLUMN rol rol_personal_booster;
--> statement-breakpoint

UPDATE usuarios
   SET rol_personal_booster = 'administrador'
 WHERE es_admin_plataforma = true
   AND rol_personal_booster IS NULL;
