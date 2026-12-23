# Spec — Alerta de bloqueo de GPS sin ruido

**Slug:** `alerta-jamming-sin-ruido`
**Pedido:** PO, 2026-12-23: ajustar la alerta de jamming para que no salte por ruido.
**Estado:** regla aceptada por el PO el 2026-12-23 («5 minutos y en operación»). Implementada en la rama `feat/alerta-jamming-sin-ruido`.
**No cambia:** la configuración de los equipos (nada de SMS ni FOTA), el esquema de la base, los avisos de desconexión y de choque, la plantilla de WhatsApp, el log por registro `evento panic GnssJamming detectado`.

## Problema

Medido el 2026-12-23 en producción, solo lectura, últimos 30 días:

1. **La alerta P0 salta con un solo registro.** `telemetry/gnss_jamming_critical_events` cuenta cada log con `eventName="GnssJamming"` y `rawValue=2`, y la alerta «GNSS Jamming critical (P0)» abre con el primero. Abrió 5 veces.
2. **El transportista recibe un aviso por cada uno.** `selectCustomerPanicEvents` publica el evento apenas llega el registro con IO 318 = 2. El del 2026-12-22 se despachó a un destinatario con WhatsApp habilitado.
3. **Ninguno de los episodios parece un inhibidor.** Hubo cuatro, en tres camiones. En todos el camión se detiene o avanza a paso lento, los satélites caen a 0 en segundos y vuelven al salir. La señal celular no cayó y el equipo nunca dejó de transmitir.

| Episodio (hora de Santiago) | Duración en crítico | Motor | Qué pasó |
|---|---|---|---|
| 25-nov 19:39 | 1 min 15 s, luego nivel 1 | apagado | detenido 9 minutos |
| 8-dic 12:47 | 58 s | encendido | detenido un minuto |
| 18-dic 17:50 | 3 min 41 s, y luego 13 min | encendido y luego apagado | cargando combustible: el nivel sube de 10 a 48 |
| 22-dic 15:24 | 2 min 12 s | encendido | a 11 km/h, siguió viaje |

Lectura (inferencia): pérdida de cielo al entrar a un lugar techado, que el equipo reporta como interferencia crítica.

## Dato que condiciona la regla

El IO 318 solo viaja en el registro cuyo evento es el 318: al entrar a crítico (2), al bajar a advertencia (1) y al terminar (0). Los puntos periódicos no lo traen. Para saber si el bloqueo sigue hay que esperar y mirar si llegó el registro que lo termina.

## Qué se propone

### a. Clasificar antes de alertar

Cuando llega un registro con evento 318 y valor 2, el processor lo guarda como siempre y luego espera hasta 5 minutos desde la hora del evento, más 30 s de margen para puntos en tránsito. Si el registro llega viejo (el equipo lo guardó sin señal, o hubo cola), espera igual 60 s desde que lo toma: sus puntos posteriores llegan junto con él y sin orden. Relee `telemetria_puntos` cada 15 s y clasifica:

| Clasificación | Condición | Alerta | Aviso al transportista |
|---|---|---|---|
| `bloqueo_confirmado` | A los 5 minutos no llegó un registro 318 con valor 0 o 1, y el camión está en operación | P0 | Sí |
| `sin_datos_posteriores` | Motor encendido en el evento (o dato de ignición ausente) y en la espera no llegó ningún punto posterior | P0 | Sí |
| `por_revisar` | Todo lo demás: terminó o bajó a advertencia antes de 5 minutos, o el camión no está en operación | Advertencia | No |

**En operación** es una de dos cosas:

- el último punto de la ventana que trae ignición (IO 239) la trae en 1; si ninguno la trae, vale la del registro del evento;
- o algún punto posterior con satélites está a 300 m o más de la posición del evento.

El sensor de movimiento (IO 240) no se usa: el 25-nov alternó entre 0 y 1 con el camión detenido y el motor apagado.

`por_revisar` se adelanta apenas llega el registro que termina o baja el bloqueo. Las otras dos se deciden al agotar la espera.

**Agregado del agente sobre la regla del PO, confirmado por el PO el 2026-12-23:** `sin_datos_posteriores`. Un inhibidor real puede tapar también la señal celular; si el camión iba con el motor encendido y deja de reportar, una falla nuestra o del equipo no debe esconderlo. Con el motor apagado la falta de puntos es normal y queda `por_revisar`.

Con esta regla los cuatro episodios habrían quedado `por_revisar`.

### b. Log y métricas

Un log por evento crítico, `bloqueo de gps clasificado`, con `clasificacion`, `imei`, `vehicleId`, `patente`, `ignicionEnEvento`, `ignicionFinal`, `desplazamientoM`, `terminoALosMs`, `puntosPosteriores`, `lecturaFallida` y `messageId`. Nivel `warn` si vale P0, `info` si queda por revisar.

- `telemetry/gnss_jamming_critical_events`: mismo nombre y sin etiquetas, cambia solo el filtro al log nuevo con clasificación distinta de `por_revisar`. Es un cambio en sitio; de la alerta P0 cambian solo el nombre de la condición y el texto.
- `telemetry/gnss_jamming_por_revisar` (nueva, con etiquetas `imei`, `vehicle_id` y `patente`) y su alerta de advertencia «Bloqueo de GPS por revisar (sin aviso al cliente)», con los mismos canales y cierre automático a la hora.

### c. Aviso al transportista

