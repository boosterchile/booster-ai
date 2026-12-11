# Línea base — las dos medidas de calibración (método versión 11)

Medición de la Entrega 0 de `spec.md`, con `scripts/db/retrospectiva-combustible.sh` sobre la telemetría de producción, solo lectura: 11 camiones con equipo, 8 ventanas de 30 días hacia atrás, cinco de ellos con contador del motor (B, G, H, I, K). Los camiones van con una letra.

Cada variante se compara con un «antes» corrido justo antes, porque las ventanas se cuentan desde la hora de la corrida. Las cifras son de las ventanas con contador del motor.

| Variante | «Antes» | «Después» |
|---|---|---|
| Solo la recta (Cambio 2) | 2026-12-09 22:58 | 2026-12-09 22:48 |
| Los dos cambios | 2026-12-09 22:58 | 2026-12-09 23:03 |
| Solo los ciclos (Cambio 1) | 2026-12-10 15:01 | 2026-12-10 15:09 |

Horas de Santiago. La variante «solo la recta» se corrió 10 minutos antes de su «antes».

## Resultado contra los criterios

| Criterio | Solo la recta | Los dos cambios | Solo los ciclos |
|---|---|---|---|
| 1. Control por camión (B, G, H, I, K) | 1, 0, 0, 0, 0 → 1, **2**, 0, 0, **1** | 1, 0, 0, 0, 0 → 1, **1**, 0, 0, **1** | 1, 0, 0, 0, 0 → 1, 0, 0, 0, 0 |
| 2. Simuladas confirmadas, 50 L · 80 L | 33 · 42 → 45 · 54 | 33 · 42 → 46 · 59 | 36 · 47 → 39 · 54 |
| 3. Desviaciones reales confirmadas | 0 → 0 | 0 → 0 | 0 → 0 |
| 4. Ventanas comprobadas de B, H e I | B pierde la ventana 1 | B pierde la ventana 1 | ninguna se pierde |
| 5. Diferencia entre meses (medida en el camión) | sin cambio en los ciclos | G 0,79 → 0,49 | G 0,80 → 0,30 · B 1,01 → 0,92 · H 0,11 → 0,07 |
| **Cumple** | **No** (criterios 1 y 4) | **No** (criterios 1 y 4) | **Sí** |

El control es sobre 1.417 detenciones sin baja en las dos primeras variantes y sobre 1.427 en la tercera.

## Por qué la recta empeora el control

- **Camión G:** con los dos cambios las tres ventanas con ciclos quedan comprobadas (5,35 contra 5,33; 5,36 contra 4,96; 5,84 contra 6,49), y una detención donde no pasó nada sale confirmada (dos con la recta sola). Es el riesgo que la spec ponía primero.
- **Camión K:** la recta sube su medida de marcha (5,38 y 5,16) hasta quedar a menos de 15 % de los litros por punto declarados (6,0). Dos ventanas pasan a comprobadas con una capacidad declarada que está en duda, y aparece una detención de control confirmada.
- **Camión B:** en la ventana 1 la marcha pasa de 4,50 a 5,16 y los ciclos dan 4,20: 23 % de diferencia, y la ventana deja de estar comprobada.
- **Con pocos tramos la recta es inestable:** en la ventana más antigua del camión G da 10,8 litros por punto.

## Solo los ciclos, por camión

Litros por punto medidos en los ciclos · medidos en la marcha (ciclos usados). «Sí» es calibración comprobada.

| Camión | Ventana | Antes | | Solo los ciclos | |
|---|---|---|---|---|---|
| B | 1 | 4,05 · 4,50 (5) | sí | 4,20 · 4,50 (8) | sí |
| B | 2 | 5,06 · 4,97 (8) | sí | 4,99 · 4,97 (13) | sí |
| B | 3 | sin ciclos · 3,95 (2) | no | 4,12 · 3,95 (6) | sí |
| B | 4 | sin ciclos · 4,07 (0) | no | 4,07 · 4,07 (3) | sí |
| G | 0 | 5,41 · 4,77 (9) | sí | 5,35 · 4,77 (10) | sí |
| G | 1 | 5,50 · 4,35 (5) | no | 5,36 · 4,35 (8) | no |
| G | 2 | 6,21 · 5,22 (5) | no | 5,65 · 5,22 (6) | sí |
| G | 3 | declarado 5,60 · 5,39 (1) | sí | declarado 5,60 · 5,39 (2) | sí |
| H | 0 | 5,60 · 5,31 (5) | sí | 5,74 · 5,31 (8) | sí |
| H | 1 | 5,71 · 5,50 (7) | sí | 5,67 · 5,50 (9) | sí |
| I | 0 | declarado 5,00 · 4,64 (1) | sí | 5,02 · 4,64 (7) | sí |
| I | 1 | declarado 5,00 · 4,74 (1) | sí | 5,09 · 4,74 (10) | sí |
| I | 2 | declarado 5,00 · 4,85 (0) | sí | declarado 5,00 · 4,85 (0) | sí |

El camión K no cambia: sigue con los litros por punto declarados y sin comprobar en sus cinco ventanas.

## Totales de «solo los ciclos»

| | Antes | Solo los ciclos |
|---|---|---|
| Ventanas con calibración | 19 de 22 | 21 de 22 |
| Ventanas con calibración comprobada | 9 | 12 |
| Balance calculable | 747 | 783 |
| Detenciones de control confirmadas | 1 de 1.426 | 1 de 1.427 |
| Detenciones de control sin comprobar | 14 | 13 |
| Desviaciones: confirmadas · por analizar · descartadas | 0 · 9 · 2 | 0 · 9 · 3 |
| Extracción simulada de 30 L confirmada | 7 de 168 | 8 de 188 |
| Extracción simulada de 50 L confirmada | 36 de 168 (21,4 %) | 39 de 188 (20,7 %) |
| Extracción simulada de 80 L confirmada | 47 de 168 (28,0 %) | 54 de 188 (28,7 %) |

La desviación que pasa de «por analizar» a «descartada» es del camión B.

## Límites

- «Solo los ciclos» es una sola pareja de corridas. Entre el 9 y el 10 de diciembre el «antes» se movió sin cambiar el método: comprobadas de 8 a 9, 50 L de 33 a 36, 80 L de 42 a 47.
- Hay más detenciones simuladas con el cambio (188 contra 168) porque hay más ventanas con calibración: en proporción, la extracción de 50 L confirmada baja siete décimas de punto y la de 80 L sube siete.
- La medición se corrió con el cambio como opción apagada por defecto. El código que se fusiona lo deja encendido; el cálculo es el mismo.
- La variante «solo la recta» y su código no quedan en el repositorio: la recta se descartó.
