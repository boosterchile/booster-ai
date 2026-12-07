# Línea base de la retrospectiva — método vigente (versión 6)

Corrida el 2026-12-07 con `scripts/db/retrospectiva-combustible.sh` sobre la telemetría de producción, solo lectura: 11 camiones con equipo, 8 ventanas de 30 días hacia atrás. Es la medición contra la que se comparan las entregas 1 a 3 de `spec.md`.

Los camiones van con una letra. Las cifras de esta página reemplazan como línea base a las de la sección «Problema» de la spec, que salieron de un script temporal con menos ventanas en la simulación.

## Alcance

- Ventanas con datos: 47. Con nivel de combustible: 29. Con contador del motor: 21.
- Detenciones: 3.044; evaluables: 2.350.
- Desviaciones del método en todo el período: 0 confirmadas, 25 por analizar, 12 descartadas.

## Cobertura del balance (ventanas con contador del motor)

| | Detenciones | |
|---|---|---|
| Balance calculable | 548 | 38 % |
| Sin datos en la franja | 630 | 44 % |
| Carga cercana | 255 | 18 % |

Otras 92 detenciones evaluables son de ventanas sin calibración: ahí no hay balance posible.

## Extracciones simuladas (ventanas con contador y calibración)

| Extracción | Detenciones | Confirmada | Descartada | No candidata | Sin datos | Carga cercana |
|---|---|---|---|---|---|---|
| 30 L | 165 | 9 (5 %) | 30 | 51 | 59 | 16 |
| 50 L | 165 | 37 (22 %) | 14 | 7 | 83 | 24 |
| 80 L | 165 | 47 (28 %) | 3 | 6 | 84 | 25 |

En las ventanas sin contador o sin calibración la simulación baja 6, 10 o 15 puntos; ninguna se confirma, porque sin contador el método no confirma:

| Baja simulada | Detenciones | Por analizar | No candidata |
|---|---|---|---|
| 6 puntos | 60 | 32 | 28 |
| 10 puntos | 60 | 59 | 1 |
| 15 puntos | 60 | 59 | 1 |

## Control: detenciones sin baja

El balance de antes y después, aplicado a las 1.369 detenciones evaluables con menos de 3 puntos de cambio (ventanas con contador), daría faltante sobre el umbral en **15** (1,1 %). El método no las reporta, porque no son candidatas: la baja en la detención es el filtro que las deja fuera. Por camión:

| Camión | Detenciones sin baja | Con faltante según el balance |
|---|---|---|
| B | 161 | 1 |
| G | 312 | 6 |
| H | 323 | 0 |
| I | 338 | 0 |
| K | 235 | 8 |

## Cargas detectadas

| | Detectadas | Con lecturas una hora después | No se sostienen | De esas, de menos de 15 puntos |
|---|---|---|---|---|
| Ventanas con contador | 169 | 133 | 42 | 38 |
| Todas | 348 | 287 | 115 | 95 |

Sin contador no se puede descontar lo que quemó el motor, así que en esas ventanas «no se sostiene» sobrestima.

## Candidatas y recuperación tardía

- Candidatas: 37. Con lecturas entre 30 y 90 minutos después: 30. El nivel vuelve en 23.
- Solo ventanas con contador: 23 candidatas, 19 con lecturas, 16 se recuperan.

## Por camión

| Camión | Ventanas | Con nivel | Con contador | Litros por punto, de la ventana más reciente a la más antigua | Evaluables | Balance calculable | Candidatas |
|---|---|---|---|---|---|---|---|
| A | 3 | 0 | 0 | —, —, — | 0 | 0 | 0 |
| B | 5 | 4 | 5 | —, 4,46, 5,15, —, — | 218 | 30 | 6 |
| C | 5 | 4 | 0 | 7,6 (declarada), 7,6 (declarada), 7,6 (declarada), 7,6 (declarada), 7,6 (declarada) | 303 | 0 | 5 |
| D | 5 | 0 | 0 | —, —, —, —, — | 0 | 0 | 0 |
| E | 4 | 4 | 0 | —, —, —, — | 494 | 0 | 9 |
| F | 1 | 0 | 0 | — | 0 | 0 | 0 |
| G | 4 | 4 | 4 | 5,31, 6,04, 7,01, 5,6 (declarada) | 385 | 140 | 14 |
| H | 2 | 2 | 2 | 5,72, 5,63 | 338 | 147 | 2 |
| I | 5 | 5 | 5 | 5 (declarada), 5 (declarada), 5 (declarada), 5 (declarada), 5 (declarada) | 345 | 161 | 0 |
| J | 8 | 1 | 0 | 6 (declarada), 6 (declarada), 6 (declarada), 6 (declarada), 6 (declarada), 6 (declarada), 6 (declarada), 6 (declarada) | 28 | 0 | 0 |
| K | 5 | 5 | 5 | 6 (declarada), 6 (declarada), 6 (declarada), 6 (declarada), 6 (declarada) | 239 | 70 | 1 |

