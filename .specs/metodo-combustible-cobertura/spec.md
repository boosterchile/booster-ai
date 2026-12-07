# Spec — Que el método de combustible alcance más detenciones

**Slug:** `metodo-combustible-cobertura`
**Pedido:** PO, 2026-12-07: «deberías evaluar el método en profundidad» y, vista la evaluación, «Sí, escríbela» a la spec de las tres mejoras.
**Estado:** aceptada por el PO el 2026-12-07 («Sí, como vienen»): D1 a D5 con la opción recomendada. **Enmendada el 2026-12-07** a pedido del PO («Sí, actualízala»), tras la línea base de la Entrega 0: se agrega la guarda de calibración (Mejora 0) y se reformula el control. La guarda, el control nuevo y D6 con la opción recomendada quedaron aceptados el mismo día («Sí, la recomendada»).
**Línea base:** `linea-base.md`, generada con `scripts/db/retrospectiva-combustible.sh`. Donde sus cifras difieren de las de «Problema», manda la línea base.
**No cambia:** la regla D1 de `.specs/desviacion-combustible-confiable` (el cliente ve solo lo confirmado); los umbrales de confirmación (`max(30 L, 25 % de lo que quemó el motor)`); el umbral de candidata; el balance del período; lo que el método hace con los camiones sin contador del motor o sin calibración.
**Se apoya en:** `.specs/desviacion-combustible-confiable` (el método), `.specs/informe-combustible-descargable` (la evidencia guardada y el informe), `.specs/balance-en-la-detencion` (el intento anterior, detenido).

## Problema

Evaluación del 2026-12-07 sobre la telemetría de producción, solo lectura: los 11 camiones con equipo, ocho ventanas de 30 días hacia atrás.

**El método no acusa en falso.** En unos 29 meses-camión con nivel no confirmó ninguna desviación.

**Pero ve poco.** Sobre detenciones reales sin baja se simuló una extracción (bajar el nivel como si salieran 30, 50 u 80 L) y se corrió el método completo. En los cinco camiones con contador del motor:

| Extracción simulada | Confirmada | Descartada o no candidata | Sin datos para el balance | Carga cercana |
|---|---|---|---|---|
| 30 L | 9 de 105 | 57 | 28 | 11 |
| 50 L | 27 de 90 | 10 | 39 | 14 |
| 80 L | 33 de 89 | 3 | 39 | 14 |

Cuando el balance se puede calcular, acierta: 33 de 36 extracciones de 80 L y 27 de 37 de 50 L. La pérdida está antes del balance, en tres lugares.

### 1. El balance solo se calcula en el 39 % de las detenciones evaluables

De 1.269 detenciones evaluables de los camiones con contador (tres ventanas):

| | Detenciones | |
|---|---|---|
| Balance calculable | 494 | 39 % |
| Sin datos en la ventana | 538 | 42 % |
| Carga cercana | 237 | 19 % |

El balance busca el nivel en una franja fija de 30 minutos: entre 2 y 2,5 horas antes de la detención, y entre 2 y 2,5 horas después. Si el camión estaba apagado en esa franja no hay puntos y el balance se rinde (`sin_datos`). Pasa en la primera detención del día, en la última y alrededor de cualquier pausa larga.

### 2. Muchas «cargas» detectadas no son cargas

Una subida de 8 puntos en una detención cuenta como carga. Se midió si la subida seguía ahí entre una y dos horas después, descontando lo que quemó el motor:

| Camión | Cargas detectadas | Subida que no se sostiene |
|---|---|---|
| A | 52 | 31 |
| B | 45 | 15 |
| C | 22 | 3 |
| D | 9 | 1 |

De las 50 que no se sostienen, 45 son subidas de menos de 15 puntos. Cada carga falsa:

- saca del análisis las detenciones de las 4 horas siguientes (en el camión A, el 34 % de las detenciones queda fuera por esto);
- deja en «carga cercana» las detenciones que tiene alrededor;
- corta los ciclos con que se calibran los litros por punto. En el camión B la calibración dio 5,31, 6,04 y 7,01 L por punto en tres meses seguidos. Que la causa sean las cargas falsas es una inferencia; se mide en la Entrega 2.

### 3. La comprobación de recuperación mira muy pronto

Una baja que el nivel recupera sola es lectura, no combustible. El método mira el nivel entre 10 y 30 minutos después de salir. De las 37 candidatas del período, 30 tienen dato una hora después, y en 22 de esas el nivel volvió a subir sin carga. Hoy llegan a Booster como «por analizar».

Es el mismo patrón que detuvo `.specs/balance-en-la-detencion`: el nivel baja con el camión detenido y vuelve entre 30 y 60 minutos después de salir.

### 4. El balance confirma con una calibración que nadie comprobó

