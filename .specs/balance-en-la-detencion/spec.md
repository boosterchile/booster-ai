# Spec — Balance dentro de la detención cuando hay una carga cerca

**Slug:** `balance-en-la-detencion`
**Pedido:** PO, 2026-12-06: «especifica el cambio al balance», después de revisar las desviaciones guardadas en la primera corrida del trabajo y la ventana de carga cercana del método.
**Estado:** no perseguida, por decisión del PO el 2026-12-07 (D5 de `.specs/metodo-combustible-cobertura`). Fue aceptada el 2026-12-07 y su Entrega 1 se detuvo el mismo día: la retrospectiva no cumplió el criterio 4 (ver «Resultado de la retrospectiva»). La rama `feat/balance-en-la-detencion` no se fusiona.
**No cambia:** cómo se detectan las detenciones, las candidatas y las cargas; el balance de antes y después cuando sí se puede calcular; los umbrales `CONFIRM_MIN_L` y `CONFIRM_MIN_SHARE_OF_ENGINE`; la regla D1 de `.specs/desviacion-combustible-confiable` (el cliente ve solo lo confirmado).
**Se apoya en:** `.specs/desviacion-combustible-confiable` (el método), `.specs/informe-combustible-descargable` (la tabla `desviaciones_combustible`, el informe y la resolución de Booster).

## Problema

El método confirma una desviación con un balance: compara el nivel entre 2 y 2,5 horas antes de la detención con el nivel entre 2 y 2,5 horas después, y le resta lo que quemó el motor en ese lapso. Si en ese lapso hay una carga, el balance no se calcula y la detención queda «por analizar» con el motivo `carga_cercana`.

La regla es correcta: con una carga en medio, el nivel de antes y el de después no son comparables. El costo es el alcance. Contando el tiempo que el nivel tarda en asentarse tras una carga, el balance se rinde con cualquier carga hasta 6,5 horas antes de la detención (4 horas si la carga llenó el estanque) o hasta 2,5 horas después.

1. **Un camión que carga seguido casi nunca tiene balance.** En la primera corrida en producción (2026-12-06, ventana de 30 días) se guardaron 8 detenciones candidatas. Ninguna quedó confirmada: 4 por no tener contador del motor y 4 por `carga_cercana`.
2. **Booster tampoco tiene con qué decidir.** Para esas 4 el informe dice «no se puede calcular» y no entrega litros. Quien revisa en «Revisión de combustible» ve la baja en puntos y nada más.
3. **El cliente no ve nada.** Por D1 solo ve lo confirmado. Una desviación real junto a una carga queda invisible hasta que alguien de Booster la resuelva a mano.

## Qué se propone

Cuando el balance de antes y después no se puede calcular por una carga cercana, calcular un **balance dentro de la detención**, con datos que el método ya tiene:

```
faltante = (nivel al inicio − nivel al final de la detención) × litros por punto − litros del motor durante la detención
```

Se compara en el mismo lugar y con el camión quieto, así que la inclinación del terreno no influye (el mismo argumento de la spec del método). Usa el nivel de inicio y de fin que el método ya calcula para decidir si la detención es candidata.

Este balance es más débil que el de antes y después: mira un lapso corto y una sola lectura a cada lado. Por eso solo vale con cuatro guardas, todas a la vez:

| Guarda | Por qué |
|---|---|
| La detención ya es evaluable: empezó después de que el nivel se asentó tras la última carga | Ya lo exige el método (`evaluable`). El nivel dentro de la detención no arrastra la carga anterior |
| La baja **no** coincide con cortes o puestas de contacto (evidencia `baja_con_contacto`) | Es la guarda que separa lo real del artefacto. Ver «Evidencia» |
| El nivel no se recupera después (`recovers` falso) | Una baja que vuelve sola es lectura, no combustible |
| El faltante cumple el umbral vigente: `max(30 L, 25 % de lo que quemó el motor)` | El mismo criterio del balance de antes y después |

Si falla cualquiera, la detención queda como hoy: `carga_cercana`, sin litros.

El balance de antes y después sigue mandando. Si se puede calcular, se usa ese y el de la detención no se mira.

## Evidencia

Medido el 2026-12-06 sobre la telemetría de producción, solo lectura, con las 8 detenciones candidatas de los dos camiones que tienen contador del motor y calibración (30 días). Sin cambiar código: el cálculo se hizo aparte.

**Las 4 que hoy quedan en `carga_cercana`:**

