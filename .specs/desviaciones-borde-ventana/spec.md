# Spec — Desviaciones que nacen en el borde de la ventana de 30 días

**Slug:** `desviaciones-borde-ventana`
**Pedido:** PO, 2026-12-09: «Investiga por qué nacen desviaciones en el borde de la ventana» y, con la causa a la vista, «Sí, escríbela».
**Estado:** aceptada por el PO el 2026-12-09 («Sí, como vienen»): D1 a D3 con la opción recomendada (margen de 24 h, versión 11, las tres filas se resuelven desde el panel).
**No cambia:** los umbrales del método (candidata, confirmación, alcance del balance de 6 h); la ventana de 30 días que ve el cliente; la regla de que el cliente ve solo lo confirmado o lo que Booster resolvió (D1 de `.specs/desviacion-combustible-confiable`); las marcas de `.specs/desviaciones-fuera-del-metodo`.
**Se apoya en:** `.specs/desviaciones-fuera-del-metodo` (la marca `cerrada_por_antiguedad`), `.specs/metodo-combustible-cobertura` (el balance antes y después), `.specs/informe-combustible-descargable` (las desviaciones guardadas).

## Problema

El trabajo `analisis-combustible` corre cada hora y analiza los últimos 30 días de cada camión. La ventana avanza una hora por corrida, así que su borde de entrada va cortando lo que pasó 30 días atrás.

El método juzga cada detención con lo que pasó antes de ella:

- una carga de combustible anterior, para saber si el nivel todavía se está asentando (hasta 4 h después de una carga parcial);
- el nivel de referencia del balance, que se lee entre 2 y 2,5 h antes de la detención, o más atrás hasta 6 h.

Cuando el borde corta ese contexto, una detención de las primeras horas de la ventana queda sin él:

1. la carga anterior, cortada por la mitad, ya no llega a la subida mínima para contar como carga, y la detención que la sigue pasa a evaluarse;
2. no hay nivel de referencia previo, el balance no puede descartarla y responde «sin confirmar», motivo «sin datos».

Eso se guarda en `desviaciones_combustible` como una desviación nueva. Una o dos horas después la detención sale de la ventana y queda marcada `cerrada_por_antiguedad`, que sigue contando en «desviaciones por revisar».

Además, si el borde cae dentro de una detención larga, el método la ve empezar en el borde. Con otra hora de inicio, se guarda como otra fila.

### Evidencia

El 2026-12-09 nacieron así tres filas, todas del 2026-11-09, «sin confirmar / sin datos», sin nivel previo:

| Fila | Camión | Detención (hora de Santiago) | Creada en la corrida de | Cerrada en la de |
|---|---|---|---|---|
| `25fe0e79` | KFKW23 | 14:32–15:05 | 13:07 | 15:07 |
| `c4b6c8ba` | LFGR63 | 16:26 → 10-nov 07:19 | 15:07 | 17:07 |
| `86855cfd` | LFGR63 | 17:20 → 10-nov 07:19 | 17:07 | 18:07 |

Las dos de LFGR63 son la misma detención, con el inicio corrido por el borde.

Reproducción en local, con la serie real de KFKW23 y el método tal como está en `main`:

| Corrida | Inicio de la ventana | Detención anterior (12:32–14:29) | Detención de las 14:32 |
|---|---|---|---|
| 12:07 | 12:07 | entera: el nivel sube de 71 a 79 | no es candidata |
| 13:07 | 13:07 | cortada: de 80 a 79 | candidata, «sin datos» |
| 14:07 | 14:07 | fuera | candidata, «sin datos» |
| 15:07 | 15:07 | fuera | fuera de la ventana |

Coincide con las horas de creación y cierre de `25fe0e79`. Las de LFGR63 no se reprodujeron: se apoyan en que tienen el mismo motivo y las mismas horas relativas al borde.

Ninguna llegó al cliente: «sin confirmar» no se muestra a la empresa. El costo es para Booster: tres filas de más en «por revisar» en un día, con 11 camiones, y va a repetirse.

## Qué se propone

Que el método lea un **margen de contexto** antes de la ventana y lo use solo para juzgar, no para informar:

- La serie y las cargas registradas se leen desde `desde − margen` hasta `hasta`.
- Las detenciones, las cargas y los niveles de referencia se calculan sobre la serie completa, con el margen.
- Se informa y se guarda solo lo que **empieza dentro** de los 30 días. Una detención que empezó antes de `desde` no es una desviación de esta ventana, aunque termine dentro: ya se informó, con su inicio real, cuando estaba dentro.
- Lo demás que ve el cliente (informe del período, consumo por nivel, balance de detenciones, `desde` y `hasta` del análisis) sigue contando los 30 días.

### Cuánto margen

