# Release request — frente 4 del rediseño: del alta al primer viaje

**Fecha**: 2026-12-05 · America/Santiago
**Pedido**: el PO, el 2026-12-05. Tercera solicitud del mismo release; ninguna anterior desplegó. #1233 (`67baaae2`, run 47019732620) venció al fusionarse #1238 mientras esperaba aprobación. #1239 (`d1630723`, run 47555388824) venció al fusionarse #1234 (solo handoff) a las 15:51 mientras esperaba aprobación. Spec `.specs/frente4-alta-primer-viaje/` (#1220).

## Qué entra

Desde el último release (`83e3b494`, Release on request 46959556821, SUCCESS el 2026-12-02 22:27Z) hasta la punta de `main` al fusionar esta solicitud:

- #1221 (`de46d16b`): cada solicitud nueva avisa por correo a quien tiene acceso al panel; aprobar o emitir una exención envía el enlace de alta al correo de la solicitud; el panel dice si salió. Piso común de 1,5 s en la respuesta pública. `EMAIL_OUTBOX_DIR` existe solo para el E2E y `config.ts` lo veta en producción.
- #1231 (`4ebeeebe`): Solicitar acceso pide qué haces, empresa y teléfono; la empresa del alta por enlace nace `activa` (decisión del PO del 2026-12-02, spec §6).
- #1223 (`9653fdde`): `POST /auth/activar/codigo-nuevo` y «No me llegó el código: pedir uno nuevo» en `/activar`.
- #1222 (`2d1452e9`): `GET /me/primer-viaje` y el bloque «Tu primer viaje» en el Inicio, que reemplaza «Dejemos tu empresa lista»; texto nuevo del conductor sin viajes.
- #1232 (`a2017651`): la prueba E2E del recorrido (solo CI, no cambia la app).
- Documentación: #1220, #1230, #1238 (runbook del export de precios a BigQuery), #1234 (handoff) y las solicitudes vencidas #1233 y #1239.

**Una migración, expand-only:** `0103_solicitud_registro_datos.sql` crea el enum `tipo_solicitante_registro` y agrega tres columnas anulables a `solicitudes_registro` (`tipo_solicitante`, `empresa_nombre`, `telefono`). No toca filas. Corre en el arranque del api. La revisión anterior no lee ni escribe esas columnas, así que el rollback de código es seguro. En prod hay 103 migraciones aplicadas y esta es la 104.

Sin Terraform: `git diff --stat 83e3b494..origin/main -- infrastructure` no devuelve nada. Usa variables que prod ya tiene: `SIGNUP_REQUEST_FLOW_ACTIVATED`, `ADMIN_PROVISIONED_ONBOARDING_ENABLED`, `ONBOARDING_TOKEN_SIGNING_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, `BOOSTER_PLATFORM_ADMIN_EMAILS` y `WEB_APP_URL` (por defecto `https://app.boosterchile.com`). `EMAIL_OUTBOX_DIR` no se define en prod.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión. Sin `runMigrations failed`.
- La migración 0103 aplicada: 104 filas en `drizzle.__drizzle_migrations`.
- `/solicitar-acceso` muestra «Pide tu acceso» con los cinco datos; una solicitud de prueba responde 202 y el log del api registra «correo enviado» a cada administrador (`signup-request.notify.admin` con `enviados` > 0).
- Al aprobar desde el panel, el panel dice «Le enviamos el enlace a …» y el log registra el envío sin el token.
- `POST /auth/activar/codigo-nuevo` responde 202 y `GET /me/primer-viaje` sin 5xx.
- La solicitud de prueba y su aprobación se quitan después (o se rechazan desde el panel).

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Si otro PR se fusiona antes de la aprobación, hay que pedir el release de nuevo.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
