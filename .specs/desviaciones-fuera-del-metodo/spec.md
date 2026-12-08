# Spec — Qué pasa con una desviación guardada que el método deja de detectar

**Slug:** `desviaciones-fuera-del-metodo`
**Pedido:** PO, 2026-12-08: «Prepara la spec», tras ver que una desviación guardada siguió contando como «por revisar» cuando el método dejó de detectarla.
**Estado:** propuesta. Espera las decisiones D1 a D4 del PO. Sin código hasta que se acepte.
**No cambia:** el método (`packages/fuel-deviation`) ni su versión; la regla D1 de `.specs/desviacion-combustible-confiable` (el cliente ve solo lo confirmado o lo que Booster resolvió); la resolución de Booster con causa escrita (D2 de `.specs/informe-combustible-descargable`); las desviaciones congeladas o ya resueltas.
**Se apoya en:** `.specs/informe-combustible-descargable` (las desviaciones guardadas y su evidencia), `.specs/metodo-combustible-cobertura` (la entrega 3, que sacó candidatas), el frente 10 del rediseño (el contador «desviaciones por revisar» del Inicio del panel).

## Problema

El trabajo `analisis-combustible` corre cada hora. Analiza los últimos 30 días de cada camión y guarda cada desviación que encuentra en `desviaciones_combustible`, con la evidencia de su informe. En la corrida siguiente refresca las que siguen abiertas (ni congeladas ni resueltas por Booster).

**Solo escribe lo que encuentra.** Una desviación guardada que el método deja de encontrar no se toca: conserva el estado y la evidencia de la última corrida que la vio. Y si en una corrida el camión no tiene ninguna desviación, el trabajo ni siquiera llega a la tabla.

Eso deja filas que dicen algo que el método ya no sostiene. Hay dos casos, y en producción ya hay uno de cada uno (leído el 2026-12-08, solo lectura; 8 desviaciones guardadas, todas `sin_confirmar` y sin resolución):

| Caso | Qué pasó | En producción |
|---|---|---|
| **A. Dejó de ser candidata** | La detención sigue dentro de los 30 días, pero el método vigente, o los datos que llegaron después, ya no la dan como candidata. | Una del 12 de noviembre. Dejó de refrescarse en la primera corrida con la versión 10 (2026-12-07). Que la causa sea la regla de los 90 minutos es una inferencia: no se leyó el análisis de ese camión. |
| **B. Salió de la ventana** | La detención cumplió 30 días. El método ya no la analiza, ni a favor ni en contra. | Una del 8 de noviembre. Dejó de refrescarse el 2026-12-08, al cumplir 30 días. |

En los dos casos la fila sigue igual para Booster:

- sale en la lista de desviaciones del panel como «Por analizar», sin nada que la distinga de una vigente;
- cuenta en «desviaciones por revisar» del Inicio del panel, que cuenta toda fila no descartada y sin resolución;
- su informe se descarga con la evidencia vieja, sin decir que el método ya no la considera.

El cliente no ve ninguna de las dos: no están confirmadas ni resueltas.

**El caso B se va a repetir siempre.** Toda desviación sin confirmar que Booster no resuelva en 30 días termina ahí. Las otras seis guardadas hoy vencen entre el 11 y el 30 de diciembre.

**El caso A se repite con cada cambio de método** y cada vez que llegan datos tardíos que cambian el resultado.

Hoy la única salida es que Booster resuelva cada una a mano como «Explicada», con una causa que en el caso A no es una conclusión de Booster sino del método.

## Qué se propone

Que el trabajo, al terminar el análisis de un camión, mire también las desviaciones abiertas de ese camión que **no** vinieron en la corrida, y deje dicho en cada una qué pasó.

### Caso A — Dejó de ser candidata: el método la retira

Si la detención está dentro de la ventana que el análisis acaba de cubrir y no viene entre las desviaciones de la corrida, el trabajo la marca como **retirada por el método**:

