# Release request — informe de recorrido descargable

**Fecha**: 2026-12-15 · America/Santiago
**Pedido**: el PO, el 2026-12-15 («prepara la solicitud de release»), tras fusionar las dos entregas del informe de recorrido.

## Qué entra

Desde el último release (`3afbc57e`, Release on request 49378110728, deploy terminado el 2026-12-15 16:04, solicitud #1337) hasta la punta de `main` al fusionar esta solicitud:

- #1338 (`e7f77ebf`): api y fuel-report. Ruta nueva `GET /vehiculos/:id/informe-recorrido`, que entrega en PDF el recorrido de un camión en un rango de hasta 7 días: cifras, trazado, tramos detenido y en movimiento, ubicación cada 15 minutos (hasta 2 días) y lapsos sin datos. Mismo acceso que la pantalla «Recorrido». Spec: `.specs/informe-recorrido-descargable/spec.md`.
- #1340 (`2e8fa6af`): web. La pantalla «Recorrido» de un camión tiene el botón «Descargar informe».
- Documentación: #1341, #1339 (`ab0de009`, solo `.specs/combustible/estado.md`) y esta solicitud.

**Sin migraciones, sin Terraform y sin variables nuevas.** `git diff --stat 3afbc57e..origin/main -- infrastructure apps/api/drizzle apps/api/src/config.ts` no devuelve nada. Sin dependencias nuevas.

En `packages/fuel-report`, la tabla y el croquis de los informes de combustible ahora se exportan y la tabla acepta un enlace por celda; sin esos argumentos dibujan igual que antes y sus tests pasan.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200; ningún ERROR nuevo en el api.
- En la ficha de un camión con equipo, «Recorrido»: elegir un día con movimiento y pulsar «Descargar informe». Llega un PDF `informe-recorrido-<patente>-<día>.pdf` y sus kilómetros recorridos son los de la pantalla para el mismo rango.
- El mapa de «Recorrido» sigue dibujándose y no se reencuadra al pulsar el botón.
- Con un rango de más de 7 días el botón queda desactivado y la frase lo explica.
- En el log del api, una línea «informe de recorrido generado» por descarga.
- El informe de combustible y el de una desviación (Booster Fleet) se siguen descargando.

## Sin comprobar antes del release

- El botón y la ruta en staging: al escribir esta solicitud staging sigue en `3afbc57e`. Esta solicitud despliega staging en el mismo commit; se puede probar ahí antes de aprobar.
- El mapa de «Recorrido» con una llave real de Google Maps. En local, con la llave de ejemplo, el mapa falla al redibujarse.
- La lectura de 7 días de telemetría contra Postgres. Es la misma consulta de `GET /vehiculos/:id/traza`, que ya admite 31 días.

## Si hay que deshacer

No escribe nada en la base. Volver a `3afbc57e` lo deshace: desaparecen el botón y la ruta.

## Gate

Este archivo dispara `Release on request` y `Deploy staging` sobre el mismo commit. El release espera el E2E de staging verde y después la aprobación humana del Environment **production** (ADR-076).
