# Release request — Sentry distingue staging de producción

**Fecha**: 2026-12-23 · America/Santiago
**Pedido**: el PO, el 2026-12-23, en la tarea del error de ofertas: «resolver», «Haz el trabajo completo» e «Incluye el release».

## Qué entra

Desde el último release (`42ea2d10`, Release on request 51386792341, terminado el 2026-12-23 14:52) hasta la punta de `main` al fusionar esta solicitud:

- #1380 (`864f751f`): web. Sentry recibe `environment=staging` desde el build de staging y `production` desde el de prod (build-arg `VITE_SENTRY_ENVIRONMENT`; default `production` en `cloudbuild.production.yaml`). `api-client` ya no convierte en `null` el cuerpo de una respuesta 2xx que no se pudo leer; un JSON malformado lanza `CuerpoJsonInvalidoError`. Spec: `.specs/sentry-entorno-staging/spec.md`.
- Documentación: #1379 y esta solicitud.

**Sin Terraform, migraciones ni dependencias nuevas**: `git diff --stat 42ea2d10..origin/main -- infrastructure apps/api/drizzle apps/api/src/config.ts package.json pnpm-lock.yaml 'apps/*/package.json'` sale vacío. La única sustitución nueva de Cloud Build (`_VITE_SENTRY_ENVIRONMENT`) tiene valor por defecto.

## Qué mirar tras el deploy

- Los servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200.
- El bundle de prod carga sin error de configuración (un valor inválido de `VITE_SENTRY_ENVIRONMENT` haría fallar el boot).
- En Sentry, los eventos nuevos de `app.boosterchile.com` llegan con `environment=production`, y los de `app.staging.boosterchile.com` (desde el deploy de staging de esta solicitud) con `environment=staging`.

## Sin comprobar antes del release

- El primer evento real de staging con `environment=staging`: depende de que algo falle en staging.
- Que el `null` de `JAVASCRIPT-REACT-1J` viniera de una lectura de cuerpo cortada: inferencia, no reproducida en staging.

## Si hay que deshacer

No escribe en Postgres ni toca infraestructura. Volver a `42ea2d10` lo deshace.

## Gate

Este archivo dispara `Release on request` y `Deploy staging` sobre el mismo commit. El release espera el E2E de staging verde y después la aprobación humana del Environment **production** (ADR-076).
