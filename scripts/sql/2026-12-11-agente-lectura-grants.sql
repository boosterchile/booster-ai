-- =============================================================================
-- Grants del usuario de solo lectura para agentes (agent-query.sh -r).
-- =============================================================================
-- Terraform (infrastructure/db-agente-lectura.tf) crea la cuenta de servicio
-- agente-lectura-db y su usuario IAM en Cloud SQL. Cloud SQL solo le da
-- pertenencia a `cloudsqliamuser` (CONNECT). Este script le da SELECT y nada
-- más: sin INSERT/UPDATE/DELETE, sin sequences, sin DDL.
--
-- Se ejecuta como `booster_app` (owner de las tablas de las migraciones
-- Drizzle): solo el owner puede GRANTear sobre sus objetos.
--
-- Cómo correr (una vez, después del terraform apply):
--   scripts/db/agent-query.sh -y -f scripts/sql/2026-12-11-agente-lectura-grants.sql
-- Validar:
--   scripts/db/agent-query.sh -r -c "SELECT count(*) FROM usuarios"
--   scripts/db/agent-query.sh -r -c "CREATE TEMP TABLE x (id int)"   -- debe fallar
-- =============================================================================

GRANT USAGE ON SCHEMA public TO "agente-lectura-db@booster-ai-494222.iam";
GRANT SELECT ON ALL TABLES IN SCHEMA public TO "agente-lectura-db@booster-ai-494222.iam";

-- Historial de migraciones aplicadas (verificar que una migración llegó a prod).
GRANT USAGE ON SCHEMA drizzle TO "agente-lectura-db@booster-ai-494222.iam";
GRANT SELECT ON ALL TABLES IN SCHEMA drizzle TO "agente-lectura-db@booster-ai-494222.iam";

-- Tablas que creen las próximas migraciones (corren como booster_app).
ALTER DEFAULT PRIVILEGES FOR ROLE booster_app IN SCHEMA public
  GRANT SELECT ON TABLES TO "agente-lectura-db@booster-ai-494222.iam";