`selectCustomerPanicEvents` deja de publicar el jamming. El aviso sale desde la clasificación, solo con `bloqueo_confirmado` o `sin_datos_posteriores`. La desconexión (IO 252) no cambia.

## Costo aceptado

- Un bloqueo real se avisa hasta 5 minutos y medio más tarde.
- Un camión detenido bajo techo con el motor encendido más de 5 minutos salta como confirmado.
- El mensaje del registro queda sin confirmar durante la espera. Si el processor muere, Pub/Sub lo reentrega: la espera se calcula desde la hora del evento, así que no se repite entera, pero el log puede salir dos veces.
- Un mismo evento repetido (retransmisión, copia por SMS, duplicado de Pub/Sub) se clasifica una vez por instancia: el recuerdo vive en memoria una hora. Con dos instancias a la vez puede salir dos veces.
- Si el punto no se puede guardar (base caída), el bloqueo se clasifica igual antes del reintento; sin lectura de puntos, con el motor encendido queda `sin_datos_posteriores`.
- Un equipo sin vehículo asociado no guarda puntos: su crítico con motor encendido queda `sin_datos_posteriores` y abre el P0, como hoy, sin aviso al transportista porque no hay a quién.
- **Lo que la regla no ve:** un inhibidor con el motor apagado deja los satélites en 0, así que el desplazamiento no se puede medir y queda `por_revisar` (camión remolcado, por ejemplo). Un bloqueo intermitente con tramos de menos de 5 minutos tampoco confirma.

## Criterios de aceptación

| # | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 1 | Dado un crítico que termina (318 = 0) a los 2 min, entonces `por_revisar` sin agotar la espera y sin aviso | `clasificar-bloqueo-gps.test.ts`, `procesar-bloqueo-gps.test.ts` |
| 2 | Dado un crítico que baja a advertencia (318 = 1) a los 3 min 41 s, entonces `por_revisar` | `clasificar-bloqueo-gps.test.ts` |
| 3 | Dado un crítico sin término a los 5 min y última ignición en 1, entonces `bloqueo_confirmado`, log `warn` y un aviso | ambos tests |
| 4 | Dado un crítico sin término, motor apagado y sin desplazamiento, entonces `por_revisar` | `clasificar-bloqueo-gps.test.ts` |
| 5 | Dado un crítico sin término, motor apagado y un punto con satélites a 300 m o más, entonces `bloqueo_confirmado` | `clasificar-bloqueo-gps.test.ts` |
| 6 | Dado motor encendido en el evento y ningún punto posterior, entonces `sin_datos_posteriores` y un aviso | ambos tests |
| 7 | Dado motor apagado y ningún punto posterior, entonces `por_revisar` | `clasificar-bloqueo-gps.test.ts` |
| 8 | Dado un evento de hace más de 5 min 30 s, entonces espera 60 s releyendo y ve los puntos que llegan después que él | `procesar-bloqueo-gps.test.ts` |
| 8b | Dado el mismo evento dos veces en la misma instancia, entonces se clasifica una vez | `procesar-bloqueo-gps.test.ts` (`crearRegistroDeBloqueos`) |
| 9 | Dado que la lectura de puntos falla siempre, entonces no queda `por_revisar` con el motor encendido | `procesar-bloqueo-gps.test.ts` |
| 10 | `selectCustomerPanicEvents` no publica jamming; sigue publicando desconexión | `panic-events.test.ts` |
| 11 | Los cuatro episodios reales dan `por_revisar` | `clasificar-bloqueo-gps.test.ts`, con los puntos leídos de prod |
| 12 | El plan de Terraform muestra 2 por crear y 2 por cambiar en sitio (la métrica y el texto de la alerta P0), nada por destruir | `terraform plan` contra staging y prod |

## Archivos

- `apps/telemetry-processor/src/clasificar-bloqueo-gps.ts` y su test (nuevo).
- `apps/telemetry-processor/src/procesar-bloqueo-gps.ts` y su test (nuevo).
- `apps/telemetry-processor/src/leer-contexto-bloqueo-gps.ts` y su test del mapeo de filas (nuevo).
- `apps/telemetry-processor/src/episodios-bloqueo-gps.fixture.ts` (nuevo): los cinco eventos reales.
- `apps/telemetry-processor/src/panic-events.ts` y su test; `main.ts`.
- `infrastructure/telemetry-monitoring.tf`.
- `docs/runbooks/oncall-telemetry-incidents.md`.

## Orden de salida

1. Release del processor. Hasta el `apply`, la métrica vieja sigue contando el log por registro: la alerta P0 salta como hoy, sin hueco de cobertura.
2. `terraform apply` (lo corre el PO). La alerta nueva puede fallar con 404 en el primer `apply` porque Monitoring tarda hasta 10 minutos en ver una métrica nueva; se repite.

Al revés quedaría un hueco: el filtro nuevo no encuentra nada hasta que el processor nuevo esté sirviendo.

## Verificación en staging

`release-staging` en verde y `terraform plan` sin cambios tras el `apply`. Staging no recibe eventos 318 reales: la regla se comprueba en prod con el primer evento crítico (log `bloqueo de gps clasificado` y la alerta que corresponde).

## Fuera de alcance

- La alerta de desconexión (IO 252).
- Mostrar el bloqueo en la interfaz de flota.
- Ubicar los lugares techados conocidos para descartarlos por posición.
