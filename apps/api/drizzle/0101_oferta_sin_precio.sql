-- Migration 0101 — la oferta puede nacer sin precio.
-- Spec: .specs/asignacion-el-generador-elige/spec.md, frente 6 (ADR-095 §3).
--
-- En la forma «Pido ofertas» el generador publica la carga sin precio y cada
-- transportista invitado propone el suyo al postular. La invitación nace con
-- ofertas.precio_propuesto_clp en NULL y lo recibe cuando el transportista
-- postula. El campo sigue significando «lo que recibe el transportista».
--
-- Expand-only (ADR-066): solo relaja una restricción, no toca filas. Ninguna
-- oferta queda en NULL mientras «Pido ofertas» esté apagada. Una revisión
-- previa del api nunca escribe NULL y, apagada la forma, tampoco lo lee: el
-- rollback de código es seguro.
-- Reverse manual en drizzle/down/0101_oferta_sin_precio.down.sql.

ALTER TABLE "ofertas" ALTER COLUMN "precio_propuesto_clp" DROP NOT NULL;