La línea base aplicó el balance a las 1.369 detenciones evaluables sin baja (menos de 3 puntos de cambio) de las ventanas con contador. Ahí no pasó nada, y aun así el balance da faltante sobre el umbral en 15. Hoy no llegan a nadie, porque sin baja en la detención no hay candidata. Revisadas una por una:

| Causa | Camión | Detenciones |
|---|---|---|
| La capacidad declarada está mal y el método la usa tal cual | K | 8 |
| La calibración del propio camión se infló un mes | G | 4 |
| La lectura del nivel está alterada en la franja del balance | G (2), B (1) | 3 |

- **Camión K.** No tiene ciclos suficientes para calibrarse, así que el método usa la capacidad declarada: 6 L por punto. En las ocho detenciones el nivel baja entre 31 y 37 puntos mientras el motor quema entre 127 y 169 L: entre 3,9 y 4,8 L por punto. Con 6, cualquier tramo largo muestra 40 a 70 L de faltante.
- **Camión G.** En una ventana la calibración dio 7,01 L por punto, contra 5,31 y 6,04 en las otras y 5,6 según la capacidad declarada. El método ya marca esa diferencia (más de 15 %) para revisar, pero igual confirma con ella. Con 5,6 las cuatro quedan entre 13 y 25 L, bajo el umbral.
- **En los camiones H e I**, con lectura quieta y calibración que coincide con la declarada, no hay ninguna en 661 detenciones. El faltante más alto fue 27 L, contra un umbral de 30.

El riesgo es de hoy: una candidata del camión K que llegue al balance saldría confirmada, con litros falsos, a la vista del cliente. Las mejoras 1 a 3 llevan más detenciones al balance, así que lo aumentan. Por eso la guarda va primero.

## Qué se propone

Una guarda y tres cambios al método, en este orden.

### Mejora 0 — El balance no confirma con una calibración sin comprobar

El balance confirma solo si los litros por punto del camión están **comprobados**:

| Calibración | ¿Comprobada? |
|---|---|
| Medida en el camión (3 ciclos o más) y a 15 % o menos de la declarada | Sí |
| Medida en el camión, sin capacidad declarada con qué comparar | Sí, como hoy |
| Medida en el camión y a más de 15 % de la declarada | No |
| Declarada, sin ciclos suficientes | Según D6 |
| Medida en el camión, pero a más de 15 % de lo que dan los tramos de marcha de la ventana (agregada en la Entrega 2, decisión del PO del 2026-12-07) | No |
| Medida en el camión, sin tramos de marcha suficientes para comparar | Como las filas de arriba |

Con una calibración sin comprobar el balance se calcula igual, pero la detención queda «por analizar» con un motivo propio y los litros a la vista de Booster. El cliente no la ve hasta que Booster la resuelva. Junto al motivo va qué hay que corregir: revisar la capacidad declarada del camión.

No cambia nada para los camiones con calibración comprobada.

### Mejora 1 — El balance usa la lectura estable más cercana

En vez de una franja fija, el balance busca a cada lado de la detención la primera media hora con lecturas de nivel que esté a 2 horas o más:

- **Antes:** la media hora con datos más cercana que termine 2 horas o más antes del inicio de la detención.
- **Después:** la media hora con datos más cercana que empiece 2 horas o más después del fin.
- **Motor:** el contador es acumulado, así que lo que quemó el motor entre las dos referencias sale de restar sus lecturas. No necesita puntos continuos.

La búsqueda se corta, y el balance queda como hoy, si antes de encontrar la referencia:

| Corte | Por qué |
|---|---|
| Aparece una carga, o el tiempo de asentamiento de una | El nivel de cada lado dejaría de ser comparable. Es la regla vigente de carga cercana |
| Aparece otra detención candidata | El faltante no se podría atribuir a una sola detención |
| Se supera la distancia máxima (D1) | Mientras más largo el lapso, más pesa cualquier deriva de la lectura |

Cuando la franja fija de hoy tiene datos, la referencia más cercana es esa misma franja: el resultado no cambia.

El umbral no cambia. Como `25 % de lo que quemó el motor` crece con el lapso, un balance más largo exige más litros para confirmar; no se relaja nada.

### Mejora 2 — Una subida es carga solo si se sostiene

Una subida de 8 a 15 puntos en una detención cuenta como carga solo si entre una y dos horas después el nivel, sumando lo que quemó el motor, conserva al menos la mitad de la subida.

- Una subida de 15 puntos o más sigue siendo carga sin esperar (D3).
- Si no hay lecturas una hora después (el camión se apagó, o la corrida es muy reciente), cuenta como carga, como hoy. En la corrida siguiente se vuelve a mirar.
- Una subida que no se sostiene pasa a ser una detención normal en la que el nivel subió.
- Una carga registrada por la empresa o por Booster a esa hora la confirma como carga, se sostenga o no.

