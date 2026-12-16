# Deploy nocturno de staging por Cloud Scheduler: estado

Actualizado: 2026-12-16

**Objetivo:** que «Deploy staging» salga cada noche a las 06:30 UTC; GitHub lanza su cron con horas de atraso.
**Nivel:** código, en PR. Sin aplicar en staging.
**Siguiente paso:** tras el merge, `terraform plan` y `apply` con el state de staging, cargar el token y probar el job.
**Te toca:** visto del PR (archivos protegidos: IAM y service account nuevos, comentarios de `release-staging.yml`); después el
`apply` de staging, crear el token de GitHub y cargarlo (`docs/runbooks/staging.md` §3).

## Sin verificar

- `terraform plan` contra staging y contra prod: solo `fmt` y `validate` sin backend. El agente no lee el state.
- El Workflow en ejecución: el conector de Secret Manager, el escape de la expresión que limpia el token, la respuesta de
  GitHub (204 según su changelog del 2026-02-19) y que el `workflow_dispatch` hecho con el token dispare el E2E.
- Si el primer `apply` falla al crear el Workflow con la API recién habilitada (se resolvería con un segundo `apply`).
- Que la organización `boosterchile` admita tokens fine-grained sin aprobación previa.

## Decisiones

- 2026-12-16: el PO elige el token personal acotado, frente a no hacer nada y a una GitHub App.
- 2026-12-16: el cron de GitHub se queda como respaldo; ADR-099 no cambia (misma hora, misma regla).
- 2026-12-16: fuera de alcance los otros tres workflows programados, una alerta o reintento si la ejecución falla, y evitar
  que el cron tardío despliegue de día cuando `main` avanzó (hallazgo de la revisión; decisión pendiente del PO).

## Detalle

- Spec: `.specs/staging-deploy-scheduler/spec.md`. Terraform: `infrastructure/staging-deploy-scheduler.tf` (solo staging).
- Atraso medido el 2026-12-15: entre unas 9 y unas 20 horas en las corridas `schedule` del repo.