---

# Tras la Entrega G — guarda de calibración (versión 7)

Corrida el 2026-12-07 con el mismo script, ya con la guarda (Mejora 0). Es la línea base del control para las entregas 1 a 3. Las ventanas se movieron unas horas respecto de la corrida anterior, así que algunos totales difieren en una o dos detenciones.

## Cómo se comprueba una calibración declarada (D6, opción a)

Se probaron tres formas de leer los tramos de marcha, y solo la tercera separa al camión I del K:

| Forma | Camión I (declarada 5,0) | Camión K (declarada 6,0) | |
|---|---|---|---|
| De punta a punta entre cargas | 6,4 a 57 | 6,2 a 74 | No sirve: una carga que el equipo no vio queda dentro del tramo |
| Suma de los tramos entre detenciones | 4,4 a 5,0 | 4,8 a 6,5 | Acepta al K en una ventana |
| **Mediana de los tramos largos** | 4,72, 4,76, 4,95 | 4,90, 4,57, 4,74 | Acepta al I y rechaza al K en todas |

La que quedó: por cada tramo entre dos detenciones consecutivas, sin huecos de más de 10 minutos y con 20 L o más quemados, litros del motor sobre puntos que bajó el nivel; la mediana de esos tramos, con un mínimo de cinco. Está comprobada si queda a 15 % o menos de la declarada.

El margen del camión K en la ventana más reciente es estrecho: 4,90 contra un límite de 5,10.

## Calibración por ventana

De las 18 ventanas con contador y calibración, 9 quedan comprobadas.

| Camión | Litros por punto (y lo que dan los tramos de marcha), de la ventana más reciente a la más antigua | Comprobada |
|---|---|---|
| B | 4,46 (4,50), 5,15 (4,90) | Sí, sí |
| G | 5,31 (4,72), 6,04 (4,56), 6,48 (5,09), 5,6 declarada (4,63) | Sí, sí, no, no |
| H | 5,72 (5,27), 5,63 (5,50) | Sí, sí |
| I | 5 declarada (4,72), 5 declarada (4,76), 5 declarada (4,95), 5 declarada (sin marcha suficiente), 5 declarada (sin marcha suficiente) | Sí, sí, sí, no, no |
| K | 6 declarada (4,90), 6 declarada (4,57), 6 declarada (—), 6 declarada (—), 6 declarada (4,74) | No en las cinco |

Los camiones C y J tienen calibración declarada y no envían el contador del motor: no hay con qué comprobarla, y sin contador el método ya no confirmaba.

## Control: detenciones sin baja

De las 1.370 detenciones evaluables sin baja, el balance confirmaría **3** (antes 15). Otras 10 tendrían faltante sobre el umbral, pero su calibración no está comprobada y ya no pueden confirmarse.

| Camión | Detenciones sin baja | Con faltante y calibración comprobada | Con faltante, calibración sin comprobar |
|---|---|---|---|
| B | 161 | 1 | 0 |
| G | 313 | 2 | 2 |
| H | 323 | 0 | 0 |
| I | 338 | 0 | 0 |
| K | 235 | 0 | 8 |

Las 3 que quedan son las de lectura alterada (dos del camión G y una del B), que la guarda no toca. La spec contaba 12 de 15 por calibración; en esta corrida son 10 de 13, porque en el camión G la ventana se corrió y dos detenciones dejaron de dar faltante.

## Desviaciones del método

0 confirmadas, 26 por analizar, 12 descartadas. Ninguna cambia de estado por la guarda: no había confirmadas.

## Lo que cuesta: extracciones simuladas

En las ventanas con contador y calibración (165 detenciones por tamaño):

| Extracción | Confirmada antes | Confirmada con la guarda | Por analizar por calibración sin comprobar |
|---|---|---|---|
| 30 L | 9 | 6 | 6 |
| 50 L | 37 | 24 | 13 |
| 80 L | 47 | 31 | 17 |

