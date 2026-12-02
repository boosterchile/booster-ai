# Release request — combustible claro, entrega 3: litros del nivel desde la calibración

**Fecha**: 2026-12-02 · America/Santiago
**Pedido**: del PO, en la sesión del 2026-12-02 («Sí, las tres juntas»). Las entregas 1 y 2 ya salieron por separado:

- La 1 (#1217), en el release de `9ade7716` (Release on request 46907913962, intento 2, SUCCESS a las 17:36Z).
- La 2 (#1218), en el de `088d1e30` (Release on request 46940328114, SUCCESS a las 19:47Z).

Falta la entrega 3.

## Qué entra

Desde el último release (`088d1e30`) hasta la punta de `main` al fusionar esta solicitud:

- **#1224, entrega 3 de `.specs/combustible-claro/`**, aceptada por el PO el 2026-12-02.
  - Los litros del nivel en cada trayecto salen de la calibración del análisis (cargas registradas o contador del motor), nunca de la capacidad declarada.
  - Sin calibración, el trayecto muestra el % sin litros ni nota.
  - Las notas de trayecto ya no nombran el IO ni piden la capacidad.
- **Documentación:** #1225 y #1228.

Sin migraciones ni Terraform: `git diff --stat 088d1e30..origin/main -- apps/api/drizzle infrastructure` no devuelve nada. Sin variables nuevas.

## Qué cambia en prod

| Camión | Hoy | Después |
|---|---|---|
| JLKT54, VFZH68 | Litros en trayectos: el % por la capacidad declarada (760 L y 600 L) | El % sin litros hasta 3 cargas, igual que en Booster Fleet |
| KFKW23, LFGR63 | Litros del nivel con la capacidad declarada (560 L) | Litros con la capacidad de su calibración por contador (529 L y 572 L) |
| KZXB64 | Litros del contador del motor | Igual |
| JWTH77 | El % sin litros: no tiene capacidad declarada | Igual |
| Los demás | — | Sin cambio |

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión.
- La página Trayectos y Booster Fleet, sin 5xx.
- No hace falta correr el análisis: esta entrega no cambia su versión.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Si otro PR se fusiona antes de la aprobación, hay que pedir el release de nuevo.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
