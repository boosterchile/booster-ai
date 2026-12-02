# Release request — fuente de combustible: sin selector y «Pedir que configuren el equipo»

**Fecha**: 2026-12-02 · America/Santiago
**Pedido**: del PO, en la sesión del 2026-12-02 («despliega las tres entregas a producción»). Las entregas 1 (#1208) y 2 (#1210) ya salieron en el release de `80db36ef` (Release on request 46727946716, SUCCESS a las 22:03Z del 2026-12-01). Falta la entrega 3.

## Qué entra

Desde el último release (`80db36ef`) hasta la punta de `main` al fusionar esta solicitud:

- #1212 (`29e7b78b`): entrega 3 de `.specs/fuente-combustible-por-datos/`, aceptada por el PO (D2 y D3).
  - Nadie elige la fuente: `POST` y `PATCH /vehiculos` ignoran `fuente_combustible_can`, y la ficha y la lista devuelven `fuente_detectada`.
  - «Pedir que configuren el equipo» solo aparece cuando la detección es `ninguna` (tipo nuevo `configurar_equipo_combustible`).
  - Resolver una solicitud ya no escribe nada en el camión.
  - Trae el pin de seguridad `websocket-driver >=0.8.0` (GHSA-v36f-rjg3-3v46).
- Documentación: #1213, #1214.

**Una migración, expand-only:** `0102_solicitud_configurar_equipo.sql` amplía el CHECK `chk_solicitudes_booster_tipo` para aceptar el tipo nuevo. No toca filas. Las solicitudes viejas conservan su tipo. Corre en el arranque del api. La revisión anterior sigue funcionando con el CHECK ampliado, porque el tipo viejo sigue permitido. En prod hay 102 migraciones aplicadas y esta es la 103.

Sin Terraform: `git diff --stat 80db36ef..origin/main -- infrastructure` no devuelve nada.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión. Sin `runMigrations failed`.
- La migración 0102 aplicada: 103 filas en `drizzle.__drizzle_migrations`.
- `GET /vehiculos` y `GET /vehiculos/:id` sin 5xx, con `fuente_detectada`.
- En la ficha de un vehículo, «Combustible que envía el equipo» va en solo lectura y no aparece el selector.
- `POST /vehiculos/:id/pedir-booster` con `configurar_equipo_combustible` responde 2xx.
- El panel de solicitudes resuelve sin pedir fuente.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Si otro PR se fusiona antes de la aprobación, hay que pedir el release de nuevo.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
