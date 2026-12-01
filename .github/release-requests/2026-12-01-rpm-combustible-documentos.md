# Release request — RPM con la llave en 0, fuente de combustible por datos y archivos de documentos

**Fecha**: 2026-12-01 · America/Santiago
**Pedido**: del PO, en la sesión del 2026-12-01 (pidió el release de #1209 y esperar a #1210 para que salga todo junto).

## Qué entra

Desde el último release (`6192ceae`, Release on request 46690261962, SUCCESS a las 17:16Z) hasta la punta de `main` al fusionar esta solicitud:

- #1209 (`452d5962`): con la llave en 0, las RPM cuentan como motor en marcha solo si el alternador carga. Spec `.specs/motor-rpm-llave-apagada/`, aceptada por el PO.
- #1208 (`66b2d39e`) y #1210 (`88563f8e`): la fuente de combustible se detecta desde los datos, y Booster Fleet y los trayectos la leen. Spec `.specs/fuente-combustible-por-datos/`.
- #1203 (`2b3bcbcd`): subir el archivo de un documento de la flota. Spec `.specs/archivo-documentos-flota/`.
- #1204 (`8bb727b7`): el bucket de esos archivos en Terraform. Ya aplicado: el bucket `booster-ai-494222-fleet-documents-prod` existe y la revisión `booster-ai-api-00522-szm` (que sirve el 100 %) tiene `FLEET_DOCUMENTS_BUCKET`.
- Documentación: #1205, #1206, #1207.

Sin migraciones: `git diff --stat 6192ceae..origin/main -- apps/api/drizzle` no devuelve nada. Lo de `infrastructure/` es #1204, ya aplicado; no se comprobó con un `terraform plan`.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión.
- El api sigue con `FLEET_DOCUMENTS_BUCKET` en la revisión nueva.
- `/vehiculos/:id/ubicacion` sin 5xx; un camión detenido con la llave en 0 da «Apagado».
- Subir un archivo a un documento de la flota no responde 503.
- Booster Fleet y los trayectos sin 5xx.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Si otro PR se fusiona antes de la aprobación, hay que pedir el release de nuevo.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
