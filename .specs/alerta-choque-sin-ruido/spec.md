# Spec — Alerta de choque sin ruido

**Slug:** `alerta-choque-sin-ruido`
**Pedido:** PO, 2026-12-21: ajustar la alerta de choque para que deje de saltar por ruido.
**Estado:** aceptada por el PO el 2026-12-21, con la regla de P0 de esta spec. Implementada en la rama `fix/alerta-choque-sin-ruido`.
**No cambia:** la configuración de los equipos (nada de SMS ni FOTA), el esquema de `telemetry.crash_events`, las filas ya guardadas, los avisos de desconexión y de bloqueo de GPS, la plantilla de WhatsApp.

## Problema

Medido el 2026-12-21 en producción, solo lectura, desde el 2026-11-23:

1. **Un choque se cuenta unas 20 veces.** Hubo 15 eventos de choque en 4 camiones y `telemetry.crash_events` tiene 309 filas. El equipo envía el registro del impacto y además unos 20 registros de traza (uno por segundo, 10 s antes y 10 s después). Todos llegan con `eventIoId` 247 y prioridad 2, y `isCrashTracePacket` trata cada uno como un choque nuevo: una fila, una traza en GCS, un log `crash-trace persistido` (que alimenta la alerta P0) y un aviso al cliente.
2. **Ninguno de los 15 parece un choque real.** 8 con el camión a 88–99 km/h sin frenar, 5 con el camión detenido el día de la instalación del equipo, 2 al pasar frenando por el mismo punto con 18 días de diferencia.
3. **El cliente sí recibió avisos.** 293 avisos de choque llegaron al API: 8 se despacharon y 285 los absorbió el filtro de repetidos de 10 minutos. Los 8 fueron al único dueño de una empresa, por notificación push y WhatsApp.
4. **Las filas de traza avisan aunque no midan nada.** `shouldNotifyCustomerCrash` devuelve `true` con `peakGForce <= 0`, y una fila de traza suelta no trae acelerómetro: pico 0.
5. **La alerta no dice qué pasó.** El log trae IMEI y `vehicleId`, pero no el valor del IO 247, la velocidad ni la patente.

## Valores del IO 247

| Valor | Significado (según el PO, de la wiki de Teltonika) | Visto en los datos |
|---|---|---|
| 1 | Choque detectado, equipo calibrado | 2 registros de impacto (un camión) |
| 6 | Choque detectado, equipo sin calibrar | 13 registros de impacto (tres camiones) |
| 2, 3 | Traza limitada (sin calibrar / calibrado) | ninguno |
| 4, 5 | Traza completa (sin calibrar / calibrado) | 4 en los tres camiones con impacto 6; 5 en el camión con impacto 1 |

Los datos coinciden con la tabla: cada ráfaga trae un solo registro con 1 o 6, que es además el único con ignición, movimiento y acelerómetro; el resto trae 4 o 5. **La wiki no se pudo leer desde la sesión** (rechaza la lectura automática y pide una verificación de persona), así que el texto de la tabla queda por confirmar por el PO.

## Qué se propone

### a. Un choque por impacto

- En `packages/codec8-parser/src/crash-trace.ts`: un registro es de impacto solo si tiene prioridad 2, `eventIoId` 247 **y** el IO 247 vale 1 o 6. `isCrashTracePacket` y `extractCrashTrace` usan esa regla.
- Los registros de traza (2 a 5) no crean un choque: el gateway ya no los publica a `crash-traces`. No se pierden, porque todos los registros siguen entrando a `telemetria_puntos` por el camino normal (así se leyeron para esta spec).
- Un valor desconocido (0, 7 o más) se trata como impacto y se deja en el log: ante un firmware nuevo es preferible una alerta de más.
- Efecto: una fila en `crash_events` y un archivo en GCS por choque.

### b. Log y métrica con contexto

El processor emite un solo log por choque, `choque clasificado`, con: `clasificacion`, `io247`, `equipoCalibrado`, `velocidadKmh` (en el impacto), `velocidadMinDespuesKmh`, `peakGForce`, `imei`, `vehicleId`, `patente`, `crashId`. Las métricas basadas en ese log llevan como etiquetas `imei`, `vehicle_id`, `patente`, `io247` y `clasificacion`. La velocidad va en el log y en el texto de la alerta, no como etiqueta.

### c. Criterio de P0 y de aviso al cliente

Dato que condiciona la regla: el registro del impacto llega unos 5 s después del golpe, pero los de la traza llegan entre 30 y 105 s después. Para mirar la velocidad posterior hay que esperar.

El processor guarda la traza de inmediato y luego espera hasta 120 s a que `telemetria_puntos` tenga puntos del camión de los 10 s siguientes al impacto. Con eso clasifica:

| Clasificación | Condición | Alerta | Aviso al cliente |
|---|---|---|---|
| `choque_probable` | Iba a 10 km/h o más y en los 10 s siguientes baja a 5 km/h o menos | P0 | Sí |
| `sin_datos_posteriores` | Iba a 10 km/h o más y en 120 s no llegó ningún punto de más de 10 s después del impacto | P0 | Sí |
| `por_revisar` | Todo lo demás: siguió andando, o estaba detenido | Prioridad menor | No |

**Diferencia con la propuesta del PO.** El PO propuso P0 si el equipo está calibrado o si la velocidad cae fuerte. Propongo no usar la calibración para decidir el P0:

