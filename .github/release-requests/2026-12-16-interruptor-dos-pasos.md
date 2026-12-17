# Release request — interruptor de la verificación en dos pasos

**Fecha**: 2026-12-16 · America/Santiago
**Pedido**: el PO, el 2026-12-16 («Cambiar a interruptor»).

## Qué entra

Desde el release de «Mi perfil» del panel (`a52b3338`, Release on request 49872303196, solicitud #1348) hasta la punta de `main` al fusionar esta solicitud:

- #1356 (`5b41ef52`): web. La verificación en dos pasos de «Mi perfil» es un interruptor «Activada / Desactivada». Encenderlo abre el QR; apagarlo pide confirmar, avisa que volver a activarla exige un QR nuevo y quita los factores. Spec: `.specs/mfa-admin-plataforma/spec.md` SC17.
- #1346 (`413dc0f8`), de otro frente: web. Las respuestas inválidas del api llegan a Sentry con el tipo del payload y el primer error de validación (ADR-101). Lo que ve el usuario no cambia.
- Documentación: #1344, #1351, #1352, #1355 y esta solicitud.

**Solo web.** Sin migraciones, sin Terraform, sin variables nuevas y sin dependencias nuevas: `git diff --stat a52b3338..origin/main -- infrastructure apps/api/drizzle apps/api/src/config.ts package.json pnpm-lock.yaml` sale vacío.

El flag `mfa_admin_plataforma_obligatorio` sigue en `false` en prod (leído por el PO el 2026-12-16 22:02); este release no lo toca.

## Qué mirar tras el deploy

- Los servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200.
- Panel → «Mi perfil» → «Verificación en dos pasos» muestra un interruptor. Encenderlo abre el QR y la clave; apagarlo pide confirmar.

## Sin comprobar antes del release

- El interruptor en staging con una cuenta de admin real: esta solicitud despliega staging en el mismo commit; se puede probar ahí antes de aprobar.

## Si hay que deshacer

No escribe nada en la base. Volver a `a52b3338` lo deshace: vuelve la lista con «Quitar» y «Configurar app autenticadora».

## Gate

Este archivo dispara `Release on request` y `Deploy staging` sobre el mismo commit. El release espera el E2E de staging verde y después la aprobación humana del Environment **production** (ADR-076).
