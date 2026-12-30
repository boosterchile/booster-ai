-- =============================================================================
-- REVERSE-SQL MANUAL — último recurso (ADR-066)
-- =============================================================================
-- ⚠️ MANUAL-APPLY-ONLY. El auto-migrator (src/db/migrator.ts) es forward-only y
--    NO lee este directorio. Esto NO es un down-migration auto-aplicado.
--
-- Solo si el api ya no usa el almacén en Postgres (ALMACEN_EFIMERO=redis en
-- todos los servicios). Los datos son efímeros: borrarlos no pierde nada que
-- haya que recuperar (contadores, tickets, sesiones del bot).
--
-- ⚠️ Esto NO actualiza drizzle.__drizzle_migrations: si la migración forward sigue
--    en el repo, el próximo startup la re-aplica.
-- =============================================================================

DROP TABLE IF EXISTS almacen_efimero;