Lo que deja de confirmarse está en las ventanas sin comprobar: las cinco del camión K, dos del G y dos del I. Esas detenciones quedan a la vista de Booster con sus litros.

---

# Tras la Entrega 1 — el balance usa la lectura estable más cercana (versión 8)

Corrida el 2026-12-07 con el mismo script. El argumento `--alcance-h` fija hasta dónde busca el balance su referencia; con `--alcance-h 2.5` se reproduce el método anterior.

## Alcance: 6 horas (D1)

Medido con 6, 12 y 24 horas, en las ventanas con contador del motor:

| Alcance | Balance calculable | Control: camión B | Camión G | Camiones H e I | Camión K |
|---|---|---|---|---|---|
| Franja fija (Entrega G) | 546 | 1 | 2 | 0 | 0 |
| **6 horas** | 721 | 1 | 2 | 0 | 0 |
| 12 horas | 855 | 1 | 6 | 0 | 0 |
| 24 horas | 998 | 1 | 12 | 0 | 0 |

Las columnas de control cuentan detenciones sin baja con faltante sobre el umbral, en ventanas con calibración comprobada. Con 12 y 24 horas sube en el camión G, así que queda en 6 horas. Estas tres corridas son anteriores a la regla de la carga no vista (abajo).

## Una regla que salió de la medición: la carga que el equipo no vio

Con la referencia más lejos puede haber una pausa sin datos en el medio. En una detención del camión K el nivel pasó de 35 % a 100 % dentro de la pausa y el balance la descartó con −423 L. Regla agregada: con una referencia fuera de la franja fija, si el nivel de después supera al de antes en 8 puntos o más (lo que el método llama carga), el balance no se cuadra y la detención queda «por analizar» por carga cercana. No aplica cuando las dos referencias están en la franja fija: ahí el resultado es el de siempre.

## Cobertura del balance (ventanas con contador del motor)

| | Entrega G | Entrega 1 |
|---|---|---|
| Balance calculable | 546 (38 %) | 711 (50 %) |
| Sin datos | 632 (44 %) | 458 (32 %) |
| Carga cercana | 255 (18 %) | 265 (18 %) |

Meta del criterio 1: 60 %. Queda en 50 %.

## Extracciones simuladas (ventanas con contador y calibración, 165 por tamaño)

| Extracción | Entrega G | Entrega 1 | Meta del criterio 2 |
|---|---|---|---|
| 30 L | 6 | 9 | — |
| 50 L | 24 (15 %) | 30 (18 %) | 40 % |
| 80 L | 31 (19 %) | 42 (25 %) | 50 % |

De las 165 de 80 L, 61 siguen sin datos, 27 con carga cercana y 27 en ventanas con la calibración sin comprobar. Las metas del criterio 2 se escribieron antes de la guarda de calibración, que por sí sola bajó las confirmadas de 47 a 31.

## Control: detenciones sin baja

| Camión | Detenciones sin baja | Con faltante y calibración comprobada | Entrega G |
|---|---|---|---|
| B | 161 | 1 | 1 |
| G | 312 | 2 | 2 |
| H | 326 | 0 | 0 |
| I | 338 | 0 | 0 |
| K | 235 | 0 | 0 |

Con la calibración sin comprobar hay otras 15 (13 del camión K, 2 del G), que no pueden confirmarse.

## Desviaciones del método, una por una

Comparadas contra el método anterior sobre las mismas series: 0 confirmadas antes y después. Las 12 descartadas siguen descartadas, con los mismos litros. De las 28 por analizar cambia una: la del camión K con la carga no vista, que pasa de «sin datos» a «carga cercana».

---

# Tras la Entrega 2 — una subida chica es carga solo si se sostiene (versión 9)

Corrida el 2026-12-07, dos veces sobre las mismas ventanas: con `--sin-validar-subidas` (el método de la Entrega 1) y sin el argumento (el método nuevo).

## Cargas detectadas (ventanas con contador del motor)

| | Antes | Después |
|---|---|---|
| Cargas detectadas | 170 | 141 |
| Subidas que dejan de contar como carga | — | 29 (camión B 13, G 14, H 1, I 1) |
| Subidas de menos de 15 puntos que no se sostienen y siguen contando | 38 | 10 |

