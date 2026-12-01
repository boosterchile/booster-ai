# Spec — La fuente de combustible se detecta desde los datos

**Slug:** `fuente-combustible-por-datos`
**Pedido:** PO, 2026-12-01 («escribe la spec para detectar la fuente desde los datos»), después de preguntar para qué sirven `sin_sensor` y las alternativas, y por qué hay que pedírselo a Booster. Frente fuera de slot por pedido del PO (`CLAUDE.md`, ciclo de trabajo 1).
**Estado:** aceptada por el PO el 2026-12-01: D1 a D5 tal como vienen recomendadas (D4 no se hace en esta spec).
**Revierte:** en `.specs/capacidad-estanque-fuente-can/spec.md`, la línea del brief «No se adivina la fuente desde el censo en runtime» y la autodetección de su «Fuera de alcance». En `.specs/desviacion-combustible-confiable/spec.md`, la autodetección de su «Fuera de alcance». Ningún ADR fija la fuente manual (revisado `docs/adr/` el 2026-12-01).
**No cambia:** `.specs/huella-lee-can-por-datos/` (la huella ya lee el 83 por datos), el método de `packages/fuel-deviation` y las decisiones D1 a D4 de la desviación confiable.

## Problema

Cada camión tiene un campo `fuente_combustible_can` (`83`, `84`, `89` o `sin_sensor`) que se elige a mano. Hoy casi no decide nada:

