# Spec — El combustible se informa igual en toda la plataforma y al día

**Slug:** `combustible-claro`
**Pedido:** PO, 2026-12-02. Vio en la ficha de VFZH68 «Conecta el sensor», «No envía combustible» y «Pedir a Booster» a la vez, cuando el equipo ya envía el nivel. Su pedido: «Necesito que el sistema y la plataforma no generen confusión en la información que entregan o que solicitan. Si hay que cambiar para que quede bien, hay que hacerlo». Frente fuera de slot por pedido del PO.
**Estado:** aceptada por el PO el 2026-12-02 («Sí, empieza»).
**Reemplaza:** en `.specs/fuente-combustible-por-datos/spec.md`, la regla de detección (D5: porcentaje sobre 30 días y última lectura en 7 días). Mantiene D1, D2 y D3.
**No cambia:** el método de `packages/fuel-deviation`, la huella y los certificados.

## Problema

1. **La detección llega tarde.** La regla pide que el nivel aparezca en el 20 % de los puntos de 30 días.
   - VFZH68 empezó a enviar el nivel el 2026-12-01 a las 13:22 (hora de Santiago). Desde entonces lo trae en el 90 al 99 % de sus puntos, pero en el mes suma 5,9 %. La plataforma sigue diciendo «No envía combustible» y ofrece pedir que configuren el equipo.
   - Al revés, KZXB64 dejó de enviar todo el CAN el 2026-12-01 a las 14:46. Hoy no trae ni el contador ni el nivel, y la plataforma sigue diciendo que mide el consumo.
2. **Cada pantalla lo dice a su manera, y varias piden algo que no corresponde.**
   - «Conecta el sensor» (tarjeta Consumo de la ficha) y «Tus Teltonika no reportan sensor de combustible» (Trayectos) piden un sensor, cuando lo que falta es configurar el equipo.
   - «no tienen sensor de combustible conectado» (Trayectos), «dato no confiable · sin sensor de combustible» (nota de cada trayecto) y «No tiene equipo Teltonika» (Booster Fleet).
   - «informan el nivel en %, no en litros: sin la capacidad del estanque no calculamos litros» (Trayectos), «Completa la capacidad del estanque» (tarjeta Consumo) y «Falta la capacidad del estanque» (Booster Fleet). Piden la capacidad como si fuera la forma de tener litros. No lo es (punto 3).
3. **Los litros del nivel salen de dos formas distintas.** Booster Fleet calcula los litros con las cargas registradas (D1). Trayectos los calcula con el porcentaje por la capacidad declarada. Un mismo camión puede mostrar litros en una pantalla y «Faltan cargas» en otra.

## Regla de detección (reemplaza D5)

Booster mira las **últimas 500 lecturas del equipo con el camión en movimiento** (sobre 5 km/h) de los últimos 30 días. Son unas 2 a 4 horas de manejo.

- **Mide el consumo del motor** si el contador del motor viene en al menos 1 de cada 5 de esas lecturas y avanzó al menos 10 L en los 30 días. El avance descarta un contador fijo en 0.
- **Mide el nivel del estanque** si el nivel viene en al menos 1 de cada 5 de esas lecturas y tomó al menos 10 valores distintos en los 30 días. Los valores distintos descartan un sensor pegado.
- Si el camión no se movió en 30 días, se miran sus últimas 500 lecturas, en movimiento o no.

Por qué así:
- **Un camión estacionado no cambia de estado:** se miran sus últimas horas de manejo, no los días que estuvo parado.
- **Un equipo recién configurado se detecta en la primera corrida después de una hora de manejo.** Al revés, uno que deja de enviar se detecta cuando pasan unas 400 lecturas sin dato.
- **Se descarta «la última lectura en 7 días»:** la ventana ya es lo más reciente.

**Con datos de prod al 2026-12-02** (solo lectura, la misma consulta de la regla):

| Camión | Hoy dice | Con la regla nueva | Por qué |
|---|---|---|---|
| KFKW23, LFGR63 | Consumo y nivel | Consumo y nivel | 100 % de sus últimas lecturas en movimiento |
| PLFL57 | Consumo y nivel | Consumo y nivel | 87 % |
| JWTH77 | Nivel | Nivel | 100 % |
| JLKT54 | Nivel | Nivel | 84 %, sobre su último manejo (21 al 23 de noviembre) |
| **VFZH68** | No envía | **Nivel** | 100 % hoy, 35 valores distintos |
| **KZXB64** | Consumo y nivel | **No envía** | 0 % desde el 2026-12-01 a las 14:46 |
| FHJS10, KWYB30, KZBB26, RCPC20 | No envía | No envía | 0 % (RCPC20 trae un contador que no avanza) |

