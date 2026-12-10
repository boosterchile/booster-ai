# Spec — Que las dos medidas de calibración del combustible midan lo mismo

**Slug:** `calibracion-combustible-dos-medidas`
**Pedido:** PO, 2026-12-08: «Revisa la diferencia de calibración» del camión G y, visto el resultado, «Sí, escribe la spec».
**Estado:** aceptada por el PO el 2026-12-09, con la opción recomendada en D1, D2, D3 y D4. El 2026-12-10, vista la medición de la Entrega 0 (`linea-base.md`), el PO cambió D2 a «solo el Cambio 1»: la recta no se construye.
**No cambia:** el margen de 15 % de la guarda de calibración; los umbrales de confirmación y de candidata; la regla D1 de `.specs/desviacion-combustible-confiable` (el cliente ve solo lo confirmado); el balance; lo que el método hace con los camiones sin contador del motor.
**Se apoya en:** `.specs/metodo-combustible-cobertura` (la guarda de calibración, Mejora 0, y la retrospectiva con que se mide).

## Problema

La guarda de calibración (Mejora 0 de `metodo-combustible-cobertura`) deja confirmar al balance solo si dos medidas de los litros por punto de nivel coinciden dentro de 15 %:

- **Ciclos entre cargas**: lo que quemó el motor entre dos cargas sobre lo que bajó el nivel; la mediana de los ciclos.
- **Tramos de marcha**: lo mismo en cada tramo largo entre dos detenciones; la mediana de los tramos.

En el camión G no coinciden en ninguna ventana (los tramos dan 13 %, 25 % y 21 % menos; `linea-base.md` de `metodo-combustible-cobertura`), dos ventanas quedan «sin comprobar» y el balance no confirma en ellas. No se sabía cuál de las dos medidas estaba bien.

Revisión del 2026-12-08 sobre la telemetría de producción, solo lectura: 87 días del camión G y tres ventanas de 30 días de los cinco camiones con contador del motor (B, G, H, I, K). **Las dos medidas están sesgadas, en sentidos opuestos.**

### 1. Los ciclos que parten con el estanque lleno dan de más

Después de 7 de las 17 cargas a lleno del camión G, el nivel se queda en 99–100 % mientras el motor quema entre 75 y 140 L. El ciclo cuenta esos litros sin que el nivel haya bajado:

| Ciclos del camión G (87 días) | Litros por punto |
|---|---|
| Parten en 100 % | 5,9 a 10,4 |
| Parten bajo 95 % | mediana 5,2 |

Por bandas de nivel, en los mismos 87 días: entre 10 % y 90 % el camión gasta de 4,3 a 7,6 L por punto; entre 90 % y 100 %, 12,2.

### 2. La mediana de los tramos de marcha da de menos

La lectura del camión G se mueve unos 2 puntos por tramo sin que el consumo lo explique, y hay 50 detenciones con saltos de 5 puntos o más con el motor apagado. El método toma los tramos con al menos 20 L quemados y al menos 1 punto de baja y saca la mediana de litros sobre puntos. Con esa lectura, la mediana queda baja. Los mismos tramos, mirados de otra forma:

| Tramos del camión G (87 días) | Litros por punto |
|---|---|
| Mediana del método | 4,7 |
| Recta ajustada: baja = litros del motor / 5,25 + 0,4 puntos | 5,25 |
| Litros totales sobre baja total, tramos de 20 a 50 L | 5,4 |
| Litros totales sobre baja total, tramos de 50 a 100 L | 5,6 |

La recta separa dos cosas que la mediana mezcla: lo que vale un punto (la pendiente) y una baja fija por tramo que no depende del consumo (0,4 puntos en G y 0,5 en B; cerca de cero en H e I). Esa baja fija pesa más en los tramos cortos y empuja la mediana hacia abajo.

### 3. El valor probable coincide con lo declarado

Para el camión G las medidas corregidas dan entre 5,2 y 5,5 L por punto. La capacidad declarada es 560 L, o sea 5,6.

## Qué se propone

Dos cambios al cálculo de la calibración; la guarda y su margen quedan igual.

### Cambio 1 — El ciclo parte cuando el nivel ya dejó el tope

