# Estado — Sentry distingue staging de producción

**Nivel:** código; el PO pidió el 2026-12-23 fusionar e incluir el release.
**Te toca:** aprobar el deploy en el Environment production.

- 2026-12-23: entorno de Sentry por build-arg (`VITE_SENTRY_ENVIRONMENT`), `production` por defecto en `cloudbuild.production.yaml` y `staging` desde `release-staging.yml`. Tests en `env.test.ts` y `error-reporting.test.ts`; los de `buildSentryOptions` fallan sin el cambio.
- Sin verificar: el primer evento de staging con `environment=staging` (depende del próximo deploy de staging).
- 2026-12-23: `api-client.ts` ya no convierte en `null` un cuerpo 2xx que no se pudo leer (causa inferida del `null` en `/offers/mine` durante el E2E). Tests en `api-client.test.ts`; fallan sin el cambio.
- Sin verificar: que el `null` de 1J venga de una lectura cortada; no lo reproduje en staging.
