# Costos de diciembre 2026: estado

Actualizado: 2026-12-13

**Objetivo:** bajar el Cloud Build de staging sin tocar prod, según la decisión del PO del 2026-12-13 (ADR-099).
**Nivel:** implementado en la rama `chore/costos-diciembre`; sin PR ni deploy.
**Siguiente paso:** abrir el PR y, tras el merge, mirar la primera noche y la primera solicitud de release.
**Te toca:** revisar el PR (archivos protegidos: workflows, pipeline y ADR) y aprobar el merge. Sin `terraform apply`.

## Sin verificar

- El cron, la API de Actions con `GITHUB_TOKEN` y el E2E tras una corrida que no despliega: solo con tests locales.
- Cuánto tarda el Job de la sonda en Autopilot con la ventana 0 (tope de 600 s) y el p95 de la sonda en ráfaga.
- El ahorro real: estimado en ~73–88 % del Cloud Build de staging; se ve en la facturación de enero.

## Decisiones

- 2026-12-13: el PO elige las tres opciones: staging de noche, sin deploy en cambios de solo docs y canary sin ventana en staging.
- 2026-12-13: staging se sigue pudiendo desplegar a mano; el salto de solo docs aplica también al manual sin `forzar`.
- 2026-12-13: el processor de staging en 0 y los umbrales de Routes API quedan como propuestas (informe §4.3), sin implementar.
- 2026-12-13: un ADR nuevo (ADR-099) supersede en parte a ADR-083; ADR-083 no se edita (CLAUDE.md §9).

## Detalle

- Spec: `.specs/costos-diciembre/spec.md`. Informe: `docs/audits/costos-2026-12.md`. Operación: `docs/runbooks/staging.md`.
- El último deploy sale de la API de Actions (job «Deploy to staging» de la corrida de actualización más reciente).
- Prod sigue en 1800 s: `scripts/deploy/validar_ventana_canary.sh` rechaza otra ventana en `booster-ai-494222`.