| Camión | Baja (puntos) | Balance en la detención | Evidencia de contacto | Con las guardas |
|---|---|---|---|---|
| A | 8 | 42,5 L | baja con el contacto estable | faltan litros |
| A | 10 | 53,1 L | baja con el contacto estable | faltan litros |
| A | 6 | 31,9 L | cambia al dar contacto (8 cortes) | no se calcula |
| B | 6 | 34,3 L | cambia al dar contacto (6 cortes) | no se calcula |

**Las 4 que el balance de antes y después ya descartó** (control: ahí se sabe la respuesta):

| Camión | Baja (puntos) | Antes y después | Balance en la detención | Evidencia de contacto |
|---|---|---|---|---|
| A | 6 | −76,6 L (cuadra) | 31,9 L | cambia al dar contacto |
| A | 14,5 | −1,8 L (cuadra) | 77,0 L | cambia al dar contacto |
| A | 17 | −16,3 L (cuadra) | 90,3 L | cambia al dar contacto |
| B | 10 | 15,0 L (cuadra) | 56,7 L | cambia al dar contacto |

Lo que muestra:

- **Sin la guarda del contacto el balance en la detención se equivoca.** Habría confirmado las 4 detenciones que el balance bueno descartó, con hasta 90 L de faltante falso. En las 4 la baja ocurre en un salto del nivel al cortar o dar contacto.
- **Con la guarda, no confirma ninguna de las 4 de control** y deja 2 de las 4 de `carga_cercana` con litros: 42,5 L y 53,1 L.
- **La muestra es chica:** 8 detenciones, 2 camiones, 30 días. Alcanza para descartar la versión sin guardas. No alcanza para afirmar que la versión con guardas no da falsos positivos.

No se pudo medir en los camiones sin contador del motor: ahí no hay balance de ningún tipo y esta spec no los cambia.

## Decisiones del PO

**D1 — ¿Se agrega el balance dentro de la detención?**

- **a) Sí, como respaldo y con las cuatro guardas (recomendada).** Da litros a detenciones que hoy no tienen ninguno y no toca las que el método ya resuelve.
- b) Acortar la ventana de carga cercana. Descartada en la revisión: la ventana sale del tiempo que el nivel tarda en asentarse y de dónde mira el balance; acortarla mete la carga dentro de la comparación.
- c) No cambiar. Booster sigue resolviendo a mano las `carga_cercana`, sin litros.

**D2 — ¿Qué estado le da a la detención?**

- **a) Sigue «por analizar», con los litros a la vista de Booster (recomendada).** El motivo pasa a decir que faltan litros según el balance en la detención. Booster la ve primero en «Revisión de combustible» y la resuelve; el cliente la ve solo si Booster la confirma. Con 8 detenciones de muestra no hay base para mostrarle al cliente un resultado automático nuevo.
- b) Queda «confirmada» y el cliente la ve de inmediato. Solo tendría sentido después de una retrospectiva más larga (ver Entrega 1).

**D3 — ¿Qué pasa si el camión no envía el dato de contacto?**

- **a) No se calcula; queda `carga_cercana` como hoy (recomendada).** La guarda del contacto es la que evita los falsos positivos medidos.
- b) Se calcula igual y se marca como menos confiable.

**D4 — ¿Con qué umbral?**

- **a) El vigente: `max(30 L, 25 % del motor)` (recomendada).** Un solo criterio para los dos balances.
- b) Uno más alto para el balance en la detención (por ejemplo 40 L), por ser una comparación más corta. Dejaría fuera bajas de 6 puntos en estanques de unos 530 L.

## Contratos que cambian (si se acepta)

- `packages/fuel-deviation`: `confirm()` gana la rama de respaldo. Necesita saber si la baja coincide con cambios de contacto; hoy eso se calcula en `deviation-evidence.ts`, después del balance. La parte que decide el resultado de contacto pasa a ser una función pura que usan los dos.
- `packages/shared-schemas`: un motivo nuevo en `motivoDesviacionSchema` para «faltan litros según el balance en la detención», y en la evidencia del balance un campo que dice de dónde sale el cálculo (antes y después, o dentro de la detención). `VERSION_METODO_COMBUSTIBLE` sube de 6 a 7.
- `packages/fuel-report`: la sección del balance del informe de desviación explica cuál de los dos balances se usó y por qué, con el nivel al inicio y al final de la detención. Sin palabras de equipo ni de señal fuera de la sección de alcance.
- `apps/web`, «Revisión de combustible»: las detenciones con litros del balance en la detención van primero y muestran el faltante.
- Base de datos: sin migración. El motivo y la evidencia viven en columnas JSON que ya existen (`datos` y `evidencia`), validadas con Zod. Con D2 a el estado guardado no cambia (`sin_confirmar`). Las filas guardadas con la versión 6 no se reescriben: el informe de una desviación guardada sigue diciendo lo que decía.

