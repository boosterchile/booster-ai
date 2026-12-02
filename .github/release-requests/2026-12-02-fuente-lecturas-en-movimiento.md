# Release request — la fuente de combustible se detecta en las últimas lecturas en movimiento

**Fecha**: 2026-12-02 · America/Santiago
**Pedido**: del PO, en la sesión del 2026-12-02 («Sí, pide #1217»).

## Qué entra

Desde el último release (`c6593928`, Release on request 46824935073, SUCCESS a las 14:16Z del 2026-12-02) hasta la punta de `main` al fusionar esta solicitud:

- #1217 (`5a96bc4e`): entrega 1 de `.specs/combustible-claro/`, aceptada por el PO el 2026-12-02.
  - `detectFuelSource` mira las últimas 500 lecturas con el camión sobre 5 km/h, dentro de 30 días. Reemplaza la regla D5 de `.specs/fuente-combustible-por-datos/`.
  - Análisis versión 5, con `lecturas_recientes`, `en_movimiento`, `porcentaje_recientes` y `dejo_de_enviar_en`.
  - En el panel, la ficha de Flota avisa «Dejó de enviar combustible el <fecha y hora>», y Revisión de combustible muestra el detalle de las lecturas recientes.
  - Según la consulta de solo lectura del PR, cambian dos camiones: VFZH68 pasa a nivel y KZXB64 a «no envía». Los otros nueve quedan igual.
- Documentación: #1216 (la spec).

Sin migraciones ni Terraform: `git diff --stat c6593928..origin/main -- apps/api/drizzle infrastructure` no devuelve nada. Sin variables nuevas.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión.
- Los análisis versión 4 quedan como ausentes hasta la siguiente corrida de `analisis-combustible` (minuto 7 de cada hora, `southamerica-east1`). Después de esa corrida, los 11 camiones deben quedar con `version_metodo = 5`.
- Revisión de combustible y la página Flota del panel sin 5xx; VFZH68 con nivel y KZXB64 con el aviso de que dejó de enviar.
- Booster Fleet y los trayectos sin 5xx.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Si otro PR se fusiona antes de la aprobación (#1218 está abierto), hay que pedir el release de nuevo.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
