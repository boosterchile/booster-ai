# Estado: despliegue-endurecido

- Rama: `fix/despliegue-endurecido` (desde `main` `acea5057`). Sin push ni PR: los abre el coordinador.
- Fecha: 2026-12-13.

## Hecho (código)

- A. WIF: provider exige repo + `refs/heads/main` (+ `repository_id` opcional). Deployer por Environment; drift por workflow.
- B. Deployer: `run.admin` → `run.developer`; `storage.objectAdmin` sale del proyecto; `objectViewer` sobre `_cloudbuild`.
- B. `release.yml` y `release-on-request.yml` pasan `--gcs-source-staging-dir` (sin `storage.buckets.list`).
- B. Contraseña de `booster_app` fuera del state: `ephemeral random_password`, `password_wo`, `secret_data_wo`.
- C. cursor-agent: fuera el bucket de state, `run.developer` sobre el api y actAs sobre el runtime.
- D. `deploy-api` promueve por nombre la revisión de `canary-verify` (`promote_canary_revision.sh`).
- Runbook: `docs/runbooks/despliegue-endurecido.md` (plan esperado, orden, rollout, verificación, vuelta atrás).

## Verificado aquí

- Revisión independiente (skill code-review, nivel high): 2 hallazgos importantes aplicados (depends_on de WIF,
  replace_triggered_by de la URL); comentarios viejos corregidos; fila de CURRENT.md queda al coordinador.

- `terraform fmt -check -recursive` y `terraform validate` (TF 1.17.3, google 6.50.0, random 3.9.1): OK.
- `python3 -m unittest discover -s scripts/deploy -p '*_test.py'`: 92 OK (8 nuevos; rojo antes del script).
- `shellcheck`, `check-adr-numbering`, `spec-canonical-drift`: OK.

## Pendiente (PO)

- Decidir sobre la llave de cursor-agent (ADR-086 §1), su rol de Scheduler y su actAs sobre el cron.

## Ciclo del plan (2026-12-14)

- El drift check de `0053600b` falló con «Error: Cycle»: quitar el `random_password` del state ponía su destroy después
  de actualizar `google_sql_user.app`, y la versión depuesta de `database_url` (create_before_destroy) esperaba a los servicios.
- Un bloque `removed` arma el mismo ciclo. Reproducido con `terraform_data` (TF 1.17.3): con el recurso viejo en la config,
  sin uso, el apply pasa; tras ese apply, borrarlo solo destruye y tampoco cicla.

## Staging aplicado (2026-12-14)

- Apply del PO: 5 creados, 12 cambiados, 5 destruidos, sin ciclo. `database-url` en versión 2; la 1 destruida.
- El rollout de §5 dejó la revisión nueva sin tráfico (servicio fijado a una revisión con nombre) y Cloud Run la retiró.
  La api siguió con la contraseña vieja hasta enrutar a mano a la última revisión creada. §5 ahora enruta y después verifica.
- El gateway se alcanza solo por el endpoint DNS del cluster: §5 usa `--dns-endpoint`.
- §6: `google_sql_user.app.password` queda como texto vacío, no null; la consulta acepta ambos. Sin errores de contraseña
  en Cloud Run ni en el gateway tras el rollout.

## Prod aplicado (2026-12-14)

- Apply del PO: 5 creados, 12 cambiados, 8 destruidos (incluye los 3 de cursor-agent). `database-url` en versión 6; la 5 destruida.
- El bloque `mfa` falló con 400 «MFA can only be enabled in GCIP»: el Auth de prod seguía como Firebase Auth. El PO lo
  actualizó a Identity Platform y aplicó solo ese recurso (`-target`); el config quedó `IDENTITY_PLATFORM`, MFA `ENABLED`.
- Rollout de §5: 5 servicios OK. El gateway ya tenía la contraseña nueva; se reinició. Los únicos errores de contraseña
  fueron de la revisión vieja del processor mientras se movía el tráfico. cursor-agent: 0, 0 y 0 en §7.
- #1334 borró el `random_password` viejo: el PO aplicó en ambos (1 destroy cada uno); el state ya no lo tiene.

## Sin verificar

- La expresión CEL `has(assertion.environment)` del mapping y el `@` en el valor del principalSet de drift:
  no hay validador CEL offline aquí; se prueban con el apply de staging y §9 del runbook.
- Que `run.developer` alcance para todo el pipeline contra GCP real.

## Release y §8 (2026-12-14)

- §9.1: drift en `main` (49357066114) autenticó y salió sin diff. §9.2: drift desde otra rama (49357443394) falló en
  «Auth a GCP» con `unauthorized_client`, lo esperado.
- §9.3 y §9.4: Release on request 49358413829 (solicitud #1336, `a94dfb3e`) verde en staging, E2E y prod. Cloud Build
  `080e343f` en 38 min; `promote: booster-ai-api sirve 100% booster-ai-api-00542-q6l (tag canary-signup-a94dfb3e8a62)`, sin
  `password authentication failed`; `/health` 200.
- §8: el PO quitó `storage.admin` y `serviceUsageAdmin` del deployer de prod. El deployer de staging tiene exactamente los
  9 roles de `local.github_deployer_roles`; no había grants manuales.
- Release de confirmación sin esos grants: Release on request 49378110728 (solicitud #1337, `3afbc57e`), aprobado por el PO
  el 2026-12-15. Staging, E2E y prod verdes; Cloud Build `803cdb5f` en 39 min subió la fuente y desplegó; `/health` 200.
  Runbook completo salvo §10 (opcional).
