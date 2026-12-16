# Deploy nocturno de staging por Cloud Scheduler: estado

Actualizado: 2026-12-16

**Objetivo:** que «Deploy staging» salga cada noche a las 06:30 UTC; GitHub lanza su cron con horas de atraso.
**Nivel:** staging verificado con un disparo manual del job (PR #1347, `82ee930a`). Falta ver la primera corrida automática.
**Siguiente paso:** comprobar que la corrida de las 06:30 UTC sale por Scheduler (evento `workflow_dispatch` a esa hora).
**Te toca:** rotar el token de GitHub antes de que venza (`docs/runbooks/staging.md` §3); si vence, el Workflow falla con 401.

## Evidencia en staging (2026-12-16)

- `terraform apply` de staging por el PO: 9 altas, sin cambios ni destrucciones, al primer intento. Token cargado por el PO.
- `gcloud scheduler jobs run lanzar-deploy-staging`: ejecución `b19ae6da` del Workflow en `SUCCEEDED`, resultado 204.
- «Deploy staging», corrida 49892840788 (`workflow_dispatch`): desplegó `413dc0f8` en verde.
- E2E de staging, corrida 49895369172 (`workflow_run`): en verde. El dispatch hecho con el token sí encadena el E2E.

## Sin verificar

- La primera corrida automática de Scheduler (06:30 UTC del 2026-12-17).
- `terraform plan` contra prod: los recursos son solo de staging (`count` y `for_each`), pero no se corrió el plan de prod.

## Decisiones

- 2026-12-16: el PO elige el token personal acotado, frente a no hacer nada y a una GitHub App.
- 2026-12-16: el cron de GitHub se queda como respaldo; ADR-099 no cambia (misma hora, misma regla).
- 2026-12-16: fuera de alcance los otros tres workflows programados, una alerta o reintento si la ejecución falla, y evitar
  que el cron tardío despliegue de día cuando `main` avanzó (hallazgo de la revisión; decisión pendiente del PO).

## Detalle

- Spec: `.specs/staging-deploy-scheduler/spec.md`. Terraform: `infrastructure/staging-deploy-scheduler.tf` (solo staging).
- Atraso medido el 2026-12-15: entre unas 9 y unas 20 horas en las corridas `schedule` del repo.