- deja de contar en «desviaciones por revisar»;
- en la lista del panel aparece como «Retirada por el método», con la fecha y la versión del método que la retiró, separada de las vigentes;
- conserva la evidencia de la última corrida que la vio, y su informe, que solo descarga Booster, dice arriba que el método vigente ya no la considera candidata;
- si una corrida posterior la vuelve a encontrar, vuelve a quedar abierta con la evidencia nueva;
- Booster puede resolverla igual, como cualquier otra.

Es lo mismo que el trabajo ya hace cuando el balance descarta una candidata guardada: actualiza la fila abierta en vez de dejarla atrás.

### Caso B — Salió de la ventana: queda cerrada, y sigue pendiente

Si la detención es anterior a la ventana, el método no puede decir nada nuevo. El trabajo la marca como **cerrada por antigüedad**:

- conserva su estado y su evidencia, que pasan a ser definitivos;
- **sigue contando en «desviaciones por revisar»**: nadie la miró, y que venza sola no es una revisión;
- en la lista del panel aparece como «Por analizar · evidencia cerrada el <fecha>», para que Booster sepa que no va a cambiar y que lo que falta es su conclusión.

### La guarda: no retirar por falta de datos

Retirar una candidata porque el análisis no pudo verla sería peor que dejarla. El trabajo aplica el caso A solo si la corrida efectivamente analizó el momento de la detención:

- el análisis del camión terminó sin error;
- la serie que usó trae lecturas antes y después de la detención. El trabajo recorta la serie a los puntos más recientes cuando un camión supera el tope de la ventana; una detención anterior al primer punto leído no se toca;
- el camión sigue teniendo señal de nivel según el análisis de la corrida.

Si alguna no se cumple, la fila queda como está y el trabajo lo registra en el log con el motivo.

### Las que ya están

La primera corrida con el cambio aplica la regla a las filas existentes, sin script aparte: la del 8 de noviembre queda cerrada por antigüedad. La del 12 de noviembre queda retirada por el método solo si el cambio llega a producción antes de que cumpla 30 días (el 12 de diciembre); si llega después, queda cerrada por antigüedad y Booster la resuelve.

## Decisiones del PO

**D1 — Una candidata sin confirmar que deja de ser candidata (caso A)**

- **a) El método la retira y deja de contar (recomendada).** Queda guardada, visible para Booster como «Retirada por el método» y con su evidencia. Booster no tiene que escribir una causa por algo que decidió el método.
- b) Queda pendiente, marcada «el método ya no la detecta», hasta que Booster la resuelva. Más trabajo manual; nada sale del contador sin que una persona lo mire.
- c) Se borra la fila. No deja rastro de que alguna vez fue candidata ni de su evidencia.

**D2 — Una desviación sin resolver que sale de la ventana de 30 días (caso B)**

- **a) Queda cerrada con su evidencia y sigue pendiente hasta que Booster la resuelva (recomendada).** El contador no baja solo; la lista dice que la evidencia ya no cambia.
- b) Deja de contar al vencer. El contador queda limpio, a cambio de que una candidata nunca revisada desaparezca de los pendientes.
- c) Sigue pendiente 30 días más y después deja de contar.

**D3 — Una desviación confirmada, todavía sin congelar, que el método deja de detectar**

Una confirmada se congela cuando su evidencia está completa, unas horas después de la detención. Antes de eso el cliente ya la ve. Es un caso raro: necesita que un cambio de método o un dato tardío caiga justo en esas horas.

- **a) No se retira sola: queda como está, marcada para Booster, y cuenta en «por revisar» (recomendada).** El cliente ya la vio; que desaparezca o cambie sin que nadie lo decida es peor que una revisión manual.
- b) Se retira igual que una sin confirmar y el cliente deja de verla.

**D4 — Cómo se guarda la marca**

- **a) Dentro de los datos de la fila, sin migración (recomendada).** Un campo opcional en los datos guardados dice qué pasó, cuándo y con qué versión del método. El estado `descartada`, que hoy significa «el balance la descartó», no se reutiliza para esto: en el informe ese estado se lee como «Explicada», y una retirada no está explicada.
- b) Columnas nuevas en `desviaciones_combustible` (migración `expand`, sin tocar datos). Más fácil de consultar por SQL; el contador del panel filtra por columna en vez de leer el JSON.

