# Release request — indicador de motor y zoom del mapa

**Fecha**: 2026-12-01 · America/Santiago
**Pedido**: del PO, en la sesión del 2026-12-01 («pide el release de los dos cambios»).

## Qué entra

Desde el último release (`99287516`, Release on request 46667840360, SUCCESS a las 15:36Z) hasta la punta de `main` al fusionar esta solicitud:

- #1199 (`e734aaf2`): indicador de motor en `/app/vehiculos/:id/live` y el campo nuevo `ubicacion.motor` en `GET /vehiculos/:id/ubicacion`. Spec `.specs/indicador-motor-en-vivo/`, aceptada por el PO.
- #1200 (`063c2a84`): el mapa del último trayecto y el de la ruta de una oferta no se acercan al zoom máximo con un trayecto de 0,0 km. Spec `.specs/mapa-zoom-trayecto-corto/`. Trae también la actualización del handoff.

También entra #1201 (`5ede3af4`), solo `docs/handoff/CURRENT.md`.

Sin migraciones ni Terraform: `git diff --stat 99287516..origin/main -- apps/api/drizzle infrastructure` no devuelve nada. Sin variables nuevas. El api y la web cambian; si durante el canary la web nueva habla con un api anterior, la cifra «Motor» muestra «Sin dato».

## Qué mirar tras el deploy

- `GET /vehiculos/:id/ubicacion` de VFZH68, PLFL57 y KZBB26 trae `ubicacion.motor` con `estado`, `fuente` y `razon`.
- En la vista en vivo, con sesión real: «Motor» en verde en un camión andando (PLFL57) y el texto que corresponda en uno detenido.
- En la ficha de VFZH68, «Último trayecto en el mapa» con un trayecto corto muestra calles y nombres alrededor del camión.
- Registros del api sin 5xx nuevos en `/vehiculos/:id/ubicacion`.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Si otro PR se fusiona antes de la aprobación, hay que pedir el release de nuevo.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
