# Spec — El deploy nocturno de staging lo lanza Cloud Scheduler

**Estado:** BUILD · **Fecha:** 2026-12-16 · **PO:** Felipe Vicencio (eligió «token personal acotado» en el chat del 2026-12-16,
con service account e IAM nuevos en staging y el cambio de comentario en `release-staging.yml`, archivos protegidos)
**ADR:** [ADR-099](../../docs/adr/099-staging-nocturno-y-canary-sin-ventana.md) (sin cambios: staging sigue desplegando una vez por noche)

## Problema
GitHub no lanza a su hora los `schedule` de este repo. Medido el 2026-12-15 con
`gh api "repos/boosterchile/booster-ai/actions/runs?event=schedule&per_page=30"`: las corridas programadas salen entre unas 9 y
unas 20 horas después de su cron y algunos días no salen. La primera corrida nocturna de «Deploy staging» (cron 06:30 UTC del
14-dic) salió el 15-dic a las 02:28 UTC. El deploy «de noche» cae a cualquier hora, también en horario de trabajo. La causa del
lado de GitHub no se determinó.

## Decisión del PO (2026-12-16)
Entre no hacer nada, un token personal acotado y una GitHub App, eligió el token: Cloud Scheduler lanza cada noche un Cloud
Workflow que lee de Secret Manager un token de GitHub y pide el `workflow_dispatch` de `release-staging.yml` sobre `main`.

## Diseño
- Todo vive solo en el proyecto de staging (`var.environment == "staging"`); el plan de prod no cambia.
- Scheduler (`30 6 * * *`, UTC: la hora de ADR-099) crea una ejecución del Workflow con un token OAuth de una service account
  nueva, `staging-deploy-trigger`. La misma cuenta corre el Workflow.
- El Workflow lee la versión `latest` del secreto `github-actions-dispatch-token` y llama a
  `POST /repos/<repo>/actions/workflows/release-staging.yml/dispatches` con `ref: main`, sin `forzar`: aplica la misma regla que
  la noche (`decidir_deploy_staging.py` trata igual `schedule` y `workflow_dispatch` sin forzar). No registra las llamadas.
- IAM de la cuenta: leer ese secreto (binding sobre el secreto, no sobre el proyecto) e invocar Workflows.
- El cron de GitHub se queda como respaldo: si el token vence o el Workflow falla, staging despliega igual, tarde. Cuando Scheduler
  ya desplegó y `main` no avanzó, la corrida tardía del cron no despliega y solo relanza el E2E. Si entre las 06:30 UTC y esa
  corrida se fusionó código, la corrida tardía sí despliega: toma la punta de `main` del momento en que arranca. Ese segundo
  deploy puede caer de día; evitarlo (que `decidir` trate distinto al `schedule`, o quitar el cron) queda fuera de alcance.
- Quien puede crear ejecuciones del Workflow en staging puede elegir un nivel de historial que guarda las variables, y con eso
  leer el token sin permiso sobre el secreto. En staging esas identidades son las que ya administran el proyecto.
- El token es un fine-grained personal access token del PO, solo para este repo, con permiso «Actions: lectura y escritura» y
  vencimiento. Ese permiso deja lanzar cualquier workflow del repo; el deploy a prod sigue detrás de la aprobación del
  Environment `production`. Lo crea y lo carga el PO; el agente no lo ve.

## Criterios de aceptación
1. Dado `environment = "prod"`, cuando se planifica, entonces no aparece ningún recurso de este archivo. Prueba:
   `lanzar_deploy_staging_test.TerraformTest.test_todo_recurso_es_solo_de_staging` y `terraform plan` de prod sin cambios de este PR.
2. Dado el Workflow, entonces pide el dispatch del mismo archivo que busca `decidir_deploy_staging.py` (`ARCHIVO_WORKFLOW`), sobre
   `main` y sin `forzar`. Prueba: `WorkflowDeGcpTest.test_lanza_el_workflow_que_decide_sobre_main_sin_forzar`.
3. Dado el Workflow y el Terraform, entonces el token solo sale de Secret Manager: no hay token escrito, las llamadas no se
   registran y el resultado de la ejecución no lo incluye. Prueba: `WorkflowDeGcpTest.test_el_token_solo_sale_de_secret_manager`,
   `TerraformTest.test_sin_registro_de_llamadas`.
4. Dado el job de Scheduler, entonces corre a la hora de ADR-099 (la misma del cron de `release-staging.yml`, en UTC) y llama a la
   API de ejecuciones con la cuenta `staging-deploy-trigger`. Prueba: `TerraformTest.test_scheduler_a_la_hora_del_cron_de_github`.
5. Dado `release-staging.yml`, entonces conserva sus tres disparadores. Prueba: `decidir_deploy_staging_test.WorkflowTest`.
6. Dado el HCL, entonces `terraform fmt -check` y `terraform validate` pasan.

## Archivos
`infrastructure/staging-deploy-scheduler.tf` (nuevo; declara service account e IAM: protegido, permiso del PO),
`infrastructure/workflows/lanzar-deploy-staging.yaml` (nuevo), `scripts/deploy/lanzar_deploy_staging_test.py` (nuevo),
`.github/workflows/release-staging.yml` (solo comentarios; protegido, permiso del PO), `docs/runbooks/staging.md`,
`docs/handoff/CURRENT.md`.

## Fuera de alcance
Los otros tres workflows programados (E2E de staging, Terraform Drift, Security), que tienen el mismo atraso; una alerta cuando
la ejecución del Workflow falla; la GitHub App; quitar el cron de GitHub.

## Verificación en staging
Con el state de staging: `terraform plan` crea solo los recursos de este archivo; el PO aplica y carga el token (runbook §3).
Después, `gcloud scheduler jobs run lanzar-deploy-staging` (lo corre el PO) debe dejar una ejecución del Workflow en `SUCCEEDED`
con resultado 204 y una corrida nueva de «Deploy staging» con evento `workflow_dispatch`. La primera noche: esa corrida aparece
entre las 06:30 y las 06:35 UTC.
