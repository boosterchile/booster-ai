# Release request — «Entrar como un usuario» aplica la regla del personal

**Fecha**: 2026-12-25 · America/Santiago
**Pedido**: el PO, el 2026-12-25, a la pregunta por esta solicitud: «Sí, prepárala y fusiónala».

## Qué entra

Desde el último release (`d14953a7`, Release on request 51434064914, terminado el 2026-12-23 18:50) hasta la punta de `main` al fusionar esta solicitud:

- #1382 (`b79e0c61`): api. «Entrar como un usuario» y su lista de destinos usan la regla única del personal. Spec: `.specs/entrar-como-usuario-regla-personal/spec.md`.
- Documentación: esta solicitud.

**Sin Terraform, migraciones ni dependencias nuevas**: `git diff --stat d14953a..origin/main -- infrastructure apps/api/drizzle apps/api/src/config.ts package.json pnpm-lock.yaml 'apps/*/package.json'` sale vacío.

## Qué mirar tras el deploy

- Los servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200.
- «Entrar como un usuario» sigue ofreciendo los usuarios de prueba y deja entrar como uno de ellos.

## Sin comprobar antes del release

- El rechazo en prod: se prueba con los tests unitarios, de ruta y de integración, sin entrar como una cuenta real.
- Entrar como un usuario de prueba con una sesión real del panel.

## Si hay que deshacer

No escribe en Postgres ni toca infraestructura. Volver a `d14953a7` lo deshace, y con eso vuelve la regla anterior.

## Gate

Este archivo dispara `Release on request` y `Deploy staging` sobre el mismo commit. El release espera el E2E de staging verde y después la aprobación humana del Environment **production** (ADR-076).
