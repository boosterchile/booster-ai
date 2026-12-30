# Release request — Sentry sin ruido de red, retiro del respaldo SMS y ajustes de costos

**Fecha**: 2026-12-30 · America/Santiago
**Pedido**: el PO, el 2026-12-30, a la pregunta «¿Pido el release para que solo tengas que aprobarlo?»: «Sí».

## Qué entra

Desde el último release (`f12f58d0`, Release on request 51853479789, terminado el 2026-12-25 21:07) hasta la punta de `main` al fusionar esta solicitud:

- #1396 (`c85fd2d7`): web. Sentry deja de recibir errores de red (`Failed to fetch`) y los sourcemaps se sacan de la imagen que se despliega (`web:${_COMMIT_SHA}`), así calzan con el bundle publicado.
- #1385 (`c1f17911`): telemetría. Sale `sms-fallback-gateway` del código y de `cloudbuild.production.yaml` (build, push, deploy e imágenes). El resto de la telemetría y los avisos por WhatsApp no cambian.
- #1388 (`cc334b2a`): deps. `node-forge` 1.6.0 (avisos high de `pnpm audit`).
- #1389 (`3e89aa05`): Cloud Build. Caché de capas con `buildx` (`booster-cache`, tag `buildcache`) en `cloudbuild.production.yaml`. Spec: `.specs/costos-prod-cloudbuild/spec.md`.
- Solo Terraform o workflows (el release no los aplica): #1384 (`9c020d74`), #1386 (`db356053`), #1387 (`8909f5e7`, retiro de staging), #1390 (`8557b1c2`, Direct VPC egress; spec `.specs/costos-cloud-run-vpc/spec.md`), #1391 (`b6a030dc`, limpieza de Artifact Registry; spec `.specs/costos-artifact-registry/spec.md`).
- Documentación: esta solicitud.

**Con Terraform pendiente de `apply` por el PO**: `git diff --stat f12f58d0..origin/main -- infrastructure` no sale vacío (#1387, #1389, #1390, #1391). El release no corre Terraform.

**Orden, por decisión del PO (2026-12-30 10:45, «hazlo de la mejor forma», sin ningún `apply` corrido)**: este release va **antes** del `apply` de #1387, #1389, #1390 y #1391. Con eso, la máquina `e2-highmem-4` de Cloud Build (#1389), el Direct VPC egress (#1390), el retiro de staging (#1387) y la limpieza de Artifact Registry (#1391) no se ven en este release: quedan para un release siguiente, después del `apply`. La caché de `buildx` sí corre en este release (va en `cloudbuild.production.yaml`, al mismo registro, con `ignore-error=true`).

Sin migraciones (`apps/api/drizzle` sin cambios) ni variables nuevas en `apps/api/src/config.ts`. `pnpm-lock.yaml` cambia por #1385 (sale la app) y #1388.

## Qué mirar tras el deploy

- Los servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200.
- `buildx-setup` pasa y los builds usan `--builder=booster-cache` (log del build). Si `buildx` falla, el build se corta antes de tocar prod.
- El log de `upload-sourcemaps-web` dice `N de M .js publicados tienen su .map` con N = M, y los frames de Sentry del release salen legibles.
- (Release siguiente, tras el `apply` de #1390): la revisión del api con 100 % tiene `vpcAccess.networkInterfaces` y no hay `ETIMEDOUT` a Redis ni a Postgres.
- (Release siguiente, tras el `apply` de #1389): el build corre en `e2-highmem-4`; mirar que la reserva hasta `route-canary` alcance en el primer build sin caché.

## Sin comprobar antes del release

- Que `gcr.io/cloud-builders/docker` (digest fijado) soporte `image-manifest=true`: se ve en este release.
- Que los eventos `Failed to fetch` dejen de llegar a Sentry.

## Si hay que deshacer

No escribe en Postgres. Volver a `f12f58d0` deshace los cambios de web y de Cloud Build, salvo `sms-fallback-gateway`: si su servicio ya se borró con el `apply` de #1385, no se relanza un commit anterior a #1385 (intentaría actualizar un servicio que no existe).

## Gate

Este archivo dispara `Release on request` sobre el commit del merge. Sin staging (`docs/retiro-staging-2026-12.md`), pide de inmediato la aprobación humana del Environment **production** (ADR-076).
