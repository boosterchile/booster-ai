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