Un ciclo entre cargas empieza en la primera franja de 10 minutos con lecturas cuyo nivel está bajo 95 %, no una hora después de la carga a lleno. Lo que el motor quema con el nivel pegado arriba queda fuera del ciclo. Si el nivel no baja de 95 % antes de la carga siguiente, no hay ciclo.

De paso, un ciclo que hoy se pierde porque no hay lecturas en sus primeros 10 minutos se recupera en la primera franja que sí las tenga.

### Cambio 2 — La marcha se mide con una recta, no con la mediana

**Descartado el 2026-12-10** (ver «Qué dio, medido con la retrospectiva»). Queda escrito como lo que se propuso.

Con los tramos entre detenciones sin hueco de datos, que parten bajo 95 % y no vienen de una carga, se ajusta la recta `baja = litros del motor / litros por punto + baja fija`, dejando fuera los tramos que se alejan más de tres veces el ruido. Los litros por punto de la marcha son la pendiente. Entran también los tramos cortos y los que no bajaron: son los que permiten medir la baja fija.

### Qué daría, medido

Con una réplica del método escrita para esta revisión (no es el código del método; la Entrega 0 lo mide con la retrospectiva):

| Camión | Ventana | Hoy: ciclos · marcha | Diferencia | Propuesto: ciclos · marcha | Diferencia |
|---|---|---|---|---|---|
| G | 0 | 5,31 · 4,72 | 11 % | 5,29 · 5,06 | 4 % |
| G | 1 | 5,85 · 4,43 | 24 % | 5,46 · 4,73 | 13 % |
| G | 2 | 6,51 · 5,14 | 21 % | 5,86 · 5,88 | 0 % |
| B | 1 | 4,39 · 4,50 | 3 % | 4,58 · 5,26 | 13 % |
| B | 2 | 5,06 · 4,93 | 3 % | 5,00 · 5,05 | 1 % |
| H | 0 | 5,78 · 5,51 | 5 % | 5,74 · 5,55 | 3 % |
| H | 1 | 5,62 · 5,50 | 2 % | 5,68 · 5,47 | 4 % |
| I | 0 | sin ciclos · 4,72 | — | 5,09 · 4,65 | 9 % |
| I | 1 | sin ciclos · 4,77 | — | 5,08 · 5,09 | 0 % |

En el camión G las tres ventanas pasan a coincidir dentro de 15 %. En el camión I aparecen ciclos donde hoy no hay (8 y 9 contra 2). El camión B se acerca al margen en una ventana (de 3 % a 13 %). El camión K queda sin calibración medida, como hoy: no junta tres ciclos y su contador llega incompleto.

### Qué dio, medido con la retrospectiva (2026-12-10)

La Entrega 0 midió las tres variantes con el código del método (`linea-base.md`):

- **Los dos cambios:** el control sube en los camiones G y K (de 0 a 1 detención sin baja confirmada en cada uno) y una ventana comprobada del camión B deja de estarlo. No cumple los criterios 1 y 4.
- **Solo la recta:** peor para el control (2 en G, 1 en K). No cumple.
- **Solo el Cambio 1:** cumple los cinco criterios. El control no cambia en ningún camión, el camión G gana una ventana comprobada de las dos que le faltaban y el camión K sigue sin comprobar.

Por D4, los dos cambios juntos no se fusionan. El PO eligió hacer solo el Cambio 1 (D2).

## Riesgo principal

**Que el camión G quede «comprobado» puede empeorar el control.** En la Entrega 2 de `metodo-combustible-cobertura` una ventana del camión G quedó comprobada y las detenciones sin baja con faltante subieron de 2 a 4; se corrigió haciendo más estricta la guarda. La lectura de ese camión se mueve sola, y una calibración bien medida no arregla eso.

Por eso el criterio que manda es el control, no que el camión G quede comprobado. Si con los dos cambios el control empeora, la entrega no se fusiona y el camión G sigue «sin comprobar», que es el lado seguro.

## Decisiones del PO

El PO eligió la opción recomendada en las cuatro (2026-12-09). Las alternativas quedan escritas como lo que se descartó.

**D1 — Desde dónde parte el ciclo.**
- **(Recomendada)** Bajo 95 %, el mismo valor que hoy define «estanque lleno».
- Bajo 90 %: más margen contra el tope, menos ciclos.

