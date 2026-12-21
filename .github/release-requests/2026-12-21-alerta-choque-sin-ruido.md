# Release request — alerta de choque sin ruido, roles del personal y VIN

**Fecha**: 2026-12-21 · America/Santiago
**Pedido**: el PO, el 2026-12-21 («Felipe aprueba fusionar el PR #1365, hacer el release a prod y después aplicar Terraform, en ese orden. Sabe que el release lleva también lo que está en main desde prod ccb6f891: roles del personal de Booster (#1360, migración 0105) y VIN (#1354, #1363, #1364)»).

## Qué entra

Desde el último release (`ccb6f891`, Release on request 49952597376, terminado el 2026-12-17 09:05) hasta la punta de `main` al fusionar esta solicitud:

- #1365 (`e345c46c`): telemetría (gateway y processor). Solo el registro del impacto (IO 247 = 1 o 6) abre un choque; los registros de traza ya no. El processor espera hasta 120 s los puntos alrededor del golpe y avisa al transportista solo si el camión venía andando y quedó detenido o dejó de reportar. Logs nuevos `choque clasificado` y `equipo sin calibrar`. Spec: `.specs/alerta-choque-sin-ruido/spec.md`.
- #1360 (`2402f5e3`): roles del personal de Booster, entrega 1 (ADR-102, `.specs/roles-personal-booster/spec.md`). **Migración 0105**: tipo y tres columnas nulas, y un UPDATE que deja como `administrador` a las cuentas que hoy son del personal.
- #1354 (`9ad277cb`): el VIN en la ficha del camión (`.specs/vin-ficha-camion/spec.md`). **Migración 0106**: columna `vehiculos.vin` nula, con CHECK e índice único parcial.
- #1363 (`996e55f5`): la ficha propone la marca del camión desde el VIN.
- #1364 (`8747f485`): **migración 0107**, que toca datos: carga el VIN de siete camiones, solo donde la fila no tiene VIN.
- Documentación: #1358, #1359, #1361 y esta solicitud.

**Tres migraciones (0105, 0106, 0107), no una.** El pedido del PO nombra la 0105; las otras dos vienen en los PRs de VIN que el mismo pedido nombra. Las tres son expand-only o escriben solo donde el valor es nulo.

**Terraform**: `infrastructure/telemetry-monitoring.tf` (#1365) cambia la métrica del P0 de choque y crea dos métricas y dos alertas. El release no lo aplica; va después, por orden del PO. Entre el release y el `apply`, la alerta P0 actual sigue viva, una vez por choque y sin clasificar, porque el log `crash-trace persistido` se mantiene.

**Sin variables nuevas**: `git diff --stat ccb6f891..origin/main -- apps/api/src/config.ts package.json pnpm-lock.yaml` sale vacío.

## Qué mirar tras el deploy

- Los servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200.
- Las migraciones 0105, 0106 y 0107 aplicadas: `usuarios.rol_personal_booster` existe y las cuentas del personal quedan `administrador`; `vehiculos.vin` existe y las siete patentes tienen VIN.
- El telemetry-processor arranca sin errores y sigue guardando puntos en `telemetria_puntos`.
- El primer choque que marque un equipo deja un solo log `choque clasificado` y una sola fila en `telemetry.crash_events`.

## Sin comprobar antes del release

- El processor con un paquete de impacto real en staging: no hay equipo real conectado a staging.
- La espera de hasta 120 s con mensajes reales de Pub/Sub: solo tests con reloj falso.
- El `terraform plan` contra prod: se corre después del release, antes del `apply`.

## Si hay que deshacer

- #1365 no escribe en Postgres. Volver a `ccb6f891` devuelve el comportamiento anterior (un choque por cada registro con evento 247).
- Las migraciones tienen reverso manual en `apps/api/drizzle/down/`. La revisión anterior del api no lee las columnas nuevas, así que volver el código atrás no exige revertirlas.

## Gate

Este archivo dispara `Release on request` y `Deploy staging` sobre el mismo commit. El release espera el E2E de staging verde y después la aprobación humana del Environment **production** (ADR-076).