## Contratos que cambian (si se acepta)

- `packages/shared-schemas`: los datos de una desviación guardada ganan la marca opcional (retirada por el método o cerrada por antigüedad, con fecha y versión del método). La desviación que ve Booster (`DesviacionPlataforma`) la expone. Lo que ve el cliente no cambia de forma.
- `apps/api`, trabajo `analisis-combustible`: después de guardar las desviaciones de un camión, marca las abiertas que no vinieron en la corrida. Corre también cuando el camión no tiene ninguna desviación. Si falla, no detiene el análisis del camión ni de los demás, y queda en el log.
- `apps/api`, `GET /admin/plataforma/pendientes`: «desviaciones por revisar» deja de contar las retiradas por el método (D1-a). Su antigüedad sigue saliendo de la más antigua que cuenta.
- `apps/api`, `GET /admin/plataforma/combustible/desviaciones`: cada fila trae la marca.
- `apps/web`, panel de plataforma, Combustible: la lista distingue vigentes, cerradas por antigüedad y retiradas por el método.
- `packages/fuel-report`: el informe de una desviación retirada lo dice en la cabecera. El informe del período no cambia: sale del análisis vigente, que ya no la trae.
- Observabilidad: un contador de negocio con las desviaciones marcadas por corrida, por tipo de marca.
- Base de datos: sin migración con D4-a; una migración `expand` con D4-b.

## Entregas

Test primero con rojo exhibido, como en el resto del método de combustible.

**Entrega 1 — La marca y el trabajo.** El esquema, la función que decide qué filas marcar (pura, con la guarda) y el trabajo que la aplica. El contador del panel deja de contar las retiradas. Sin cambios de pantalla: las marcadas siguen saliendo como hoy en la lista.

**Entrega 2 — El panel y el informe.** La lista distingue los tres grupos y el informe de una retirada lo dice.

Antes de pedir el release de la Entrega 1 se corre la función sobre los datos de producción en solo lectura y se informa al PO qué filas marcaría y cómo.

## Criterios de éxito

1. Una desviación abierta dentro de la ventana que no viene en la corrida queda retirada por el método, con la fecha y la versión, y conserva su evidencia. Test con una serie donde la candidata deja de serlo.
2. Si una corrida posterior la vuelve a encontrar, vuelve a quedar abierta y cuenta de nuevo.
3. Una desviación abierta anterior a la ventana queda cerrada por antigüedad, conserva estado y evidencia, y sigue contando en «desviaciones por revisar».
4. La guarda: con el análisis del camión fallido, con la serie recortada antes de la detención o sin señal de nivel, ninguna fila cambia. Un test por condición.
5. Las congeladas y las resueltas por Booster no cambian en ningún caso.
6. Una confirmada sin congelar que deja de detectarse no se retira ni deja de verla el cliente (D3-a).
7. El trabajo marca también cuando el camión no tiene ninguna desviación en la corrida.
8. Lo que ve el cliente es idéntico antes y después: mismas desviaciones, mismos estados. Test sobre la ruta del vehículo.
9. En producción, tras la primera corrida: las filas marcadas son las que se informaron al PO antes del release, y el contador del Inicio del panel baja exactamente en las retiradas.
10. `pnpm run ci` en verde en cada entrega, cobertura ≥ 80 % en el código nuevo.

## Límites de la evidencia

- Solo hay dos filas reales en esta situación, una de cada caso. La causa de la del caso A es una inferencia.
- No hay ninguna desviación confirmada en producción, así que el caso de D3 no se ha visto nunca: se prueba solo con fixtures.
- No se midió cuántas candidatas dejan de serlo por datos tardíos sin cambio de método. La Entrega 1 lo deja medible con el contador de negocio.

## Fuera de alcance

- Cambiar el método, la ventana de 30 días o el momento en que una confirmada se congela.
- Un plazo para que Booster revise las candidatas, o avisos cuando una está por vencer.
- Borrar desviaciones guardadas o su evidencia.
- Resolver a mano las dos filas de hoy: si el PO quiere cerrarlas antes de este cambio, lo hace desde el panel con «Resolver».
