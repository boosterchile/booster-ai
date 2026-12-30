# Estado — Sentry sin ruido de red y con sourcemaps del build publicado

**Nivel:** código → main al fusionar el PR.
**Te toca:** aprobar el release en el Environment production cuando lo pidas.

- 2026-12-30: errores de red fuera de Sentry, reintento acotado en los contadores del menú, service worker no se registra con la IP como host, y el upload de sourcemaps usa los `.js` de la imagen publicada.
- Entorno: sin cambio de código; prod ya informa `production` (bundle de `f12f58d0`). El `staging` de `db356053` vino del deploy de staging antes del retiro.
- Sin verificar: el log de `upload-sourcemaps-web` y frames legibles en Sentry; dependen del próximo release.
