# Release request — frente 10: el Inicio del panel muestra lo pendiente con su antigüedad

**Fecha**: 2026-12-07 · America/Santiago
**Pedido**: el PO, el 2026-12-07, en el objetivo del frente 10 («hay una solicitud de release a producción fusionada, esperando la aprobación del PO»).

## Qué entra

Desde el último release (`80930de3`, Release on request 47723241695, SUCCESS) hasta la punta de `main` al fusionar esta solicitud:

- #1267 (`05b702d5`): frente 10 del rediseño. `GET /admin/plataforma/pendientes` (solo personal de Booster) entrega una entrada por tipo de pendiente con su cantidad y desde cuándo espera el más antiguo: solicitudes de acceso, invitaciones por vencer, camiones sin lectura de combustible, equipos sin vehículo, solicitudes a Booster, desistimientos por resolver y desviaciones por revisar. El Inicio del panel muestra la sección «Por atender» con un contador por tipo, su antigüedad y el enlace a la pantalla donde se atiende; se actualiza sola cada minuto. El Observatorio dice «Falta 1 camión» cuando una región no tiene datos. Pruebas del aviso de solicitud nueva a los administradores y del Observatorio desde 1 camión.
- #1262 (`413caace`): el informe de combustible explica la carga cercana por el balance.
- #1265 (`e3b6c2f8`): retrospectiva del método de combustible como script versionado. No cambia lo que corre en los servicios.
- Documentación: #1260, #1261, #1263, #1264, #1266 y la nota de handoff de #1267.

**Sin migraciones, Terraform ni variables nuevas**: `git diff 80930de3..origin/main -- infrastructure apps/api/src/config.ts apps/api/drizzle` no devuelve nada.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión.
- `GET /admin/plataforma/pendientes` sin sesión responde 401; con una sesión que no es del panel, 403.
- El Inicio del panel muestra «Por atender» con los siete tipos; cada cifra coincide con lo que lista la pantalla a la que lleva su enlace.
- Una solicitud de acceso nueva: el correo de aviso llega a los administradores y el contador de solicitudes sube en el Inicio sin recargar, en menos de cinco minutos.
- El Observatorio sigue mostrando datos en las regiones con al menos 1 camión.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. A las otras sesiones activas se les pidió no fusionar nada a `main` hasta que el run termine.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076).