## Entregas

1. **Algoritmo puro y retrospectiva.** Rama de respaldo en `confirm()` con test primero y rojo exhibido (dominio crítico). Retrospectiva sobre la telemetría de producción, solo lectura, con la ventana más larga que haya con contador del motor: cuántas detenciones cambian de resultado, y cuántas de las que el balance de antes y después descarta habría confirmado el de la detención (debe ser cero). El resultado va en la Evidencia del PR. Si no es cero, se detiene y vuelve al PO.
2. **Esquema, trabajo e informe.** Motivo y origen del balance en el esquema, versión 7, sección del informe.
3. **Revisión de combustible.** Orden y faltante en el panel de Booster.

Si el PO elige D2 b, la visibilidad para el cliente es una entrega aparte, después de la retrospectiva.

## Resultado de la retrospectiva (Entrega 1)

Corrida el 2026-12-07 sobre la telemetría de producción, solo lectura, con el algoritmo de la rama `feat/balance-en-la-detencion` (sin fusionar). Ocho ventanas de 30 días hacia atrás por camión; 21 ventanas tienen contador del motor.

| | Detenciones |
|---|---|
| Candidatas | 23 |
| Confirmadas por el balance de antes y después | 0 |
| Descartadas por el balance de antes y después (control) | 12 |
| Con carga cercana | 6 |
| Sin calibración o sin datos | 5 |

- **Control: 3 de las 12 descartadas habrían salido con litros** del balance en la detención, con todas las guardas cumplidas. Las tres son del mismo camión y de la misma quincena, con la baja con el contacto estable:

  | Baja (puntos) | Antes y después | Balance en la detención |
  |---|---|---|
  | 11 | 0,8 L (cuadra) | 66,4 L |
  | 9 | 2,5 L (cuadra) | 54,4 L |
  | 17 | 29,1 L (cuadra) | 102,7 L |

- **Con carga cercana: 2 de 6 salen con litros** (42,4 L y 53,1 L), las mismas dos de la medición inicial. Son del mismo camión que los tres falsos del control.
- La guarda del contacto sí separa: de las otras 9 descartadas, las 9 tienen la baja en un cambio de contacto.

**Conclusión.** El criterio 4 pedía cero y salieron 3 de 12. El nivel puede bajar dentro de una detención con el contacto estable, no recuperarse en la media hora siguiente y aun así cuadrar dos horas después. El balance en la detención con estas guardas no distingue ese caso, así que sus litros no son confiables ni siquiera como ayuda para quien revisa. La medición inicial no lo mostró porque miraba solo 30 días.

Según la Entrega 1, el trabajo se detiene aquí. El algoritmo y sus tests quedan en la rama, sin PR.

## Criterios de éxito

1. Una detención con carga cercana, baja con el contacto estable, sin recuperación y faltante sobre el umbral devuelve litros y el motivo nuevo. Con D2 a su estado es «por analizar».
2. La misma detención con la baja en un cambio de contacto, o sin dato de contacto, o con el nivel recuperado, o bajo el umbral, queda `carga_cercana` y sin litros. Un test por guarda.
3. Ninguna detención que hoy el balance de antes y después confirma o descarta cambia de estado, motivo ni litros. Test de regresión con los fixtures existentes.
4. Retrospectiva de la Entrega 1: cero detenciones descartadas por el balance de antes y después que el de la detención habría marcado con litros.
5. El informe de una desviación con el motivo nuevo dice cuál balance se usó, con los dos niveles, lo que quemó el motor y el faltante. No dice «robo» ni nombra equipos o señales fuera de la sección de alcance.
6. Las desviaciones guardadas con la versión 6 se descargan igual que antes.
7. `pnpm run ci` en verde, cobertura ≥ 80 % en el código nuevo.

## Fuera de alcance

- Camiones sin contador del motor o sin calibración: siguen sin balance.
- Cambiar los tiempos de asentamiento, la ventana del balance de antes y después o los umbrales de candidata.
- Avisar al cliente por correo o WhatsApp.
- Recalcular las desviaciones ya guardadas.
