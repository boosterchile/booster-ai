# Release request — «Mi perfil» del admin dentro del panel de Booster

**Fecha**: 2026-12-16 · America/Santiago
**Pedido**: el PO, el 2026-12-16 («Agregar enlace»; luego pidió el perfil como pantalla del panel y no como enlace).

## Qué entra

Desde el release del informe de recorrido (`0a57db13`, Release on request 49702947760, solicitud #1342) hasta la punta de `main` al fusionar esta solicitud:

- #1343 (`174d0442`): web. «Mi perfil» en la cabecera del panel de Booster.
- #1345 (`7a7c4439`): web. «Mi perfil» abre `/app/platform-admin/perfil`, una pantalla del propio panel con los datos del admin, sus formas de ingreso y la verificación en dos pasos (opcional). El 403 `mfa_requerido` también lleva ahí. Spec: `.specs/mfa-admin-plataforma/spec.md` SC12, SC15, SC16.
- #1347 (`82ee930a`), de otro frente: Terraform de staging (`infrastructure/staging-deploy-scheduler.tf`) y un workflow de Cloud Workflows para el deploy nocturno de staging. Este release no aplica Terraform ni cambia prod por ese archivo; su `apply` es manual y aparte.
- Documentación: spec, `estado.md`, runbook `docs/runbooks/mfa-admin-plataforma.md`, `docs/handoff/CURRENT.md` y esta solicitud.

**Solo web en lo que se despliega.** Sin migraciones, sin variables nuevas y sin dependencias nuevas. `git diff --stat 0a57db13..origin/main -- infrastructure apps/api/drizzle apps/api/src/config.ts` solo muestra los dos archivos de staging de #1347.

La verificación en dos pasos es opcional por decisión del PO (2026-12-16): el flag `mfa_admin_plataforma_obligatorio` debe quedar apagado. Este release no lo toca.

## Qué mirar tras el deploy

- Los servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200.
- Entrar al panel como admin de Booster: la cabecera muestra «Mi perfil»; abre una pantalla dentro del panel («Mi cuenta en Booster») con datos, formas de ingreso y «Verificación en dos pasos». «Volver» regresa al panel.
- La web de una empresa sigue con «Mi perfil» en su menú, hacia `/app/perfil`, sin cambios.

## Sin comprobar antes del release

- La pantalla en staging con una cuenta de admin real: esta solicitud despliega staging en el mismo commit; se puede probar ahí antes de aprobar.

## Si hay que deshacer

No escribe nada en la base. Volver a `0a57db13` lo deshace: desaparecen el enlace y la pantalla.

## Gate

Este archivo dispara `Release on request` y `Deploy staging` sobre el mismo commit. El release espera el E2E de staging verde y después la aprobación humana del Environment **production** (ADR-076).
