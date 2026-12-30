# Cloud Build de prod: caché de capas y pool más chico

Estado: propuesta (PR abierto, sin merge). PO: Felipe Vicencio. Fecha: 2026-12-29.
Informe base: `docs/audits/costos-2026-12.md`. Staging retirado en #1387.

## Problema

Cada release de prod corre ~65–70 min en `booster-production-pool` (e2-standard-8,
USD 0,024/min de lista). Las 8 imágenes se construyen con `--no-cache`, así que cada
una reinstala el monorepo pnpm, y 30 min son la ventana del canary con la máquina
ociosa.

## Cambio

1. `cloudbuild.production.yaml`: paso `buildx-setup` (builder `docker-container`,
   BuildKit v0.35.2 fijado por digest) y los 8 builds con `docker buildx build --load`
   y caché `type=registry,mode=max` en `cache/<imagen>:buildcache` (Artifact Registry).
   `upload-sourcemaps-web` usa el mismo builder.
2. `infrastructure/cloudbuild.tf`: pool `e2-highmem-4` (4 vCPU, 32 GB, USD 0,0176/min).
   Mantiene los 32 GB (el OOM del gateway era de RAM).

## Fuera

- La ventana de 30 min no se acorta ni se mueve (comentario del `timeout` del YAML:
  «No se acorta en prod»). Moverla a un pool chico exige partir el build en dos
  `gcloud builds submit` y tocar `release.yml` y `release-on-request.yml`: queda como
  propuesta.
- Construir solo las apps cambiadas: los deploys usan `<imagen>:${_COMMIT_SHA}`;
  saltar un build exige re-etiquetar la imagen anterior y saber qué commit corre en
  cada servicio. Queda como propuesta.

## Criterios de aceptación

- Dado un release, cuando corre `buildx-setup`, entonces los 8 builds y el de
  sourcemaps usan `--builder=booster-cache` (revisar el log del build).
- Dado un segundo release sin cambios en `pnpm-lock.yaml`, cuando corre el build,
  entonces la etapa `deps` sale `CACHED` en el log.
- `terraform plan` en prod muestra solo `machine_type: e2-standard-8 -> e2-highmem-4`
  sobre `google_cloudbuild_worker_pool.production` (update in-place esperado; lo
  confirma el plan del PO).
- `python3 -m unittest discover -s scripts/deploy -p '*_test.py'` y
  `terraform fmt -check` en CI.

## Verificación

Sin staging: se verifica en el primer release de prod después del `apply` (log del
build y minutos facturados en el export de billing).
