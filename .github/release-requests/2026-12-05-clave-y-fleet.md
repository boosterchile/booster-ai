# Release request — recuperar la clave, posición de la asignación y Booster Fleet sin «Tu primer viaje»

**Fecha**: 2026-12-05 · America/Santiago
**Pedido**: el PO, el 2026-12-05 («pide el release cuando se fusione», sobre #1248).

## Qué entra

Desde el último release (`55117759`, Release on request 47567384364, SUCCESS el 2026-12-05) hasta la punta de `main` al fusionar esta solicitud:

- #1236 (`35111c41`): restablecer la clave olvidada con un código que emite el panel. `POST /admin/usuarios/restablecer-clave` (solo platform-admin), `POST /auth/restablecer-clave` (pública, con límites por RUT e IP, fail-closed), el bloque «Restablecer clave» en Empresas y la pantalla `/restablecer-clave`, enlazada desde `/login` con «¿Olvidaste tu clave?». No cambia la clave hasta que se use el código.
- #1237 (`d11f5d51`): `POST /auth/restablecer-clave/codigo` manda el código de recuperación al correo de la cuenta. Responde siempre 202, el código vale 30 minutos y hay un límite de 3 por RUT y 10 por IP cada hora. `/restablecer-clave` pasa a tener dos pasos.
- #1240 (`71107b5e`): el detalle de una asignación da la posición del camión solo con el viaje en curso.
- #1248 (`3a1e30ac`): el Inicio de Booster Fleet deja de mostrar «Tu primer viaje» (decisión del PO del 2026-12-05, `.specs/primer-viaje-no-en-booster-fleet`).
- Documentación: #1235, #1244.

**Sin migraciones**: `git diff 55117759..origin/main -- apps/api/drizzle` no devuelve nada. #1236 usa `recovery_otp_hash` y `recovery_otp_expires_at`, columnas que ya existían sin uso. Prod sigue con 104 migraciones.

**Sin Terraform ni variables nuevas**: `git diff 55117759..origin/main -- infrastructure apps/api/src/config.ts` no devuelve nada. El correo del código usa `RESEND_API_KEY` y `EMAIL_FROM`, que prod ya tiene.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión. Sin `runMigrations failed`.
- `/login` muestra «¿Olvidaste tu clave?» y lleva a `/restablecer-clave`.
- `POST /auth/restablecer-clave/codigo` con un RUT inexistente responde 202. El primer envío real deja «correo enviado» en el log del api, sin el código.
- `POST /admin/usuarios/restablecer-clave` sin sesión de platform-admin responde 401 o 403.
- `/app/booster-fleet` (TransJavier) ya no muestra «Tu primer viaje».

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Antes de abrirla, les pedí a las sesiones activas que no fusionen a `main` hasta que el run termine.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076).
