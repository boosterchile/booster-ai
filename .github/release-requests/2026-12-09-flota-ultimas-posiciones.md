# Release request — la última posición de la flota se busca por vehículo

**Fecha**: 2026-12-09 · America/Santiago
**Pedido**: el PO, el 2026-12-09 («Prepara la solicitud de release con el PR 1302»). Esta solicitud queda preparada; la fusiona el agente cuando el PO lo pida.

## Qué entra

Desde el último release (`a26c1c75`, Release on request 48299570407, SUCCESS el 2026-12-09 10:01) hasta la punta de `main` al fusionar esta solicitud:

- #1302 (`e8046cc3`): solo api (`.specs/flota-ultimas-posiciones-rapidas`). La consulta de última posición por vehículo deja de recorrer y ordenar toda `telemetria_puntos`: hace una búsqueda por vehículo con los índices parciales que ya existen. La usan `GET /vehiculos/flota` (lista y mapa de Flota) y la Flota del panel de plataforma. La respuesta no cambia.
- Documentación: los handoffs #1300 y #1301, y el de este mismo PR.

**Sin migraciones, Terraform ni variables nuevas**: `git diff a26c1c75..origin/main -- infrastructure apps/api/src/config.ts apps/api/drizzle` no devuelve nada. No escribe en la base: son lecturas.

Medido en prod en solo lectura antes de pedir el release, para la empresa con 9 camiones con equipo: la consulta actual tarda 4.959 ms y la nueva 0,3 ms, con las mismas 9 filas y ninguna diferencia.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200.
- Ningún ERROR nuevo en el api. En particular, ninguno de `GET /vehiculos/flota` ni de `GET /admin/plataforma/flota`: las filas de la consulta nueva pasan por una validación que antes no existía y, si la base devolviera una forma inesperada, la ruta respondería 500.
- `GET /vehiculos/flota` responde 200 en menos de 2 s en los registros de pedidos del api (antes, entre 4,6 y 15,7 s). Necesita que alguien abra Flota con una cuenta de transportista: desde la sesión no se entra a prod con cuentas reales.
- La lista de Flota muestra la posición de los camiones con equipo igual que antes. Verlo queda para el PO.
- La corrida siguiente de `analisis-combustible` (minuto 7 de cada hora) sigue en 200 y sin fallidos: este release no la toca, es la comprobación de que el api quedó sano.

## Sin comprobar antes del release

Las búsquedas por equipo espejo y por GPS del teléfono no se midieron en prod (hoy no hay vehículos con espejo). Están probadas contra Postgres real en local y en el CI.

## Si hay que deshacer

No guarda nada en el servidor: volver al release anterior (`a26c1c75`) lo deshace por completo.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Al preparar esta solicitud está abierto #1294 (spec de las dos medidas de calibración, de otra sesión): si se fusiona antes que esta solicitud, entra en el release y hay que sumarlo arriba; si se fusiona después y antes de la aprobación, el release se anula.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076).