## Qué ve el cliente

Un solo estado por camión, con el mismo texto en todas las pantallas: la ficha, la tarjeta Consumo, Trayectos, Booster Fleet, «La semana» y el panel de Booster.

| Estado | Lo que se dice | Lo que se muestra | Lo que se le pide |
|---|---|---|---|
| Mide el consumo | «Mide el consumo del motor» | Litros, L/100 km y desviaciones | Nada |
| Mide el nivel, con 3 cargas | «Mide el nivel del estanque» | Nivel en %, litros y L/100 km | Nada |
| Mide el nivel, sin 3 cargas | «Mide el nivel del estanque» | Nivel en %, sin litros | «Registra 3 cargas para ver los litros» (lleva a registrar cargas) |
| No envía | «El equipo no envía combustible» | Kilómetros y trayectos | «Pedir que configuren el equipo», o «Pedido el <fecha>» si ya hay una solicitud abierta |

Nunca se dice «sensor», «Teltonika», «fuente CAN», «IO» ni «dato no confiable · sin sensor». Nunca se pide un sensor, ni la capacidad del estanque para tener litros.

**La capacidad del estanque** queda en la ficha, opcional. El texto de ayuda dice para qué sirve: «Booster la usa para revisar que las cargas registradas cuadren con el estanque». Ya no lleva a ningún aviso que la pida.

**Para Booster** (panel de plataforma): si el estado cambia de «mide» a «no envía», aparece el aviso «Dejó de enviar combustible el <fecha y hora>». Reemplaza a `dejo_de_enviar_contador` y vale también para el nivel. Es el caso de KZXB64.

## Litros del nivel: una sola forma

Los litros del nivel salen solo de la calibración del análisis: las cargas registradas o, si el camión también trae el contador, el contador. Es la regla D1, ahora en todas las pantallas.

- **Trayectos** (y «La semana», que usa sus litros cuando no hay porcentaje): dejan de multiplicar el porcentaje por la capacidad declarada. Sin calibración, muestran el porcentaje; con calibración, litros con los litros por punto del análisis.
- **Los umbrales de desviación** que hoy usan la capacidad declarada pasan a usar la capacidad que implica la calibración (100 × litros por punto). Sin calibración no hay litros del nivel, así que no hay desviación por nivel.

## Entregas (un PR cada una)

1. **Detección al día.** La regla nueva en `packages/fuel-deviation`, con TDD y rojo exhibido. El censo pasa a las últimas 500 lecturas en movimiento. Aviso «Dejó de enviar combustible» en el panel. Análisis versión 5.
2. **Un estado, un texto.** Los textos de la tabla en la ficha, la tarjeta Consumo, la página Trayectos (avisos y leyenda) y Booster Fleet. Se retiran «Conecta el sensor», «Completa la capacidad del estanque», la señal `falta_capacidad` y la nota «sin sensor de combustible». Se agrega «Pedido el <fecha>». «La semana» ya dice «Sin lectura de nivel en la semana» y no cambia.
3. **Litros del nivel desde la calibración.** Lo que va dentro de cada trayecto: sus litros, los umbrales de desviación y sus notas (hoy «Falta la capacidad del estanque.» y las que nombran el IO), con TDD y rojo exhibido.

## Criterios de éxito

1. Con datos de prod, la regla da la tabla de arriba: VFZH68 «Nivel» y KZXB64 «No envía».
2. Un camión que empieza a enviar el nivel cambia de estado en la primera corrida después de 100 lecturas en movimiento con el nivel. Lo prueba un test con esa secuencia.
3. Un camión estacionado 10 días conserva su estado. Lo prueba un test.
4. `git grep` sobre `apps/web/src` y los textos que entrega el api no encuentra «Conecta el sensor», «sensor de combustible», «Teltonika» en los textos de combustible al cliente, ni «Completa la capacidad del estanque». El nombre del equipo en otras pantallas (asociar el dispositivo, certificados) queda fuera.
5. Para un mismo camión, la ficha, la tarjeta Consumo, Trayectos y Booster Fleet dicen el mismo estado. Lo prueba un test por pantalla con los cuatro estados.
6. Un camión con solo nivel y sin cargas no muestra litros en ninguna pantalla.
7. `pnpm run ci` en verde en cada entrega.

## Fuera de alcance

- Borrar la columna `fuente_combustible_can` (migración `contract` aparte).
- La vista en vivo: muestra el último punto, sin estado. Su «Combustible: Sin dato» se revisa en otra spec si hace falta.
- Por qué KZXB64 dejó de enviar el CAN. Es operación: revisar el equipo en FOTA.
