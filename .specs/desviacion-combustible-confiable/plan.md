# Plan — entrega 3: el método en Booster Fleet y en el panel

Spec: `spec.md` de esta carpeta (D1–D4 del PO, 2026-11-27). Entregas 1 (#1129) y 2 (#1130) en producción desde el 2026-11-27 (`ec3ddf02`).

## Por qué un trabajo programado y no al abrir la pantalla

El método necesita 30 días por camión (ciclos entre cargas para calibrar, ruido por detención). Booster Fleet hoy lee 7 días con un presupuesto de 400.000 puntos para toda la flota, porque el api corre con ~500 MB de heap (incidente del 2026-11-18). Leer 30 días de cada camión al abrir la pantalla tarda segundos por camión y pone en riesgo la memoria. Por eso el análisis lo calcula un trabajo programado, camión por camión, y las pantallas leen el resultado guardado.

## Entrega 3a — cálculo y datos (este PR)

1. **Lectura de la serie** (`leerSerieCombustible`): todos los puntos de 30 días de un camión, solo posición, velocidad, IO 89 y IO 83, de la más nueva a la más vieja por tandas de 5.000 (índice `idx_telemetria_vehiculo_ts`), con tope de 250.000 (~40 MB; un camión manda 80.000 a 175.000). **Sin reducir:** probado sobre los datos de los seis camiones, con un punto por minuto, o incluso uno cada 10 s, KZXB64 pasa a mostrar una desviación falsa. El sensor manda lecturas sueltas muy fuera de lugar (KZXB64 el 5-nov: 54 entre lecturas de 86 a 92), y la mediana de cada borde de detención solo las absorbe con todos los puntos. El método tarda ~100 ms por camión.
2. **Análisis** (`analizarCombustibleVehiculo`): `analyzeFuel` con la capacidad declarada, las cargas registradas vigentes de la ventana, `reconcileRefuels` sobre esas cargas y `reconcilePeriod` del mes en curso (hora de Santiago, del día 1 a la hora del cálculo) si hay contador del motor y al menos una carga registrada en el mes.
3. **Tabla `analisis_combustible`** (migración 0094, expand-only): una fila por vehículo con `calculado_en`, `version_metodo`, `desde`, `hasta` y `resultado jsonb`. El resultado se valida con Zod (`analisisCombustibleSchema`) al escribir y al leer; si no valida o la versión no coincide, la pantalla lo trata como sin análisis.
4. **Trabajo** `POST /admin/jobs/analizar-combustible` (SA de cron, como el resto de `/admin/jobs/*`): recorre los vehículos con equipo Teltonika y fuente distinta de `sin_sensor`, o con IO 89 u 83 en sus últimos puntos, uno a la vez, y guarda su análisis. Un camión que falla se registra y no corta a los demás. Span `combustible.analizar_flota` y métricas `combustible_analisis_total{resultado}` y `combustible_desviacion_confirmada_total`.
5. **Scheduler** `infrastructure/analisis-combustible.tf`: cada hora, sin IAM (reutiliza `internal_cron_invoker`). El `terraform apply` en producción lo hace el PO.
6. **Booster Fleet (api y web)**: la señal de desviación de un camión sale del análisis guardado, **solo confirmadas** (D1): la baja única confirmada (`golpe`) o el balance acumulado confirmado (`hormiga`: el del mes con cargas, o el de detenciones). Los avisos de la regla vigente (`posibleRoboCombustible`, `posibleRoboHormiga`) dejan de llegar al cliente en Booster Fleet, en `/app/trayectos` y en el resumen del vehículo. Sin análisis guardado, el camión no muestra desviación. La desviación ya no apunta a un trayecto (`trayecto_id` null): la acción del panel pasa a «Ver la desviación» (ficha del camión en Booster Fleet), la ficha muestra los litros que faltan con su margen y explica el balance, y la línea de tiempo de la semana marca la baja confirmada en vez de los trayectos marcados.
7. **Panel de plataforma (api)**: `GET /admin/plataforma/combustible` con el análisis de cada camión: candidatas sin confirmar y su motivo, descartadas, aviso de capacidad, piso de detección, cargas que no calzan e incompletas, y cuándo se calculó.

### Corrección encontrada al probarlo en la app local

Una misma extracción de 60 L aparecía dos veces: como baja confirmada y otra vez como pérdida acumulada, porque el balance en detenciones sumaba también las detenciones ya reportadas como candidatas. Y como la acumulada termina siempre al calcular, tapaba a la baja con lugar. Arreglado en `packages/fuel-deviation`: el balance acumulado cuenta solo las detenciones que no fueron candidatas (test con rojo exhibido); y el panel prefiere la baja con lugar sobre la acumulada. Con el arreglo, la prueba sobre los seis camiones sigue en 0 al cliente y el piso baja algo (KFKW23 465 → 414 L, LFGR63 246 → 222 L).

## Entrega 3b — pantallas

La 3a está en producción desde el 2026-11-29 (`61fd7d23`, run 46284377929); el Scheduler `analisis-combustible` corre cada hora (aplicado por el PO) y la primera corrida guardó el análisis de KFKW23, KZXB64, LFGR63 y PLFL57, sin confirmadas.

1. **Balance del mes en Booster Fleet.** El panel (`GET /booster-fleet`) agrega por camión, cuando su análisis lo trae, `balance_mes` (`desde`, `hasta`, `cargado_l`, `motor_l`, `cambio_estanque_l`, `faltante_l`, `tolerancia_l`, `supera`). Si el camión tiene contador del motor y calibración pero ninguna carga registrada en el mes, agrega `registrar_cargas: true`. La ficha del camión en Booster Fleet muestra la sección «Balance del mes»:
   - con balance: «Cargado X L · Quemado por el motor Y L · Cambio en el estanque Z L · Diferencia D L (margen ± T L)», y si la diferencia cabe en el margen, «Cuadra»;
   - sin cargas: «Registra las cargas de combustible de este camión para comparar lo cargado con lo que quemó el motor», con enlace a la ficha del vehículo;
   - sin contador del motor: no se muestra.
2. **Revisión de combustible en el panel de Booster** (`/app/platform-admin/combustible`, lee `GET /admin/plataforma/combustible`): una fila por camión con empresa, patente, fuente, cuándo se calculó, litros por punto y su origen, capacidad a revisar, bajas (confirmadas, sin confirmar, descartadas), piso de detección y cargas (registradas, sin calzar, incompletas). Cada fila se abre para ver el detalle de cada baja (fecha, hora, lugar, puntos, faltante, motivo), el balance del mes y las cargas. Acceso desde la portada del panel.
3. **Empresa.** Se retira el formulario «Avisos de combustible» (umbrales de golpe y hormiga): la regla vieja ya no avisa, así que el formulario no tiene efecto. En su lugar, un texto corto de cómo detecta Booster hoy y la invitación a registrar las cargas. El endpoint `PATCH /me/empresa/umbrales-combustible` y las columnas quedan (no es una migración destructiva); se retiran en una limpieza posterior.

### Criterios de éxito (3b)

1. Tests con rojo exhibido: composición del panel (balance y `registrar_cargas`), servicio de Booster Fleet, ficha del camión (las tres variantes), vista del panel de Booster (lista, detalle, vacío, error) y Empresa (sin formulario, con el texto).
2. Probado en la app local: ficha con balance, ficha sin cargas, y la vista del panel de Booster.
3. `pnpm run ci` en verde.

## Entrega 3c — encender el 89

Con 3a y 3b en producción y el trabajo corriendo: JLKT54 → `89`; JWTH77 → `89` después de revisar su sensor (46 «cargas» en 30 días) y cargar su capacidad.

## Criterios de éxito (3a)

1. Tests por regla, con rojo exhibido: lectura de la serie (mapeo de IO, tope), análisis (balance del mes solo con contador y cargas, cargas conciliadas), trabajo (un camión que falla no corta a los demás), Booster Fleet (solo confirmadas; los avisos viejos no llegan al cliente) y el endpoint del panel (solo personal de Booster).
2. Integración contra Postgres: la lectura al minuto y la tabla de análisis (upsert, versión).
3. Corrido en local sobre los datos exportados de los seis camiones: el resultado coincide con la prueba retrospectiva de la entrega 1 (0 al cliente en los seis; KFKW23 13 ciclos, 3 sin confirmar y 6 descartadas).
4. `pnpm run ci` en verde.
