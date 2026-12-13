# Spec — Costos de diciembre 2026: verificar el recorte previo y bajar el Cloud Build de staging

**Estado:** BUILD · **Fecha:** 2026-12-13 · **PO:** Felipe Vicencio (autorizó llegar hasta prod, archivos protegidos incluidos)
**Informe:** [`docs/audits/costos-2026-12.md`](../../docs/audits/costos-2026-12.md) · **ADR:** [ADR-099](../../docs/adr/099-staging-nocturno-y-canary-sin-ventana.md)

## Problema
El 2026-12-12 el budget de la cuenta (CLP 450.000) iba en 90 %. Facturación del PO, días 1 a 12 de diciembre: staging subió de
~CLP 10.497 a ~CLP 242.427, su Cloud Build de 7.795 a 110.942; prod casi plano. Staging desplegaba cada push a `main` con un
canary de 30 min en el worker pool privado.

## Decisión del PO (2026-12-13)
Sobre tres opciones (1: no desplegar staging en cambios de solo docs; 2: quitar la espera de 30 min del canary en staging; 3:
desplegar staging una vez por noche): «El 3 y el 2» y luego «Todos». Staging debe poder desplegarse a mano; el salto de solo docs
aplica también al disparo manual o nocturno; prod no cambia.

## Criterios de aceptación
1. Dado `release-staging.yml`, entonces corre por `schedule` una vez por noche (madrugada de Chile), por `workflow_dispatch` con
   el booleano `forzar` y por push a `main` solo con `.github/release-requests/**`. Prueba: `decidir_deploy_staging_test.WorkflowTest`.
2. Dado un push que agrega o modifica una solicitud de release, cuando corre el job `decidir`, entonces despliega siempre, y
   `e2e-staging.yml` (por `workflow_run`) prueba ese commit para `release-on-request.yml`; si solo borra o renombra, no despliega.
   Prueba: `DecidirTest.test_push_*`, `CliTest.test_push_*`.
3. Dado el disparo nocturno o manual sin forzar, cuando la punta ya está en staging o desde el último deploy exitoso solo cambió
   documentación (`docs/**`, `.specs/**`, `**/*.md`, `playbooks/**`, `references/**`, `audit-outputs/**`; una solicitud de release
   no lo es), entonces no despliega y el resumen del run dice por qué. Prueba: `DecidirTest`, `DocumentacionTest`, `CliTest`.
4. Dado que el último deploy falló, no hay historial, la API o git fallan o la base no es ancestro, entonces despliega. El último
   deploy es el de actualización más reciente (un deploy viejo relanzado cuenta). Prueba: `DecidirTest`,
   `UltimoIntentoTest.test_un_rerun_de_un_deploy_viejo_es_el_ultimo`, `CliTest.test_api_caida_despliega_con_aviso`,
   `CliTest.test_git_diff_que_falla_despliega_con_aviso`, `CliTest.test_base_desconocida_despliega`.
5. Dado el job `decidir`, entonces corre en `ubuntu-latest`, con `actions: read` y sin GCP. Prueba: `WorkflowTest`.
6. Dado staging, entonces pasa `_CANARY_WINDOW_SECONDS=0`: la sonda manda su plan de una vez y `canary-verify` aplica el mismo
   gate antes de promover. Prueba: `ventana_canary_test.PipelineTest`, `canary_synthetic_probe_test.SinVentanaTest`.
7. Dado prod, entonces la ventana sigue en 1800 s y 0 (o cualquier otro valor) se rechaza en `booster-ai-494222` antes de tocar
   el servicio. Prueba: `ventana_canary_test.ValidarVentanaTest` y el render del pipeline con sus defaults.

## Archivos
`.github/workflows/release-staging.yml` y `release-on-request.yml` (solo el texto del error final; protegidos: permiso del PO),
`cloudbuild.production.yaml` (no toca el paso `deploy-api`), `scripts/deploy/decidir_deploy_staging.py`,
`scripts/deploy/validar_ventana_canary.sh`, `scripts/deploy/canary_synthetic_probe.py` (acepta ventana 0) y sus tests,
`docs/adr/099-…` (protegido: permiso del PO), `docs/runbooks/staging.md`, `docs/handoff/operacion.md` (línea de staging),
`docs/audits/costos-2026-12.md`.

## Fuera de alcance
Prod (salvo la plomería de la ventana, que con sus defaults rinde igual); Terraform: el processor de staging en 0 y los umbrales
de Routes API quedan como propuestas en el informe (§4.3); el cron de E2E de 04:00 UTC.

## Verificación en staging
Tras el merge: la primera noche, el resumen del run de «Deploy staging» dice si desplegó y por qué; un `forzar` a mano despliega
con el canary sin ventana; la primera solicitud de release despliega, su E2E corre sobre ese commit y el release llega al gate.