Las 10 que siguen contando son del camión B, en ventanas con contador pero sin calibración: sin litros por punto no se puede sumar lo que quemó el motor, y ahí el método no cambia. En las ventanas con contador y calibración no queda ninguna (criterio 5). En todo el período no hay cargas registradas, así que no se pudo medir que una carga registrada confirme la subida; lo cubre un test.

## Una regla que salió de la medición: la lectura sigue alterada

En la primera corrida, la subida que no era carga pasaba a ser una detención normal y las detenciones siguientes volvían a evaluarse. El control empeoró: de 3 a 10 detenciones sin baja con faltante, una de ellas en el camión I, que no tenía ninguna. La subida no era combustible, pero la lectura alrededor sí estaba alterada. Regla agregada: una subida que no se sostiene deja de ser carga para la lista de cargas y para la calibración, y las detenciones que le siguen se dejan fuera el mismo tiempo que tras una carga.

## Control: detenciones sin baja

| Camión | Con faltante y calibración comprobada, antes | Después | Con faltante y calibración sin comprobar, antes | Después |
|---|---|---|---|---|
| B | 1 | 1 | 0 | 0 |
| G | 2 | **4** | 2 | 0 |
| H | 0 | 0 | 0 | 0 |
| I | 0 | 0 | 0 | 0 |
| K | 0 | 0 | 12 | 12 |

**En el camión G el control no pasa tal como está escrito.** El total de detenciones con faltante es el mismo, 4; que sean las mismas una por una se infiere de los totales, la retrospectiva no las lista. Dos estaban en una ventana cuya calibración medida (6,48 L por punto) quedaba a más de 15 % de la declarada (5,6) y por eso no podían confirmar. Sin las subidas falsas esa ventana da 6,39, entra en el margen y queda comprobada. Los tramos de marcha de esa ventana dan 5,05, a 21 % de la calibración medida.

## Corrección de la guarda (decisión del PO del 2026-12-07)

La calibración medida en el camión ahora también se compara con los tramos de marcha de la ventana: a más de 15 % queda sin comprobar. Sin tramos suficientes para comparar, queda como antes. Tercera corrida, el mismo día:

| Camión | Calibración medida · tramos de marcha, por ventana | Con faltante y calibración comprobada | Con faltante y calibración sin comprobar |
|---|---|---|---|
| B | 4,28 · 4,50 — 5,11 · 4,85 | 1 | 0 |
| G | 5,41 · 4,72 — 6,04 · 4,56 (sin comprobar) — 6,39 · 5,05 (sin comprobar) | **0** | 4 |
| H | 5,66 · 5,44 — 5,63 · 5,50 | 0 | 0 |
| I | declarada | 0 | 0 |
| K | declarada, sin comprobar | 0 | 12 |

**El control pasa en los cinco camiones**: 1 detención sin baja con faltante entre 1.377, contra 3 en la línea base. El costo: las ventanas con calibración comprobada bajan de 10 a 8, y la extracción simulada confirmada baja con ellas (80 L: 42 de 165; 50 L: 35 de 165; 30 L: 6 de 165). Las desviaciones reales no cambian: 0 confirmadas, 27 por analizar, 12 descartadas.

En el camión G los tramos de marcha dan menos litros por punto que los ciclos entre cargas en las tres ventanas (13 %, 25 % y 21 % menos). No se sabe cuál de las dos medidas es la correcta; mientras no coincidan, el balance no confirma.

Las tablas de «Control» y «Lo demás no se mueve» de esta sección son de la segunda corrida, antes de la corrección.

## Calibración de un mes a otro

| Camión | Antes (de la ventana más reciente a la más antigua) | Después |
|---|---|---|
| B | 4,46 · 5,15 | 4,28 · 5,11 |
| G | 5,31 · 6,04 · 6,48 | 5,41 · 6,04 · 6,39 |
| H | 5,72 · 5,63 | 5,66 · 5,63 |

Se mueve poco: la diferencia entre meses baja en G (1,17 a 0,98) y en H (0,09 a 0,03), y sube en B (0,69 a 0,83).

## Variante sin contador del motor (D4)

Sin contador el método no cambió. En esas ventanas hay 180 subidas detectadas como carga; mirando solo el nivel, 73 no se sostienen una hora después (57 de menos de 15 puntos). Esa cuenta sobrestima, porque sin contador no se puede sumar lo que quemó el motor: una carga chica real seguida de una hora de marcha se vería igual. Sin cargas registradas no hay cómo separar los dos casos.

## Lo demás no se mueve