| Parte del producto | Qué hace con el campo |
|---|---|
| Huella y certificados | Nada. Lee el 83 de los datos (#955). Solo lo usa para decidir si la falta del 83 sube el contador `huella_canbus_no_usado_total`. |
| Análisis de combustible | Lo usa de interruptor: `sin_sensor` no se analiza; con `83`, `84` u `89`, el análisis es el mismo. Siempre lee el 89 y el 83 de los datos, y nunca el 84. |
| Trayectos del camión | Con `83`, litros por trayecto desde el contador. Con `84` u `89`, ni litros ni km/L (desde #1133). |
| Vista en vivo | Nada. Muestra el 89 del último punto. |
| Página Flota del panel | Muestra la etiqueta y avisa `configurado_83_sin_lecturas`. |

Tres problemas:

1. **La etiqueta no dice lo que manda el camión.** El 2026-12-01 se resolvieron tres solicitudes con `89`: un camión que no manda ningún IO de combustible y otro que mandó el 89 en el 0,3 % de sus puntos. Y uno que manda el 89 en todos sus puntos sigue en `sin_sensor`.
2. **Encender un camión no basta para que sus cifras sirvan.** Un camión que solo manda el 89 y no tiene cargas registradas pasa a mostrarle al cliente litros y L/100 km calculados con la capacidad declarada. Uno de ellos muestra 55,9 L/100 km, cuando su única boleta da unos 44.
3. **Nadie sabe qué elegir.** El dueño no conoce los números de IO (por eso D3 del cierre del frente 2 pasó la edición a Booster), y Booster ya tiene los datos para no preguntarle a nadie: la página Flota cuenta los puntos con 83, 84 y 89.

## Lo que muestran los datos (prod, solo lectura, 30 días al 2026-12-01)

| Camión | Puntos | 83 en los puntos | El 83 avanzó | 89 en los puntos | Valores distintos del 89 | Configurado hoy |
|---|---|---|---|---|---|---|
| KFKW23 | 127.389 | 100 % | 4.559 L | 100 % | 99 | `83` |
| KZXB64 | 125.276 | 99 % | 3.922 L | 99 % | 97 | `83` |
| LFGR63 | 84.189 | 99,7 % | 2.732 L | 99,7 % | 95 | `83` |
| PLFL57 | 140.402 | 48 % | 4.369 L | 48 % | 78 | `83` |
| JLKT54 | 73.834 | 0 | — | 53 % | 101 | `89` |
| JWTH77 | 174.580 | 0 | — | 100 % | 92 | `sin_sensor` |
| VFZH68 | 81.355 | 0 | — | 0,3 % | 3 | `89` |
| FHJS10 | 523 | 0 | — | 0 | 0 | `89` |
| KWYB30 | 104.947 | 0 | — | 0 | 0 | `sin_sensor` |
| KZBB26 | 136.788 | 0 | — | 0 | 0 | `sin_sensor` |
| RCPC20 | 893 | algunos | 0 L (contador en 0) | 0 | 0 | `sin_sensor` |

- El 84 solo aparece junto al 89 (JLKT54, KZXB64, LFGR63, PLFL57, JWTH77). El método no lo lee y, en JLKT54, viene escalado por el firmware (`.specs/capacidad-estanque-fuente-can`, mapeo AVL). No agrega nada.
- FHJS10 manda el 107 (consumo que calcula el propio módulo). Booster no lo lee y esta spec no lo agrega.
- KZXB64 no manda la ignición (239). La regla no puede depender de ella.

## Regla de detección

Por camión con equipo Teltonika y no retirado, sobre la misma ventana de 30 días del análisis:

- **Contador del motor (83):** el 83 está en ≥ 20 % de los puntos, su última lectura tiene ≤ 7 días y avanzó ≥ 10 L en la ventana.
- **Nivel en porcentaje (89):** el 89 está en ≥ 20 % de los puntos, su última lectura tiene ≤ 7 días y tomó ≥ 10 valores distintos.
- **Ninguna:** ni lo uno ni lo otro.

La salida es `fuente_detectada`: `contador_y_nivel`, `contador`, `nivel` o `ninguna`, más los datos que la justifican (porcentaje de puntos, última lectura, litros que avanzó el 83, valores distintos del 89) para que el panel muestre por qué. Es una función pura en `packages/fuel-deviation`, con pruebas sobre los casos de la tabla.

Con la tabla de arriba da: KFKW23, KZXB64, LFGR63 y PLFL57 `contador_y_nivel`; JLKT54 y JWTH77 `nivel`; VFZH68, FHJS10, KWYB30, KZBB26 y RCPC20 `ninguna`.

## Qué usa la fuente detectada

1. **Trabajo de análisis** (`/admin/jobs/analizar-combustible`): recorre todos los camiones con equipo y no retirados. Primero calcula la detección con una consulta agregada, sin leer la serie. Solo lee la serie y corre el método si hay contador o nivel. Guarda `fuente_detectada` y sus datos en el análisis (`version_metodo` 3, sin migración: va en `resultado`).
2. **Qué ve el cliente en Booster Fleet** (ver D1):
   - Con contador: igual que hoy (litros del contador, desviaciones confirmables, balance del mes).
   - Solo nivel, con litros por punto calibrados con las cargas (origen `cargas`): consumo entre cargas en litros y L/100 km.
   - Solo nivel, sin esa calibración: nivel en %, sin litros ni L/100 km, y el aviso «Registra 3 cargas para ver los litros».
   - Ninguna: «El equipo de este camión no envía combustible», con la acción de D3.
3. **Trayectos del camión:** la fuente de cada trayecto sale de la detección guardada: con contador, litros del contador; si no, sin litros. Sin análisis guardado, sin litros.
4. **Huella:** sin cambios en el cálculo. El contador `huella_canbus_no_usado_total` cuenta una falta del 83 si la última detección tenía contador (hoy: si estaba marcado `83`).
5. **Página Flota y Revisión de combustible del panel:** muestran la fuente detectada y sus datos en vez de la etiqueta. El aviso `configurado_83_sin_lecturas` pasa a «Dejó de enviar el contador»: la detección anterior tenía contador y la actual no.
6. **Ficha del camión (dueño y admin):** se quita el selector de fuente (D2). Queda la capacidad del estanque, que la edita quien gestiona el dispositivo, y una línea de solo lectura con lo que envía el equipo.

## Decisiones del PO

- **D1. Camión solo con nivel y sin calibración:** el cliente ve el nivel en % y el aviso de registrar cargas, sin litros ni L/100 km. *Recomendada.* Alternativa: litros con la capacidad declarada, como hoy (es lo que da 55,9 L/100 km).
- **D2. El selector de fuente desaparece** para todos, también para Booster. La columna `fuente_combustible_can` se deja de leer y de escribir; `POST` y `PATCH /vehiculos` ignoran el campo y el `GET` deja de devolverlo y devuelve `fuente_detectada`. Borrar la columna es una migración `contract` aparte, con su propio visto. *Recomendada.*
- **D3. «Pedir a Booster»** deja de pedir la fuente y pasa a «Pedir que configuren el equipo», visible solo con detección `ninguna` (FHJS10: el equipo manda RPM y velocidad por CAN, pero no combustible). Al resolverla, Booster ya no elige nada. Requiere un tipo nuevo de solicitud (migración expand-only). *Recomendada.* Alternativa: retirar el botón.
- **D4. Ignorar un sensor de nivel defectuoso:** un interruptor solo de Booster, con motivo, que hace tratar el 89 de un camión como ausente (caso JWTH77: 27 de sus 46 «cargas» en 30 días son subidas que vuelven en menos de una hora). Columna nueva, expand-only. *Recomendada no hacerlo en esta spec:* con D1, un camión solo con nivel no muestra litros hasta calibrar con al menos 3 cargas registradas por el cliente, no con las subidas que ve el sensor. Si con esas cargas el consumo de JWTH77 sale mal, se agrega.
- **D5. Umbrales:** 20 % de los puntos, última lectura ≤ 7 días, el 83 avanza ≥ 10 L, el 89 toma ≥ 10 valores distintos. *Recomendados:* separan bien los once camiones de hoy (el caso más justo, PLFL57, está en 48 %).

## Entregas (un PR cada una)

1. **Detección** (sin cambios visibles al cliente): la función pura con sus pruebas (rojo exhibido), la consulta agregada, el análisis con `fuente_detectada` (versión 3) para todos los camiones con equipo, y el panel con la detección al lado de la etiqueta. Sirve para comparar en prod antes de cambiar lo que ve el cliente.
2. **Consumo:** Booster Fleet (D1), trayectos, contador de la huella y avisos de la página Flota leen la detección.
3. **Configuración:** sin selector de fuente en la ficha (D2), «Pedir que configuren el equipo» (D3) y el panel de solicitudes sin elegir fuente.

## Criterios de éxito

1. La detección de los once camiones da lo que dice la tabla, corrida con el código real sobre prod en solo lectura y publicada en el PR de la entrega 1.
2. VFZH68 y FHJS10 dejan de figurar como camiones con combustible en el panel, y JWTH77 aparece con nivel, sin que nadie toque su configuración.
3. Con D1, JLKT54 no le muestra al cliente litros ni L/100 km mientras no tenga 3 cargas registradas. Con 3 cargas, muestra el consumo calibrado.
4. KFKW23, KZXB64, LFGR63 y PLFL57 muestran en Booster Fleet lo mismo que antes del cambio (mismos litros, desviaciones y balance).
5. Un camión que deja de enviar el 83 por más de 7 días pasa a `nivel` o `ninguna` en la corrida siguiente, y la página Flota avisa «Dejó de enviar el contador».
6. Ningún flujo de la app pide elegir 83, 84 u 89.
7. Pruebas por regla de la detección, y las pruebas actuales de la huella sin editar.
8. El trabajo de análisis sigue en menos de 1 minuto para toda la flota (hoy: 5,5 s para 4 camiones).

## Fuera de alcance

- Leer el 107 o el 84.
- Configurar los equipos Teltonika (lo hace operación en FOTA WEB; ojo con «Autoscan», que apagó el CAN de los Scania en julio).
- Mostrar en la vista en vivo el odómetro, las horas de motor o el consumo.
- Borrar la columna `fuente_combustible_can` (migración `contract` aparte).
- Recalcular certificados ya emitidos.
