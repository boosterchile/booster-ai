---
paths:
  - "apps/api/src/db/**"
  - "apps/api/drizzle/**"
  - "apps/api/test/integration/**"
  - "apps/api/src/services/**"
  - "apps/api/src/routes/**"
  - "apps/api/src/jobs/**"
  - "apps/document-service/src/**"
  - "apps/telemetry-tcp-gateway/src/**"
  - "apps/telemetry-processor/src/**"
  - "**/*bigquery*"
---

# Datos: Postgres, Drizzle y BigQuery

- Cada tipo de Drizzle coincide con la columna real (`date` no es `timestamp`). Compruébalo en `information_schema` con `scripts/db/agent-query.sh`; `apps/api/test/integration/esquema-drizzle-igual-a-postgres.integration.test.ts` lo vigila en CI.
- Una consulta nueva a Postgres se prueba contra Postgres (`test/integration/`), no con mocks.
- Una consulta nueva a BigQuery se prueba con `bq query --dry_run` antes del PR. Sus filas pasan por Zod antes de tocar lógica.
- Migraciones: el número se fija al poner la rama al día, justo antes del merge; si choca, renumera tú. Las destructivas o que tocan datos se preguntan antes (CLAUDE.md §5).