| | Antes | Después |
|---|---|---|
| Desviaciones: confirmadas / por analizar / descartadas | 0 / 27 / 12 | 0 / 27 / 12 |
| Balance calculable | 705 de 1.437 | 706 de 1.460 |
| Extracción simulada de 80 L confirmada | 43 de 165 | 46 de 165 |
| Extracción simulada de 50 L confirmada | 35 de 165 | 37 de 165 |
| Extracción simulada de 30 L confirmada | 7 de 165 | 6 de 165 |

---

# Tras la Entrega 3 — la recuperación se mira hasta 90 minutos (versión 10)

Corrida el 2026-12-07 a las 11:50 y 11:54 (hora de Santiago), una detrás de la otra: con `--sin-recuperacion-tardia` (el método de la Entrega 2 con la guarda corregida) y sin el argumento (el método nuevo). Las ventanas de 30 días se cuentan desde la hora de la corrida: dos corridas separadas por horas no son comparables en la simulación (ver «Una advertencia sobre la medición»).

## Candidatas

| | Antes | Después |
|---|---|---|
| Candidatas, todas las ventanas | 39 | 28 |
| Candidatas, ventanas con contador | 23 | 12 |
| Confirmadas / por analizar / descartadas | 0 / 27 / 12 | 0 / 26 / 2 |

Por camión, antes → después: B 6 → 4, C 6 → 6, E 10 → 10, G 14 → 5, H 2 → 2, K 1 → 1.

De las 11 que dejan de ser candidatas, 10 eran de las que el balance ya descartaba y 1 de las que quedaban por analizar. Ninguna estaba confirmada.

## Criterio 6: quedan 11 candidatas cuyo nivel vuelve, 9 con una carga en medio

La retrospectiva mide la vuelta del nivel sin detenerse en las cargas. Con esa medida, 11 de las 28 candidatas todavía recuperan la mitad de la baja entre 30 y 90 minutos. En 9 hay una carga detectada dentro de esos 90 minutos (C 1, E 5, G 3) y el método no mira más allá de una carga, como dice la spec. Seis de esas nueve son de camiones sin contador del motor, donde las subidas chicas no se validan (D4): no se sabe si esas cargas son reales. Las otras 2 (B 1, K 1) quedan justo bajo la mitad con la cuenta del método, que suma el consumo lectura por lectura; la de la retrospectiva suma el de todo el tramo y sobrestima.

## Dos reglas que salieron de la medición

1. **La lectura sigue alterada.** En la primera corrida la detención que recuperaba tarde dejaba de ser candidata y dejaba también de limitar las referencias del balance de las demás. El control subió de 1 a 3 detenciones sin baja con faltante, las dos nuevas en el camión G. Regla agregada: una baja que el nivel devuelve tarde no es candidata, pero las referencias de otra detención no la cruzan y sigue fuera del balance acumulado, como antes.
2. **El consumo se suma lectura por lectura.** La primera versión sumaba lo que quemó el motor en todo el tramo a un nivel tomado a la mitad. Eso sobrestima la vuelta del nivel.

## Control: detenciones sin baja

Igual que antes de la entrega, camión por camión: B 1, G 0, H 0, I 0, K 0 (1 entre 1.378). Con calibración sin comprobar: G 4, K 12.

## Sensibilidad

| Extracción simulada (165 detenciones, ventanas con contador) | Confirmadas antes | Después | No candidatas antes | Después |
|---|---|---|---|---|
| 30 L | 6 | 6 | 52 | 59 |
| 50 L | 31 | 30 | 9 | 20 |
| 80 L | 39 | 39 | 3 | 8 |

La spec pedía que la sensibilidad no bajara. Con 80 L y 30 L no baja; con 50 L se pierde 1 confirmada de 31. Más detenciones simuladas dejan de ser candidatas (con 50 L, de 9 a 20), pero casi todas eran de las que no llegaban a confirmarse: sin dato, con una carga cerca o descartadas.

## Una advertencia sobre la medición

Una corrida anterior del mismo día comparó un «antes» de las 10:20 con un «después» de las 11:10 y dio 35 → 32 con 50 L y 42 → 41 con 80 L. La diferencia era sobre todo de la hora: al correr el «antes» de nuevo a las 11:50 dio 31 y 39. Para comparar la simulación, el antes y el después se corren seguidos.

## Balance calculable

704 de 1.461 antes y después: la Entrega 3 no lo toca.
