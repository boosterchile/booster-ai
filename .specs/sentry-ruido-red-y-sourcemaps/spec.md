# Spec — Sentry sin ruido de red y con sourcemaps del build publicado

**Slug:** `sentry-ruido-red-y-sourcemaps`
**Pedido:** PO, 2026-12-30 08:49: «Preparar y terminar para que queden las correcciones en producción» (issues de Sentry del proyecto `javascript-react`).
**No cambia:** el DSN, el release, el scrub de eventos (ADR-074, ADR-101), los cuatro puntos de captura, lo que ve el usuario, ni el build de la imagen web (`build-web`).

## Problema

Leído en Sentry el 2026-12-30 (org `booster-chile`):

- `JAVASCRIPT-REACT-12` (7875166503, 581 eventos), 7875166654, 7875174123 y `JAVASCRIPT-REACT-1K` (7915251785): `TypeError: Failed to fetch` desde las tres consultas de los contadores del menú (`apps/web/src/components/use-badges-transporte.ts`, `retry: false`), informadas por el `QueryCache.onError` de `main.tsx` → `reportError`. Es la red del usuario, no un defecto: no hay status HTTP ni cuerpo.
- 7894716564: `SecurityError` al registrar el service worker en `https://34.36.187.195/`. Esa IP es la del balanceador de prod (`getent hosts app.boosterchile.com` → `34.36.187.195`); su certificado es de `api.boosterchile.com`, así que el navegador rechaza el registro. Lo registraba el `registerSW.js` que inyecta vite-plugin-pwa, sin mirar el host.
- Sourcemaps: los releases sin mapas (`db356053`, `3a28c540`, `268dc761`, `7275476e`, `413dc0f8`, `7a7c4439`, `ab0de009`, `c8f9969a`, `acea5057`, `95be9401`) son commits que solo se desplegaron en staging (corridas de `Deploy staging` en GitHub Actions; ningún `Release on request` sobre ellos). En `42ea2d10` corrieron `Deploy staging` y `Release on request` sobre el mismo commit (51386792384 y 51386792341); antes de #1380 los dos builds informaban `environment=production` y el mismo release, así que el evento con `index-CkrI4SWv.js` es (inferido) del bundle de staging, y los mapas subidos (`index-HOEv_MJW.js`) son del de prod. Además, el paso `upload-sourcemaps-web` sube los `.js` de un **rebuild** de la stage `build`, no los de la imagen que se publica: si ese rebuild no calza, los mapas no sirven y nadie se entera.
- Entorno: el bundle servido hoy en `app.boosterchile.com` (`index-Bcs6X8gu.js`) trae `VITE_RELEASE:"f12f58d0…"` y `VITE_SENTRY_ENVIRONMENT:"production"`. El evento de `db356053` con `environment=staging` viene del deploy de staging de ese commit (corridas 52239870116 a 52551074778, 28 y 29 dic), antes del retiro de staging (#1387). No hay nada que corregir en código.

## Qué se cambia

1. `apps/web/src/lib/error-de-red.ts`: `esErrorDeRed(error)` reconoce `TypeError` con `Failed to fetch` (Chrome), `Load failed` (Safari), `NetworkError…` (Firefox) y `AbortError`. Un `ApiError`, un `CuerpoJsonInvalidoError`, un `RespuestaInvalidaError` u otro `TypeError` no cuentan.
2. `use-badges-transporte.ts`: las tres consultas usan `reintentarBadge`: reintenta solo errores de red, a lo más 2 veces (espera por defecto de TanStack Query).
3. `error-reporting.ts`: `reportError` no envía a Sentry un error de red; queda como `logger.warn` en la consola. El resto se envía igual.
4. Service worker: `vite.config.ts` con `injectRegister: false`; `main.tsx` registra `/sw.js` con scope `/` en el `load` (lo mismo que hacía `registerSW.js`) mediante `registrar-service-worker.ts`, solo en el build y nunca si el host es una IP. Un registro que falla en un host válido se informa con `reportError`.
5. `cloudbuild.production.yaml`, paso `upload-sourcemaps-web` (`allowFailure: true`, no bloquea el deploy): los `.js` se sacan de la imagen publicada `web:${_COMMIT_SHA}` y solo se suben los `.map` del rebuild cuyo `.js` existe con el mismo nombre (hash de contenido de Vite) en esa imagen. Informa cuántos calzan y avisa si alguno no.

## Criterios de aceptación

| Dado / Cuando / Entonces | Prueba |
|---|---|
| Dado un `TypeError: Failed to fetch` / `Load failed` / `NetworkError…` o un `AbortError`, entonces es error de red; dado un `ApiError`, una respuesta inválida u otro `TypeError`, no | `pnpm --filter @booster-ai/web exec vitest run src/lib/error-de-red.test.ts` |
| Dado un error de red en un contador del menú, se reintenta 2 veces; dado un `ApiError` o una respuesta inválida, no se reintenta | `pnpm --filter @booster-ai/web exec vitest run src/components/use-badges-transporte.test.ts` |
| Dado un error de red, `reportError` no envía nada; dado un `ApiError 500` u otro `TypeError`, sí | `pnpm --filter @booster-ai/web exec vitest run src/lib/error-reporting.test.ts` |
| Dado el host `34.36.187.195` (o IPv6), no se registra el worker; dado `app.boosterchile.com`, se registra `/sw.js` con scope `/` al cargar | `pnpm --filter @booster-ai/web exec vitest run src/lib/registrar-service-worker.test.ts` |
| Dado el build, `dist/` no trae `registerSW.js` ni su `<script>` | `vite build` y `grep -c registerSW dist/index.html` → 0 |
| Dado el próximo release, el log de `upload-sourcemaps-web` dice `N de N .js publicados tienen su .map` y un evento nuevo de prod sale con frames legibles | log de Cloud Build del release; Sentry |

## Fuera de alcance

- Debug IDs (`sentry-cli sourcemaps inject` en la stage `build`): cambia los `.js` que se publican; queda propuesto en el PR.
- Subir los mapas sin rebuild (sacarlos del mismo `buildx` que `build-web`): exige tocar el paso `build-web` del deploy de prod; queda propuesto.
- El entorno `staging` en Sentry (paso 5 de `docs/retiro-staging-2026-12.md`, del PO).

## Verificación

Sin staging: en el release a prod, el log del paso `upload-sourcemaps-web` y los primeros eventos de prod del release.