### Mejora 3 — La recuperación se mira hasta 90 minutos

Además de la ventana vigente (10 a 30 minutos después de salir), se mira el nivel entre 30 y 90 minutos después, sumando lo que quemó el motor. Si recupera al menos la mitad de la baja, la detención no es candidata.

- No se mira más allá de una carga: una carga real después de la detención no cuenta como recuperación.
- Sin contador del motor se usa solo el nivel, sin sumar consumo. Es conservador: sin esa suma es más difícil que una baja cuente como recuperada.

## Decisiones del PO

**D1 — Distancia máxima a la que el balance busca su referencia (Mejora 1)**

- **a) 12 horas, y menos si la retrospectiva lo pide (recomendada).** Cubre la noche. La Entrega 1 mide el resultado con 6, 12 y 24 horas y se queda con la mayor que no confirme nada en el control; si ninguna pasa, vuelve al PO.
- b) 6 horas fijas. Más prudente, alcanza menos detenciones.
- c) 24 horas fijas.

**D2 — ¿El balance con referencia lejana confirma igual que el de hoy?**

- **a) Sí: si pasa el control de la retrospectiva, confirma y el cliente lo ve (recomendada).** Es el mismo balance, con la misma regla y un umbral que crece con el lapso. Si quedara solo para Booster, la mejora no le cambia nada al cliente.
- b) Queda «por analizar» con los litros a la vista de Booster durante un período de observación, y después se decide.

**D3 — Qué subidas se validan (Mejora 2)**

- **a) Las de menos de 15 puntos (recomendada).** 45 de las 50 que no se sostienen están ahí; una carga grande sigue apareciendo de inmediato.
- b) Todas. Atrapa las 5 restantes, a cambio de que ninguna carga se vea hasta una hora después.

**D4 — Camiones sin contador del motor (Mejora 2)**

- **a) En la primera entrega no cambian; la Entrega 2 mide una variante con solo el nivel y vuelve con el resultado (recomendada).** Sin contador no se puede descontar lo que se quemó, y una carga chica real se podría perder.
- b) Aplicar desde ya la validación con solo el nivel.

**D6 — Cómo se comprueba una calibración declarada (Mejora 0)** — aceptada: opción a

- **a) Con todos los tramos de marcha de la ventana (recomendada).** Sin esperar ciclos completos entre cargas, se compara lo que quemó el motor con lo que bajó el nivel en los tramos en que el camión anduvo sin cargar. Si esa razón queda a 15 % o menos de la declarada, está comprobada. La entrega lo mide con la retrospectiva: tiene que aceptar al camión I (declarada correcta) y rechazar al K. Si no los separa, se cae a la opción b y se informa al PO.
- b) Una calibración declarada nunca confirma. Simple y segura; el camión I, que hoy sí podría confirmar, deja de hacerlo hasta juntar tres ciclos.
- c) Como hoy: la declarada confirma. Deja el riesgo del punto 4.

**D5 — `.specs/balance-en-la-detencion`**

- **a) Queda como no perseguida (recomendada).** La Mejora 1 ataca el mismo problema, las detenciones sin balance, con el nivel de una hora o más después, que es lo que separó los falsos. La rama `feat/balance-en-la-detencion` se cierra sin fusionar, salvo la comprobación de contacto extraída a una función pura, que no cambia comportamiento y se puede rescatar si hace falta.
- b) Se mantiene abierta.

## Contratos que cambian (si se acepta)

- `packages/fuel-deviation`: `confirm()` busca las referencias (Mejora 1); `detectStops()` o una pasada posterior valida las cargas (Mejora 2); `recovers()` recibe el nivel tardío (Mejora 3). `Stop` y `StopDeviation` ganan los instantes de las referencias del balance.
- `packages/shared-schemas`: un motivo nuevo para «calibración sin comprobar» (Mejora 0); la evidencia del balance guarda cuándo se tomó cada nivel. `VERSION_METODO_COMBUSTIBLE` sube una vez por entrega.
- `packages/fuel-report`: el informe de desviación deja de decir «entre 2 y 2,5 horas» y dice la hora real de cada referencia. La sección «Cómo se decide» del informe del período se ajusta a las tres reglas.
- Booster Fleet y el panel: la lista de cargas detectadas puede traer menos cargas (las que no se sostienen dejan de aparecer). La conciliación con las cargas registradas usa la misma lista.
- Base de datos: sin migración. Las desviaciones guardadas con la versión anterior no se reescriben.

## Entregas

Cada entrega lleva test primero con rojo exhibido (dominio crítico) y la misma retrospectiva antes y después, con el resultado en la Evidencia del PR.

