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

## Entrega 3c — consumo por nivel, y recién después el 89

La 3b está en producción desde el 2026-11-29 (`701148b3`, run 46290719047).

### Por qué no se encendió el 89 (hallazgo del 2026-11-29, contradice D2 tal como estaba)

D2 decía que los camiones solo con IO 89 mostrarían litros por trayecto y km/L. Con el código real, sobre 30 días de los tres camiones que tienen las dos fuentes, el consumo calculado desde el nivel sale inflado frente al contador del motor (la referencia):

| Camión | Contador (83) | Nivel (89), cálculo por trayecto | Diferencia |
|---|---|---|---|
| KFKW23 | 41,6 L/100 km | 59,1 L/100 km | +42 % |
| LFGR63 | 40,3 L/100 km | 49,5 L/100 km | +23 % |
| KZXB64 | 34,2 L/100 km | 38,2 L/100 km | +12 % |

JLKT54 con `89` y 760 L mostraría 85,9 L/100 km. Causa: el cálculo por trayecto solo suma los trayectos donde el nivel bajó y descarta aquellos donde subió o no se movió; el sensor oscila en los dos sentidos, así que se queda con las oscilaciones hacia abajo. El PO decidió (2026-11-29) arreglar el cálculo antes de encender el 89.

Además, JWTH77: de sus 46 «cargas» en 30 días, 19 son reales (el nivel sube y se queda; 11 en la misma estación, hasta ~100 %) y 27 son subidas de 8 a 20 puntos con el camión detenido que vuelven en menos de una hora.

### El cálculo nuevo: bajadas sostenidas del nivel en marcha

`levelConsumption` en `packages/fuel-deviation`:

1. **Serie en marcha.** Mediana del nivel por tramos de 30 min, solo con lecturas a ≥ 20 km/h (≥ 3 lecturas por tramo). Detenido, el nivel de algunos camiones sube solo; en marcha no.
2. **Bajadas sostenidas.** Sobre esa serie, pivotes con histéresis de 8 puntos: una subida de ≥ 8 puntos es una carga y una bajada de ≥ 8 puntos cierra la carga. Las oscilaciones menores se cancelan dentro de cada tramo entre pivotes.
3. **Máximo asentado.** El máximo después de una carga es la mediana de los 5 tramos que parten en el máximo (≈ 2,5 h), nunca menos que la lectura que confirma la bajada: después de una carga parcial el sensor marca alto durante horas.
4. **Consumo.** Litros = Σ puntos de las bajadas × L/pt. Kilómetros = los recorridos dentro de esas mismas bajadas. L/100 km = litros / km. Lo que pasa durante una subida (la carga, y cualquier hueco de datos que la contenga) no entra ni en litros ni en km.

### Validación con el código real (30 días de prod, solo lectura)

Consumo por nivel contra el contador del motor, medidos sobre los mismos tramos:

| Camión | Con la capacidad declarada | Con los litros por punto del camión | L/100 km por nivel |
|---|---|---|---|
| KFKW23 | +8 % (560 L) | +1 % (5,28 L/pt) | 43,0 |
| LFGR63 | 0 % (560 L) | +3 % (5,72 L/pt) | 43,7 |
| KZXB64 | +2 % (500 L) | +2 % (5,01 L/pt) | 35,7 |

Criterio 2 cumplido (±10 %). Es estable al mover los parámetros: con 5 a 9 tramos de asentamiento y 8 a 10 puntos de histéresis sigue dentro de ±10 %; con 6 puntos de histéresis KFKW23 se va a +19 %, por eso el umbral es 8.

Los dos camiones sin contador no se pueden validar así:

- **JLKT54** (760 L declarados): 59,7 L/100 km en 2.964 km, 4 tramos. Es 30 a 60 % más que los otros. La única boleta que tenemos (28-oct, 100 L → +18 puntos asentados) da ~5,6 L por punto, no 7,6; con eso serían ~44 L/100 km. Una sola carga parcial no alcanza para afirmarlo.
- **JWTH77** (sin capacidad cargada; suponiendo 560 L): 32,5 L/100 km en 12.962 km, 20 tramos.

Para un camión sin contador, los litros por punto solo se pueden medir con cargas registradas (litros de la boleta contra la subida asentada del nivel). Queda propuesto como paso siguiente: calibrar con las cargas registradas cuando no hay contador.

### Dónde se usa

- El análisis guardado (`analisis_combustible.resultado`) agrega `consumo_nivel`: `km`, `litros`, `litros_por_100_km`, `tramos`, y `motor_l` de los mismos tramos cuando hay contador. Sube `VERSION_METODO_COMBUSTIBLE` a 2 (los análisis guardados se recalculan en la siguiente hora).
- **Booster Fleet, camiones con fuente de nivel (`89` u `84`):** litros, km y L/100 km del camión salen de `consumo_nivel` (30 días), no de la suma de trayectos. La fila del trayecto conserva el nivel inicial y final, pero no muestra km/L: la nota dice «Con sensor de nivel, el consumo se mide entre cargas». Los camiones con contador (`83`) no cambian.
- Panel de Booster: la fila del camión muestra el consumo por nivel y, si hay contador, la diferencia contra él.

### Criterios de éxito (3c)

1. Tests por regla con rojo exhibido: serie en marcha, pivotes, máximo asentado, una subida detenido que vuelve no es carga ni consumo, kilómetros solo de las bajadas.
2. **Validación con el código real** sobre los 30 días exportados, con la capacidad declarada: el consumo por nivel queda dentro de **±10 % del contador** en KFKW23, LFGR63 y KZXB64, medido sobre los mismos tramos.
3. Booster Fleet con fuente de nivel muestra el consumo del análisis y no km/L por trayecto (tests de la composición del panel y del segmentador).
4. `pnpm run ci` en verde.

