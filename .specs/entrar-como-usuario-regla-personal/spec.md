# «Entrar como un usuario» aplica la regla única del personal

**Estado:** el PO pidió abrir el PR el 2026-12-25. Falta fusionar y publicar.
**Dominio crítico (auth):** TDD con rojo exhibido (CLAUDE.md §4).

## Problema

`POST /auth/impersonate` decide si el destino es del personal de Booster mirando solo `es_admin_plataforma`. La regla única (`apps/api/src/auth/acceso-plataforma.ts`) también cuenta como personal a un correo de la lista de respaldo. Los demás flujos que tocan cuentas ya usan `cuentaGestionadaPorBooster`; este y su lista de destinos, no.

## Criterios de aceptación

1. **Dado** un destino sin marca cuyo correo está en la lista de respaldo (sin distinguir mayúsculas ni espacios), **cuando** alguien del personal pide `POST /auth/impersonate`, **entonces** recibe 403 `forbidden_impersonate_admin`, no se emite token y no se escribe fila en `eventos_impersonacion`. Tests: `impersonation.test.ts`, `auth-impersonate.test.ts`.
2. **Dado** ese mismo usuario en una empresa de prueba, **cuando** se pide `GET /auth/impersonate/targets`, **entonces** no aparece, y la respuesta no trae correos. Tests: `auth-impersonate-targets.test.ts` y `impersonate-targets-flag.integration.test.ts` (Postgres real).
3. **Dado** un destino que no es del personal, **entonces** nada cambia: mismos 200, 404, 409 y 502. Apuntarse a sí mismo da 403 también a quien entra solo por la lista de respaldo (antes, 400). Tests existentes de los tres archivos.
4. `pnpm run ci` y la integración terminan en verde.

## Archivos

- `apps/api/src/services/impersonation.ts` y su test.
- `apps/api/src/routes/auth-impersonate.ts`, `auth-impersonate.test.ts` y `auth-impersonate-targets.test.ts`.
- `apps/api/test/integration/impersonate-targets-flag.integration.test.ts`.

Sin migración, sin Terraform, sin cambio de contrato: reutiliza un código de error que ya existe.

## Verificación en staging

Entrar como un usuario de prueba sigue funcionando. El rechazo se prueba con los tests, sin entrar como una cuenta real.

## Fuera de alcance

- Reservar «Entrar como un usuario» a un rol (ADR-102, fuera de alcance).
- Una cuenta que pasa a ser del personal mientras alguien ya tiene abierta una sesión como ella.
