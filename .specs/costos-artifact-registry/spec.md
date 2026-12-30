# Artifact Registry: limpieza de imágenes viejas

Estado: propuesta (PR abierto, sin merge). PO: Felipe Vicencio. Fecha: 2026-12-29.

## Problema

La política de `containers` era KEEP 20 más recientes + DELETE solo de versiones sin
tag con más de 30 días. Cada release deja la imagen con el tag del commit, así que las
versiones con tag no se borraban nunca y el almacenamiento crece con cada release.

## Cambio

`infrastructure/storage.tf`, `google_artifact_registry_repository.containers`:

- DELETE de toda versión con más de 7 días;
- KEEP de las 10 más recientes por imagen (margen de rollback);
- KEEP de los tags `latest`, `bootstrap`, `buildcache` y `merge-job*`.

## Fuera

- Bastion: no se apaga. `scripts/db/agent-query.sh` (consultas de solo lectura de los
  agentes, CLAUDE.md §5), `scripts/db/connect.sh` y `retrospectiva-combustible.sh`
  dependen de `db-bastion`.

## Criterios de aceptación

- `terraform plan` de prod: update in-place de `google_artifact_registry_repository.containers`
  solo en `cleanup_policies`.
- Un día después del apply: cada imagen conserva ≥ 10 versiones y el tag `bootstrap`
  (`gcloud artifacts docker images list … --include-tags`).
