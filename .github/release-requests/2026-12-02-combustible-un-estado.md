# Release request — combustible: un estado y un texto en todas las pantallas

**Fecha**: 2026-12-02 · America/Santiago
**Pedido**: del PO, en la sesión del 2026-12-02 («pide el release de #1218»).

## Qué entra

Desde el último release (`9ade7716`, Release on request 46907913962, SUCCESS a las 17:37Z del 2026-12-02) hasta la punta de `main` al fusionar esta solicitud:

- #1218 (`b2db3681`): entrega 2 de `.specs/combustible-claro/`, aceptada por el PO el 2026-12-02.
  - Un estado por camión con el mismo texto en la ficha, la tarjeta Consumo, la página Trayectos y Booster Fleet: «Mide el consumo del motor», «Mide el nivel del estanque» (con «Registra 3 cargas…» si faltan cargas) o «El equipo no envía combustible» (con «Pedir que configuren el equipo» o «Pedido el <fecha>»).
  - `GET /vehiculos/:id` trae `vehicle.combustible`, y las solicitudes abiertas de Booster Fleet traen `creada_en`.
  - Se retiran `cta_sensor`, `cta_capacidad_estanque`, la señal `falta_capacidad` y la nota «sin sensor de combustible».

Sin migraciones ni Terraform: `git diff --stat 9ade7716..origin/main -- apps/api/drizzle infrastructure` no devuelve nada. Sin variables nuevas. El api y la web cambian juntos; durante el canary, la web nueva con el api anterior no recibe `vehicle.combustible`.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión.
- `GET /vehiculos/:id`, Booster Fleet y los trayectos sin 5xx.
- Con sesión real: la ficha de VFZH68 dice «Mide el nivel del estanque» y la de PLFL57 «El equipo no envía combustible».

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Si otro PR se fusiona antes de la aprobación (hay varios abiertos, entre ellos el handoff #1225), hay que pedir el release de nuevo.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
