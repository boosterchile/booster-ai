# Release request — alerta de jamming sin ruido, Flota con datos del Teltonika e informe de recorrido

**Fecha**: 2026-12-23 · America/Santiago
**Pedido**: el PO, el 2026-12-23 («prepara la solicitud de release»; a la pregunta «¿Preparo la solicitud con todo lo que hay en main, incluidas las migraciones 0108 y 0109?» respondió «Sí, con todo»).

## Qué entra

Desde el último release (`814f082f`, Release on request 50917638258, terminado el 2026-12-21 21:17) hasta la punta de `main` al fusionar esta solicitud:

- #1377 (`f31d200b`): telemetry-processor. El bloqueo de GPS crítico (IO 318 = 2) ya no avisa con el primer registro: el processor espera hasta 5 minutos y avisa al transportista solo si el bloqueo sigue con el camión en operación, o si iba con el motor encendido y dejó de reportar. Log nuevo `bloqueo de gps clasificado`. Spec: `.specs/alerta-jamming-sin-ruido/spec.md`.
- #1350 (`7275476e`): api y web. El personal de Booster descarga el informe de recorrido desde la ficha de Flota (`.specs/informe-recorrido-descargable/spec.md`). **Migración 0108**: tabla nueva `descargas_informe_recorrido` y dos índices.
- #1373 (`71a5a445`): api y web. Las mantenciones vencen por kilómetros u horas de motor (`.specs/aprovechar-teltonika/spec.md`, entrega 4). **Migración 0109**: tres columnas nuevas y un CHECK en `mantenciones_vehiculo`.
- #1374 (`3a28c540`): api y web. Alerta de temperatura del motor y de AdBlue en Booster Fleet (misma spec, entrega 5).
- #1370 (`ee1a6f46`) y #1371 (`87672ae1`): api y web. Ralentí de cada camión en 7 días y manejo por camión y por conductor (misma spec).
- #1369 (`e73c8e27`): cada exceso de velocidad se cuenta una vez en el puntaje de manejo (misma spec).
- #1367 (`268dc761`): solo Terraform, ya aplicado en prod y staging. No cambia nada desplegable.
- Documentación: #1368, #1372, #1375, #1376 y esta solicitud.

**Dos migraciones (0108 y 0109).** Las dos son expand-only (ADR-066): no tocan datos existentes y la revisión anterior del api no lee lo nuevo.

**Terraform**: `infrastructure/telemetry-monitoring.tf` (#1377) cambia el filtro de la métrica del P0 de jamming y el texto de su alerta, y crea la métrica y la alerta «por revisar». El release no lo aplica; va después, y lo corre el PO en prod y staging. `terraform plan` del 2026-12-23 en ambos: 2 por crear, 2 por cambiar en sitio, 0 por destruir. Entre el release y el `apply`, la alerta P0 actual sigue viva y abre con cada crítico, porque el log `evento panic GnssJamming detectado` se mantiene; lo que cambia desde el release es que el transportista ya no recibe el aviso inmediato. El orden inverso deja la alerta P0 sin datos.

**Sin variables nuevas**: `git diff --stat 814f082f..origin/main -- package.json pnpm-lock.yaml 'apps/*/src/config.ts' 'apps/*/package.json'` sale vacío.

## Qué mirar tras el deploy

- Los servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200.
- Las migraciones 0108 y 0109 aplicadas: existe `descargas_informe_recorrido` y `mantenciones_vehiculo` tiene `horas_motor_objetivo`, `segundos_motor` y `motor_contado_hasta`.
- El telemetry-processor arranca sin errores y sigue guardando puntos en `telemetria_puntos`.
- El primer IO 318 = 2 que marque un equipo deja un solo log `bloqueo de gps clasificado`, y el aviso al transportista sale solo si la clasificación no es `por_revisar`.
- Después del `terraform apply`: la métrica `telemetry/gnss_jamming_por_revisar` y la alerta «Bloqueo de GPS por revisar» existen en prod y staging.

## Sin comprobar antes del release

- El processor con un bloqueo real en staging: no hay equipo real conectado a staging.
- La espera de hasta 5 min 30 s con un mensaje real de Pub/Sub sin confirmar: solo tests con reloj falso. El choque ya espera 120 s así en prod.
- La consulta nueva a `telemetria_puntos` no tiene test automático contra Postgres; se corrió contra prod en solo lectura.
- Los cambios de los otros frentes (#1350, #1369 a #1374) los verifican sus frentes; esta solicitud no los probó.

## Si hay que deshacer

- #1377 no escribe en Postgres. Volver a `814f082f` devuelve el aviso inmediato con cada crítico. Si el `terraform apply` ya corrió, hay que revertir también el filtro de la métrica P0, o queda sin datos.
- Las migraciones tienen reverso manual en `apps/api/drizzle/down/`. La revisión anterior del api no lee lo nuevo, así que volver el código atrás no exige revertirlas.

## Gate

Este archivo dispara `Release on request` y `Deploy staging` sobre el mismo commit. El release espera el E2E de staging verde y después la aprobación humana del Environment **production** (ADR-076).
