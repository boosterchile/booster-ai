# Release request — diagnóstico de respuestas inválidas a Sentry (ADR-101)

**Fecha**: 2026-12-16 · America/Santiago
**Pedido**: el PO, el 2026-12-16 («Prepara la solicitud de release»), tras fusionar #1346.

## Qué entra

En prod está `0a57db13` (Release on request 49702947760, «Deploy to production» terminado el 2026-12-16 a las 15:15 de Santiago). La solicitud #1348 (`a52b3338`, Release on request 49872303196) espera la aprobación del Environment production; si se aprueba antes que esta, aquí solo entra #1346.

Desde `0a57db13` hasta la punta de `main` al fusionar esta solicitud:

- #1346 (`413dc0f8`): web. Cuando una respuesta del API no valida en las lecturas del transportista (ofertas, servicios, cumplimiento, flota, conductores), el error que llega a Sentry lleva el contexto `diagnostico` con tres claves: `tipo_payload`, `ruta` y `detalle`. Nunca lleva el cuerpo recibido. El usuario no ve cambios: el contador del menú sigue sin número si la lectura falla. Decisión: `docs/adr/101-contexto-diagnostico-en-eventos-de-sentry.md`, que amplía la allowlist de ADR-074.
- #1343 (`174d0442`) y #1345 (`7a7c4439`): web. «Mi perfil» del admin dentro del panel de Booster. Ya descritos en la solicitud #1348.
- #1347 (`82ee930a`), de otro frente: Terraform de staging (`infrastructure/staging-deploy-scheduler.tf`) y un workflow de Cloud Workflows para el deploy nocturno de staging. Este release no aplica Terraform ni cambia prod por ese archivo; su `apply` es manual y aparte.
- Documentación: ADR-101, la solicitud #1348 y esta solicitud.

**Solo web en lo que se despliega.** Sin migraciones, sin variables nuevas y sin dependencias nuevas. `git diff --stat 0a57db13..origin/main -- infrastructure apps/api/drizzle apps/api/src/config.ts` solo muestra los dos archivos de staging de #1347.

## Qué mirar tras el deploy

- Los servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200.
- La web de un transportista carga con sus contadores del menú lateral, igual que antes.
- En Sentry, cuando el error se repita: el evento es de tipo `RespuestaInvalidaError`, con mensaje fijo («respuesta de ofertas inválida») y el contexto `diagnostico` con sus tres claves. Ese contexto dice qué recibió el cliente en el issue JAVASCRIPT-REACT-1J.

## Sin comprobar antes del release

- Que el contexto se vea en Sentry: solo se probó con el SDK real y un transporte falso en los tests. El error no se puede provocar a voluntad en prod; depende de que se repita.
- Cómo agrupa Sentry: el tipo de la excepción pasa de `Error` a `RespuestaInvalidaError`, así que es probable que abra un issue nuevo en vez de sumar a JAVASCRIPT-REACT-1J (inferido).

## Si hay que deshacer

No escribe nada en la base. Volver al commit anterior de prod lo deshace: los eventos dejan de llevar el contexto `diagnostico`.

## Gate

Este archivo dispara `Release on request` y `Deploy staging` sobre el mismo commit. El release espera el E2E de staging verde y después la aprobación humana del Environment **production** (ADR-076).