Medido con la serie de KFKW23, ventanas de 14 días (la serie exportada tiene 30), una cada 30 min, 550 ventanas:

| Margen | Ventanas con una candidata «sin datos» en el borde | Tiempo por análisis |
|---|---|---|
| 0 h (hoy) | 2 | 25 ms |
| 3 h | 0 | 25 ms |
| 6 h | 0 | 25 ms |
| 12 h | 0 | 26 ms |
| 24 h | 0 | 27 ms |
| 48 h | 0 | 29 ms |

En este camión bastan 3 h. Por el código, el contexto que puede hacer falta es mayor: 6 h de alcance del balance, más 4 h de asentamiento de una carga, más lo que dure la detención donde se cargó. Un día lo cubre con holgura y cuesta un 3 % más de filas leídas.

## Decisiones del PO

**D1 — Tamaño del margen.**
- (a) 24 h. **Recomendada**: cubre el alcance del balance y el asentamiento con holgura; el costo medido es de 2 ms por camión.
- (b) 12 h: cubre lo mismo con menos holgura para detenciones largas con carga.
- (c) 48 h: más holgura, sin beneficio medido.

**D2 — Versión del método.** El cambio altera qué detenciones del borde se informan.
- (a) Subir a la versión 11. **Recomendada**: la versión queda escrita en cada análisis y en cada marca; lo que se retire de aquí en adelante dice con qué método se retiró.
- (b) Mantener la 10: no deja rastro de cuándo cambió el trato del borde.

**D3 — Las tres filas ya guardadas** (`25fe0e79`, `c4b6c8ba`, `86855cfd`).
- (a) Que Booster las resuelva desde el panel, con la causa escrita («efecto del borde de la ventana; ver esta spec»). **Recomendada**: usa el flujo que ya existe, queda auditado y no toca datos por fuera de la aplicación.
- (b) Dejarlas como están, contando en «por revisar».
- (c) Corregirlas con una migración de datos: decisión y visto del PO aparte; no se propone.

## Contratos que cambian

- `packages/fuel-deviation`: `analyzeFuel` acepta desde cuándo se informa (los puntos anteriores son contexto). Sin ese dato se comporta como hoy.
- `apps/api`, `analizarCombustibleFlota`: lee la serie y las cargas con el margen. El censo de la fuente sigue en 30 días.
- `packages/shared-schemas`: la constante del margen y, con D2 (a), `VERSION_METODO_COMBUSTIBLE = 11`.
- Sin cambios de API pública, de esquema de base ni de UI.

## Entregas

1. **El método con margen.** Prueba primero, en rojo: una serie sintética con una carga y, después, una detención con baja de asentamiento; con la ventana cortando la carga, hoy sale candidata «sin datos». Luego la implementación y, con D2 (a), la versión 11.
2. **El trabajo lee el margen.** Lectura de serie y cargas desde `desde − margen`; prueba de integración.
3. **Comprobación en prod** (solo lectura), siete días después del despliegue.

Las series de prueba van sintéticas: el repo es público y la telemetría real lleva coordenadas de clientes.

## Criterios de éxito

- **SC1.** Con la serie de la entrega 1 y la ventana cortando la carga: sin margen la detención sale candidata «sin datos» (rojo exhibido); con margen, no se informa.
- **SC2.** Una detención que empieza antes de `desde` y termina dentro no aparece en `desviaciones` ni se guarda.
- **SC3.** Una detención cuyo contexto está entero dentro de la ventana da el mismo estado y motivo con y sin margen.
- **SC4.** Reproducción en local con la serie real de KFKW23 en las corridas de las 12:07, 13:07, 14:07 y 15:07 del 2026-12-09: la detención de las 14:32 no sale en ninguna.
- **SC5.** En prod, siete días después del despliegue: cero filas nuevas en `desviaciones_combustible` con motivo «sin datos», sin nivel previo y con inicio a menos de 8 h del borde de la corrida que las creó.
- **SC6.** `desde`, `hasta` y el informe del período del análisis guardado siguen siendo de 30 días.

## Límites de la evidencia

- La causa se reprodujo en un camión (KFKW23). En LFGR63 se infiere.
- El margen se midió con ventanas de 14 días de un solo camión y sin cargas registradas.
- Al medir aparecieron otras diferencias que el margen no quita: una detención con una baja justo en el umbral (6 puntos, umbral entre 5,9 y 6,2) entra o sale según qué detenciones haya en la ventana, porque el umbral se calcula con el ruido de esa ventana. Es otro efecto y queda fuera.

## Fuera de alcance

- El umbral que depende del ruido de la ventana (ver arriba).
- Cambiar que `cerrada_por_antiguedad` cuente en «por revisar» (D de `.specs/desviaciones-fuera-del-metodo`).
- Cualquier cambio en lo que ve el cliente.