Después, con esto en producción: JLKT54 → `89` (desde el panel, resolviendo su solicitud abierta). JWTH77 → `89` cuando tenga su capacidad cargada.

## Entrega 3d — litros por punto desde las cargas registradas

La 3c está en producción desde el 2026-11-29 (`9419323d`, run 46299246664). En la primera corrida con la versión 2 el consumo por nivel quedó a +1 % (KFKW23), +2 % (KZXB64) y +1 % (LFGR63) del contador.

### Por qué

Los litros que vale cada punto del nivel (L/pt) hoy salen del contador del motor o, si no hay, de la capacidad declarada. JLKT54 y JWTH77 no tienen contador: JLKT54 da 59,7 L/100 km con sus 760 L declarados y la única boleta que tenemos sugiere ~5,6 L/pt en vez de 7,6. Sin contador, lo único que mide los L/pt es comparar los litros de cada carga registrada con lo que subió el estanque. Por eso el `89` sigue apagado.

### Cómo

`litersPerPointFromLoads` en `packages/fuel-deviation`, sobre la misma serie del consumo por nivel (nivel en marcha, pivotes, máximo asentado):

1. `levelConsumption` entrega además cada **subida** que vio: el nivel más bajo antes, el nivel asentado después y los km recorridos entre los dos.
2. Cada carga registrada se asocia a la subida más cercana dentro de ±6 h (la hora que escribe la empresa es aproximada). Dos cargas registradas en la misma subida se suman.
3. Puntos que subió = asentado − más bajo **+ lo que el camión quemó entre los dos**, estimado con sus propios puntos por km (bajadas / km del consumo por nivel). Sin esa corrección, las horas en marcha mientras el sensor se asienta se comen parte de la subida.
4. L/pt de la carga = litros registrados / puntos que subió. Se descartan las subidas de menos de 10 puntos y los valores fuera de 1 a 30 L/pt.
   - **No se usan las cargas que llenan hasta el tope** (máximo ≥ 95 %): el estanque guarda combustible por encima de lo que el sensor muestra, así que entran más litros que los puntos que sube. Medido: KFKW23 calibrado con sus llenados completos queda +15 % sobre su propio contador.
   - **Tampoco las subidas de más de 48 h** entre el nivel más bajo y el asentado: abarcan días sin datos (JLKT54, 14 días) y no se sabe qué pasó en medio.
5. Con **3 o más** cargas válidas, L/pt del camión = mediana. Con menos, no calibra.

Orden de la calibración en `analyzeFuel`: contador del motor (≥ 3 ciclos) → cargas registradas (≥ 3) → capacidad declarada → ninguna. El origen nuevo es `cargas`. Si los L/pt medidos difieren más de 15 % de la capacidad declarada, se marca «revisar capacidad», igual que con el contador.

No sube `VERSION_METODO_COMBUSTIBLE`: el resultado guardado solo gana un valor nuevo de `origen`, y los análisis existentes siguen siendo válidos.

### Criterios de éxito (3d)

1. Tests por regla con rojo exhibido: la corrección por km, cargas sumadas en la misma subida, hora aproximada, descarte de subidas chicas y valores absurdos, menos de 3 cargas no calibra, y el orden contador → cargas → declarada.
2. **Validación con datos reales**, sin usar el contador en el cálculo: en los camiones que llenan el estanque, los litros de cada carga se toman del contador (lo quemado desde la carga anterior es lo que entra al llenar de nuevo). Los L/pt que salen de esas cargas tienen que quedar dentro de **±10 %** de los medidos por ciclos del contador (KZXB64 5,01; KFKW23 5,28; LFGR63 5,72).
3. El panel de Booster dice de dónde salió la calibración: «medido con N cargas registradas».
4. `pnpm run ci` en verde.

### Validación con datos reales (30 días de prod, solo lectura)

- **El mecanismo, con llenados completos permitidos** (boletas armadas desde el contador, llenado a llenado; el cálculo no ve el contador): KZXB64 5,01 L/pt con 9 cargas contra 5,01 del contador (0 %). KFKW23 6,08 contra 5,28 (+15 %): es el efecto del tope, y por eso la regla deja fuera esos llenados. LFGR63 solo tiene 2 llenados seguidos, no alcanza.
- **La corrección por km** (lo quemado mientras el sensor se asienta, estimado con los puntos por km del camión) contra el contador en las mismas subidas: KZXB64 −8 %, KFKW23 −6 %, LFGR63 −6 %. Es una fracción de la subida, así que mueve los L/pt 1 a 2 %.
- **Lo que no se pudo validar:** las cargas parciales, que son las que la regla usa, no se pueden reconstruir desde el contador. La primera validación real llega con las cargas que registre un cliente. El único dato real que hay: la boleta de JLKT54 del 28-oct (100 L) da una subida corregida de 16,7 puntos, o sea ~6,0 L/pt contra los 7,6 declarados; con eso su consumo por nivel serían ~47 L/100 km en vez de 60.

### Corrección al consumo por nivel (encontrada con estos datos)

El nivel asentado después de una carga tomaba hasta 9 tramos seguidos sin mirar qué eran: con dos cargas seguidas (JWTH77, 13-nov: 34 → 45 → 30 → 100) o con un hueco de datos (JLKT54, 14 días) incluía lecturas de la carga siguiente y quedaba por encima del máximo. Ahora los tramos se cortan cuando el nivel vuelve a subir, a las 24 h, y el asentado nunca supera el máximo. La validación de la 3c se mantiene: +8 %, +2 % y +2 % contra el contador con la capacidad declarada.

Después: pedir a TransJavier que registre las cargas de JLKT54; con 3 o más, el análisis calibra solo y recién ahí tiene sentido encender el `89`.

