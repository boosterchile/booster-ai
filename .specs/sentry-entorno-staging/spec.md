# Spec — Sentry distingue staging de producción

**Slug:** `sentry-entorno-staging`
**Pedido:** PO, 2026-12-22 y 2026-12-23 («resolver»): que los errores de staging no lleguen a Sentry etiquetados como producción, e investigar por qué `/offers/mine` devuelve `null` en staging.
**No cambia:** el DSN, el release, el scrub de eventos (ADR-074, ADR-101), lo que ve el usuario, ni cómo se construye el resto del bundle. Las respuestas de error HTTP siguen leyéndose igual.

## Problema

Leído en Sentry el 2026-12-22 (org `booster-chile`, proyecto `javascript-react`):

- El issue `JAVASCRIPT-REACT-1J` («respuesta de ofertas inválida») tiene dos eventos: 2026-12-15 23:56 UTC (release `3afbc57`) y 2026-12-21 23:04 UTC (release `814f082`). Los dos ocurren en `app.staging.boosterchile.com`, sin usuario, desde centros de datos de EE. UU., y los dos llevan `environment=production`.
- El segundo cae dentro de la corrida 50920888996 de `e2e-staging.yml` (job de 23:03:33 a 23:05:00 UTC).

Causa: `buildSentryOptions` (`apps/web/src/lib/error-reporting.ts`) usaba `environment: import.meta.env.MODE`. `vite build` deja `MODE=production` en todo build, y staging se construye con la misma `cloudbuild.production.yaml` (`release-staging.yml` genera una copia con el proyecto de staging). Las alertas de prod mezclan errores de staging.

## Qué se cambia

1. `apps/web/src/lib/env.ts`: `VITE_SENTRY_ENVIRONMENT`, `production` o `staging`. Vacía o ausente = sin valor. Otro valor hace fallar el boot (igual que `VITE_APPCHECK_PROVIDER`).
2. `buildSentryOptions`: `environment` = `VITE_SENTRY_ENVIRONMENT`, y si falta, el modo de Vite (dev sigue en `development`).
3. `apps/web/Dockerfile`: `ARG`/`ENV VITE_SENTRY_ENVIRONMENT`.
4. `cloudbuild.production.yaml`: `--build-arg=VITE_SENTRY_ENVIRONMENT=${_VITE_SENTRY_ENVIRONMENT}` en el build de la imagen web y en el build de sourcemaps; sustitución por defecto `production`.
5. `.github/workflows/release-staging.yml`: pasa `_VITE_SENTRY_ENVIRONMENT=staging`. No es un quality gate: es el deploy de staging.
6. `apps/web/src/lib/api-client.ts`: en una respuesta 2xx, el cuerpo ya no se lee con `res.json().catch(() => null)`. Si la lectura falla (la página navegó o se cerró con la lectura en curso, o se cortó la red), el error sube tal cual. Un cuerpo JSON vacío sigue valiendo `null`. Un JSON malformado lanza `CuerpoJsonInvalidoError` con el status. Las respuestas 4xx/5xx no cambian: el `ApiError` ya lleva el status.

### Por qué el punto 6

El diagnóstico del 2026-12-21 dice `tipo_payload: null` en la raíz de `GET /offers/mine?status=pendiente`. La ruta (`apps/api/src/routes/offers.ts`) siempre responde un objeto `{ offers }` con `c.json`, y el error ocurrió durante una corrida verde del E2E. El único camino a `null` en el cliente era el `.catch(() => null)` sobre la lectura del cuerpo. Inferencia, no reproducida en staging: el E2E cambió de página o cerró el navegador con la petición del contador del menú en curso. Con el cambio, ese caso llega a Sentry como el error de red que es y no como «respuesta inválida».

## Criterios de aceptación

| Dado / Cuando / Entonces | Prueba |
|---|---|
| Dado `VITE_SENTRY_ENVIRONMENT=staging` y `MODE=production`, cuando se arman las opciones de Sentry, entonces `environment` es `staging` | `pnpm --filter @booster-ai/web exec vitest run src/lib/error-reporting.test.ts -t entorno` |
| Dado `VITE_SENTRY_ENVIRONMENT=production`, entonces `environment` es `production` | ídem |
| Dado que la variable falta, entonces `environment` es el modo de Vite | ídem |
| Dado un valor vacío, la variable queda sin valor; dado `qa`, el boot falla | `pnpm --filter @booster-ai/web exec vitest run src/lib/env.test.ts -t VITE_SENTRY_ENVIRONMENT` |
| Dado un 200 JSON vacío, entonces `null`; dado un 200 con JSON malformado, entonces `CuerpoJsonInvalidoError`; dado un 200 cuya lectura se corta, entonces sube el error de la lectura | `pnpm --filter @booster-ai/web exec vitest run src/lib/api-client.test.ts -t "200 "` |
| Dado el próximo deploy de staging, cuando falle algo en `app.staging.boosterchile.com`, entonces Sentry lo muestra con `environment=staging` | Sentry: `search_errors` con `environment:staging` tras el deploy nocturno |

## Fuera de alcance

Cambiar cómo se leen las respuestas de error HTTP, y el issue `JAVASCRIPT-REACT-1C` (cumplimiento) más allá de lo que este cambio ya cubre: comparte el mismo camino de `parsear`.

## Verificación en staging

Después del deploy de staging con este commit: un evento de `app.staging.boosterchile.com` en Sentry con `environment=staging`, y ninguno nuevo de ese host con `production`.