**D2 — Cómo se mide la marcha.**
- La recta del Cambio 2. Fue la recomendada y la elegida el 2026-12-09; la medición de la Entrega 0 mostró que empeora el control y el PO la descartó el 2026-12-10.
- **(Elegida el 2026-12-10)** Dejar la mediana y hacer solo el Cambio 1: en la réplica el camión G queda a 11 %, 19 % y 12 %; una ventana sigue sin comprobar.

**D3 — Cuántos días usa la calibración.**
- **(Recomendada)** Los 30 días de la ventana, como hoy.
- 90 días: más estable (G: 5,41 de ciclos y 5,31 de marcha), pero la calibración tarda más en ver un cambio de estanque o de equipo, y es otro cambio de contrato del trabajo.

**D4 — Qué pasa si el control empeora.**
- **(Recomendada)** No se fusiona; se informa al PO con la medición.
- Fusionar igual y dejar al camión G fuera del balance por otra regla: es otra spec.

## Contratos que cambian

- `packages/fuel-deviation`: el cálculo de `litersPerPoint` (fuente `truck`) y de `cycles`. `drivingLitersPerPoint` no cambia (D2). Los nombres y tipos de `Calibration` no cambian.
- `VERSION_METODO_COMBUSTIBLE` pasa a 12: los análisis v11 cuentan como ausentes hasta la corrida siguiente del Scheduler `analisis-combustible`. (La propuesta decía 11; esa versión la tomó `.specs/desviaciones-borde-ventana` mientras esta spec esperaba.)
- Sin migraciones, sin cambios en la API ni en los textos de la interfaz.

## Entregas

**Entrega 0 — Medición.** La retrospectiva (`scripts/db/retrospectiva-combustible.sh`) midió el método con y sin cada cambio, el «antes» y el «después» seguidos. El resultado está en `linea-base.md` de esta spec. Hecha el 2026-12-10, sin cambio de comportamiento en producción. Del código de medición queda en el repositorio el argumento `--ciclos-desde-el-tope`, que mide el método anterior al Cambio 1; el de la recta se descartó con ella.

**Entrega 1 — El Cambio 1.** TDD con rojo exhibido (dominio crítico): un ciclo que parte en 100 % con el nivel pegado y un ciclo sin lecturas en sus primeros 10 minutos. Versión 12. Se fusiona porque la Entrega 0 cumple los criterios con esta variante. Cierra la spec.

## Criterios de éxito

Medidos con la retrospectiva, ocho ventanas de 30 días, «antes» y «después» seguidos:

1. **Control:** las detenciones sin baja con faltante sobre el umbral, en ventanas con calibración comprobada, no suben en ningún camión (hoy B 1, G 0, H 0, I 0, K 0).
2. **Sensibilidad:** las extracciones simuladas de 50 L y 80 L confirmadas no bajan (hoy 30 y 39).
3. **Desviaciones reales:** ninguna confirmación nueva que el PO no haya visto antes de fusionar.
4. **Coincidencia:** en los camiones B, H e I ninguna ventana hoy comprobada deja de estarlo.
5. **Estabilidad:** la diferencia entre meses de los litros por punto de cada camión no sube.

Las cifras «hoy» de los criterios 1 y 2 se midieron con la versión 10 del método. La Entrega 0 las mide de nuevo con la versión 11, y ese «antes» es el que vale para comparar.

Que el camión G quede comprobado es el resultado esperado, no un criterio.

## Límites de la evidencia

- Las cifras de «Qué daría» salen de una réplica en Python del cálculo, no del código del método; difieren en centésimas de `linea-base.md` de `metodo-combustible-cobertura` porque las ventanas se cuentan desde la hora de la corrida.
- Tres ventanas por camión, cinco camiones. El camión B tiene una ventana casi vacía y el H solo dos.
- Por qué el nivel del camión G se queda en el tope o se mueve detenido no se sabe. Tras 10 cargas que llegan a 97–99 % el nivel cae 15 a 30 puntos en una hora con unos 10 L quemados; dos estanques comunicados con la medición en uno es una inferencia, sin confirmar en el camión.
- No hay cargas registradas del camión G en el período para contrastar los litros.

## Fuera de alcance

- Tratar distinto a los camiones cuya lectura se mueve sola.
- Corregir la capacidad declarada de cualquier camión.
- La calibración de los camiones sin contador del motor.
- El margen de la guarda y los umbrales del método.