- Los 2 eventos con equipo calibrado fueron falsas alarmas (el camión pasó de 30 a 15–19 km/h y siguió su ruta). Con «calibrado ⇒ P0» habrían disparado P0 y aviso.
- Un equipo sin calibrar también puede chocar de verdad; la calibración dice cuánto confiar en la dirección del golpe, no si el camión se detuvo.
- «Quedó detenido» se puede probar con la telemetría que ya llega; «cae fuerte» necesita un umbral que no tengo cómo calibrar con cero choques reales.
- Un choque grave puede destruir o desconectar el equipo. Por eso la falta de datos posteriores con el camión en marcha es P0 y no ruido.

Precisiones de la implementación: «iba» es el máximo entre el registro del impacto y los puntos de los 10 s previos; solo cuentan puntos con posición GPS; un choque con detención se avisa apenas se ve, y «por revisar» se decide recién al agotar los 120 s, porque los registros de la traza llegan tarde y pueden cambiar el resultado (hallazgo de la revisión independiente); si en los 10 s siguientes no hay puntos, decide el primero posterior; y si la lectura de la base falla durante toda la espera, un camión que venía andando queda en `sin_datos_posteriores`.

Con los 15 eventos reales (test `clasificar-choque.test.ts`, con los puntos de `telemetria_puntos` como datos fijos):

| Regla | P0 y aviso | Prioridad menor |
|---|---|---|
| Hoy | 293 avisos publicados, 8 despachados; la alerta P0 saltó 10 veces | — |
| Propuesta del PO (calibrado o caída fuerte) | 2 | 13 |
| Esta spec (quedó detenido o sin datos) | 0 | 15 |

`peakGForce` deja de decidir: `shouldNotifyCustomerCrash` se reemplaza por la clasificación. El pico se sigue guardando y mostrando. Con esto desaparece el caso `peakGForce <= 0 ⇒ avisar`.

Costo aceptado: un choque real avisa hasta 2 minutos más tarde que hoy.

### d. Equipo sin calibrar

Cada choque con IO 247 = 6 emite además el log `equipo sin calibrar` (IMEI, patente). Una alerta de prioridad menor, una por equipo y como máximo una al día, dice qué equipo calibrar y enlaza el runbook. La sección «Crash event (P0)» del runbook se actualiza con la clasificación, qué mirar y cómo pedir la calibración; de paso se corrige el enlace de la alerta, que apunta a `#crash-event` y el título genera otra ancla.

## Criterios de aceptación

| # | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 1 | Dado un paquete con un registro 247 de valor 4 o 5, cuando el gateway lo recibe, entonces no publica a `crash-traces` | `pnpm --filter @booster-ai/codec8-parser exec vitest run test/crash-trace.test.ts` |
| 2 | Dado un registro 247 de valor 1 o 6, entonces se crea un choque, con una fila y un log | mismo archivo y `apps/telemetry-processor/src/clasificar-choque.test.ts` |
| 3 | Dado un choque a 90 km/h que 10 s después sigue a 90, entonces `por_revisar`, sin aviso | `clasificar-choque.test.ts` |
| 4 | Dado un choque a 60 km/h que baja a 0, entonces `choque_probable`, con aviso | ídem |
| 5 | Dado un choque a 60 km/h sin puntos posteriores en 120 s, entonces `sin_datos_posteriores`, con aviso | ídem |
| 6 | Dado un choque con el camión detenido, entonces `por_revisar`, sin aviso, con cualquier `peakGForce` (incluido 0) | ídem |
| 7 | Dados los 15 eventos reales desde el 23-nov, entonces 0 `choque_probable` y 15 `por_revisar` | test con los 15 casos como datos fijos |
| 8 | El log `choque clasificado` trae `io247`, `velocidadKmh`, `patente` y `vehicleId` | test del processor |

TDD con rojo exhibido para 1 a 7.

## Archivos

- `packages/codec8-parser/src/crash-trace.ts` y su test.
- `apps/telemetry-processor/src/`: `clasificar-choque.ts` (nuevo, puro), `build-crash-safety-event.ts`, `main.ts`, lectura de puntos posteriores y de la patente.
- `infrastructure/telemetry-monitoring.tf`: la métrica P0 pasa a llamarse `telemetry/crash_events_p0` y filtra `choque clasificado` con clasificación P0 (nombre nuevo y `create_before_destroy`, porque GCP no deja borrar una métrica que una alerta usa); métrica y alerta nuevas de prioridad menor; métrica y alerta de equipo sin calibrar. No declara IAM, KMS ni cuentas de servicio. `crash-traces.tf` no se toca.
- `docs/runbooks/oncall-telemetry-incidents.md`, `.specs/alerta-choque-sin-ruido/estado.md`, `docs/handoff/CURRENT.md`.

## Fuera de alcance

- Calibrar los equipos o cambiar su configuración de detección.
- Borrar o corregir las 309 filas existentes.
- Mostrar el estado de calibración en el panel de Flota.
- Averiguar por qué uno de los camiones marca ignición apagada andando.

## Despliegue y verificación

- Orden: primero el release del código, después el `terraform apply` (lo corre el PO). Si se aplica antes, la métrica P0 filtra un log que todavía nadie emite y la alerta queda muda.
- Staging: reproducir un paquete de impacto y uno de traza contra el processor de staging y comprobar una fila, un log `choque clasificado` y ningún aviso para `por_revisar`.
- Prod: en el siguiente evento real, una sola fila en `crash_events` y la clasificación esperada en el log.

## Decisiones del PO (2026-12-21)

El PO aprobó la spec con las tres recomendaciones:

1. **Regla de P0**: la de esta spec (quedó detenido o sin datos) o la del PO (calibrado o caída fuerte). Recomiendo la de esta spec.
2. **Espera de hasta 120 s** antes de avisar un choque real. Recomiendo aceptarla.
3. **Destino de la alerta de prioridad menor**: los mismos canales del P0 con severidad de advertencia. Recomiendo eso; no hay otro canal declarado en el repo.
