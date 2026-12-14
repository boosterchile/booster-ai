# Release request — confirmar el pipeline sin los grants manuales del deployer

**Fecha**: 2026-12-14 · America/Santiago
**Pedido**: el PO, el 2026-12-14 («Puedes ejecutar tu lo que falta, no quiero dejar acciones pendientes»). El runbook
`docs/runbooks/despliegue-endurecido.md` §8 pide que el release siguiente a quitar `storage.admin` y
`serviceUsageAdmin` del deployer de prod siga verde. El PO los quitó el 2026-12-14 a las 16:46, tras el release #1336.

## Qué entra

Desde el último release (`a94dfb3e`, Release on request 49358413829, 2026-12-14 16:19, solicitud #1336) hasta la punta
de `main` al fusionar esta solicitud:

- **Sin cambios de aplicación.** Los 8 servicios se vuelven a desplegar con el mismo código.
- Documentación: handoff y estado de `.specs/despliegue-endurecido/`, y esta solicitud.

**Sin migraciones, variables ni Terraform nuevos.**

## Qué mirar tras el deploy

- «Trigger Cloud Build» sube la fuente con `--gcs-source-staging-dir` sin `storage.admin` y el build termina verde.
- En el log de Cloud Build, paso `deploy-api`: `promote: booster-ai-api sirve 100% <revisión> (tag canary-signup-<sha>)`.
- `/health` en 200 y ningún ERROR nuevo.

## Sin comprobar antes del release

- Que los permisos del bucket de fuentes en `infrastructure/cloudbuild.tf` y `serviceUsageConsumer` alcancen sin los dos
  roles quitados. Si falla, el error queda en «Trigger Cloud Build» y prod sigue en `a94dfb3e`.

## Si hay que deshacer

No hay código nuevo. Si falta un permiso, se agrega en Terraform (no a mano) y se repite la solicitud.

## Gate

Este archivo dispara `Release on request` y `Deploy staging` sobre el mismo commit. El release espera el E2E de staging
verde y después la aprobación humana del Environment **production** (ADR-076).