**Entrega 0 — La retrospectiva como script.** Un script de solo lectura, versionado y sin datos de clientes, que repite la evaluación de esta spec: cobertura del balance, cargas que no se sostienen, candidatas, y la simulación de extracciones. Fija la línea base con el método vigente. Hoy esa medición existe solo como script temporal.

**Entrega G — Mejora 0, antes que las demás.** La guarda de calibración, con el motivo nuevo en el esquema y en el panel de Booster. Vuelve a correr la retrospectiva: de las 15 detenciones de control con faltante, las 12 que vienen de la calibración dejan de poder confirmarse. Ese resultado pasa a ser la línea base del control para las entregas siguientes.

**Entrega 1 — Mejora 1.** Con el control (reformulado el 2026-12-07):

- ninguna detención real queda confirmada en las ocho ventanas (hoy: 0), salvo que se revise una por una y se informe al PO antes de fusionar;
- las detenciones que hoy el balance descarta siguen descartadas;
- aplicado a las detenciones evaluables sin baja (menos de 3 puntos) de las ventanas con calibración comprobada:
  - en los camiones sin ninguna en la línea base (hoy H e I), sigue sin haber ninguna;
  - en los demás, la proporción con faltante sobre el umbral no sube respecto de la línea base que deja la Entrega G, camión por camión.

Si el control no pasa con ninguna distancia de D1, se detiene y vuelve al PO.

**Entrega 2 — Mejora 2.** Mide además cuánto se mueve la calibración de un mes a otro, antes y después, y la variante sin contador de D4.

**Entrega 3 — Mejora 3.** Mide cuántas candidatas dejan de serlo y comprueba que la sensibilidad de la simulación no baja.

## Criterios de éxito

1. **Cobertura (Entrega 1):** el balance se puede calcular en el 60 % o más de las detenciones evaluables de los camiones con contador (línea base: 38 %).
2. **Sensibilidad (Entrega 1):** de las extracciones simuladas de 80 L, se confirma la mitad o más (línea base: 47 de 165); de las de 50 L, el 40 % o más (línea base: 37 de 165).
3. **Sin falsos (todas las entregas):** se cumple el control de la Entrega 1, y con calibración sin comprobar ninguna detención queda confirmada (Entrega G). Ninguna entrega se fusiona con una confirmación real nueva que el PO no haya visto.
4. **Sin regresión (Entrega 1):** toda detención con datos en la franja fija de hoy da el mismo estado, motivo y litros. Test con los fixtures existentes.
5. **Cargas (Entrega 2):** de las subidas de menos de 15 puntos que no se sostienen, ninguna cuenta como carga cuando hay lecturas una hora después. Ninguna carga registrada deja de contarse.
6. **Candidatas (Entrega 3):** las candidatas cuyo nivel vuelve entre 30 y 90 minutos dejan de serlo (línea base: 23 de 30 con dato).
7. El informe de una desviación dice la hora real de las dos referencias del balance. No dice «robo» ni nombra equipos o señales fuera de la sección de alcance.
8. `pnpm run ci` en verde en cada entrega, cobertura ≥ 80 % en el código nuevo.

Los criterios 1 y 2 son metas medidas, no garantías: si la retrospectiva queda por debajo, el PR lo dice con el número y el PO decide si igual se fusiona.

## Límites de la evidencia

- No hay ningún caso real conocido de combustible faltante. La sensibilidad sale de simulaciones, más limpias que la realidad: la baja es un escalón exacto en una detención sin ruido.
- En todo el período no hay ninguna carga registrada en la base. Las cargas detectadas no se pudieron cruzar con cargas reales; «no se sostiene» es la única prueba de que una subida no fue carga.
- En los camiones sin contador no se pudo medir si las cargas se sostienen.
- Los tres camiones sin nivel de combustible quedan fuera de todo: el método no puede decir nada de ellos.

## Fuera de alcance

- Camiones sin contador del motor: siguen sin poder confirmar. Para ellos el camino es el registro de cargas (`.specs/registro-cargas-combustible`).
- Cambiar el umbral de candidata, el de confirmación o los tiempos de asentamiento. La línea base deja anotado que en los camiones bien calibrados el faltante más alto del control (27 L) queda cerca del umbral (30 L); se vuelve a mirar después de la Entrega 1.
- Corregir la capacidad declarada de un camión: es un dato de la flota y lo cambia el PO o el cliente, no esta spec.
- Tratar distinto a los camiones cuya lectura se mueve sola (en cuatro de ellos una baja de 5 puntos es tan frecuente como una subida de 5). Se vuelve a medir después de la Entrega 3.
- Avisos al cliente y recálculo de las desviaciones ya guardadas.
