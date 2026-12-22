# Aprovechar la información del Teltonika

**Estado**: aceptada por el PO el 2026-12-22, con las decisiones D1 a D4. El detalle
de las entregas 2 a 5 se escribe en el PR de cada una.

El 2026-12-22 se comparó lo que los FMC150 envían a prod con lo que Booster lee.
El PO pidió cinco entregas, en este orden y con un PR por entrega:

1. Corregir el doble conteo de excesos de velocidad en el puntaje.
2. Mostrar el ralentí.
3. Mostrar el manejo por camión y por conductor, sin depender de un viaje.
4. Mantenciones por kilómetros u horas de motor.
5. Alertas de temperatura del motor y AdBlue.

## Decisiones del PO (2026-12-22)

- **D1, ralentí:** cuenta el tiempo detenido con el motor andando desde 5 minutos
  seguidos. Últimos 7 días, en Booster Fleet y en la ficha del camión.
- **D2, manejo:** eventos por cada 100 km, por camión. El conductor se muestra solo
  en los tramos con viaje asignado: sin viaje, Booster no sabe quién conduce.
- **D3, mantenciones:** «Próxima» al faltar 1.000 km o 50 horas de motor y «Vencida»
  al llegar. La fecha sigue valiendo: manda lo que ocurra primero. Las horas se
  cuentan desde que se programa la mantención.
- **D4, alertas:** temperatura del motor sobre 105 °C por 5 minutos y AdBlue bajo
  15 %, solo en pantalla. Sin mensajes hasta validar los valores en un camión.

## Entrega 1: excesos sin doble conteo

**Problema.** El equipo manda el IO 255 al superar el límite de 90 km/h
(parámetro 11104) y otra vez al bajar de él. Ambos avisos se guardan como
`exceso_velocidad` y el puntaje resta 2 puntos por cada uno. En 30 días hubo
14.573 eventos: 7.326 de inicio y 7.247 de término. En todo el historial los
avisos se separan sin ambigüedad: ningún valor entre 89 y 91 km/h.

**Cambio.** El puntaje ignora los `exceso_velocidad` que no superan los 90 km/h.
Se filtra al leer, no al guardar: así el historial queda corregido y completo.

**Criterios.** Todos con `pnpm --filter @booster-ai/driver-scoring exec vitest run`:

- Dado un exceso con inicio (93) y término (87), cuando se calcula el puntaje,
  entonces cuenta 1 exceso, resta 2 puntos y suma 1 evento por hora.
- Dado un término sin inicio, entonces no resta.
- Dado un evento a 90 km/h, entonces no cuenta; a 91, sí.
- Dado un frenado con severidad 33, entonces cuenta: el límite es solo de velocidad.

**Archivos.** `packages/driver-scoring/src/{calcular-score,index,tipos}.ts` y su test;
`calcular-score-conduccion-viaje.ts` del API (el conteo del log) y un comentario de
`packages/codec8-parser/src/green-driving.ts`.

**Fuera.** Recalcular los puntajes ya guardados (toca datos de prod), cambiar los
pesos o normalizar por distancia, y tocar la configuración de los equipos.

**Staging.** Entregar un viaje cuyo camión tenga excesos en su ventana y comparar
`excesosVelocidad` del desglose con los eventos sobre 90 km/h de esa ventana.

## Entrega 2: ralentí

**Problema.** Los camiones pasan horas detenidos con el motor andando y Booster no
lo muestra. En 7 días, con esta regla, fueron unas 34,6 horas en 8 camiones.

**Regla (D1).** Motor andando según `resolverEstadoMotor` (RPM, y si no hay, el
voltaje del alternador), con velocidad GPS de hasta 5 km/h, durante 5 minutos
seguidos o más. Un silencio de más de 5 minutos corta la detención y no suma.
Así también se cubren los camiones que no envían CAN.

**Cambio.** `GET /booster-fleet/actividad`, solo para dueño y admin de una empresa
transportista: por camión, horas, detenciones, la más larga y horas de motor de los
últimos 7 días. Lo cuenta Postgres en el momento: 1,0 s para 9 camiones y 260.000
puntos de prod. Sin migración. La web lo muestra en Booster Fleet, de mayor a menor,
y en la ficha del camión.

**Criterios.**

- Dado un camión con detenciones de 30, 12 y 4 minutos, entonces suma 0,7 h en 2.
- Dados 5 minutos justos, cuentan; dado un silencio de más de 5, no suma.
- Dadas 324 combinaciones de RPM, llave, voltaje y velocidad, entonces el SQL y
  `resolverEstadoMotor` dan lo mismo.
- Dada otra empresa, sus camiones no aparecen.

  Prueba: `vitest run --config vitest.integration.config.ts test/integration/actividad-flota.integration.test.ts` en `apps/api`.
- Dado un conductor o una empresa que no es transportista, entonces responde 403.
  Prueba: `vitest run src/routes/booster-fleet.test.ts` en `apps/api`.
- Dado un camión sin puntos que digan si el motor andaba, entonces no se muestra; si la lectura
  falla, se dice. Prueba: `vitest run src/components/booster-fleet` en `apps/web`.

**Fuera.** Litros o pesos gastados en ralentí, avisos y separar esperas de carga.

**Staging y prod.** Abrir Booster Fleet con sesión de dueño y comparar las horas de
un camión con la consulta sobre `telemetria_puntos`.

## Entrega 3: manejo por camión y por conductor

**Problema.** Los eventos de manejo solo se ven dentro de un viaje, y casi todo lo
que recorre la flota ocurre sin viaje en Booster.

**Regla (D2).** Eventos de los últimos 7 días por cada 100 km: excesos (una vez cada
uno, como en la entrega 1), aceleraciones, frenados y curvas bruscas. Bajo 50 km no
hay tasa, solo conteo: es el mínimo que Booster Fleet ya usa para comparar consumo.

**Kilómetros.** Se suman desde la velocidad GPS, sin contar silencios de más de 5
minutos. El odómetro no sirve de base común: dos camiones con movimiento no tienen CAN
y en tres salta entre valores. Donde el odómetro es estable, la velocidad da entre 1 %
y 7 % menos.

**Conductor.** Solo entre la recogida y la entrega de un viaje no cancelado con
conductor. Dos cargas en la misma ruta cuentan una vez. Lo que no se sabe no se le
atribuye a nadie: si el conductor cambió en ruta, al actual le cuenta desde el cambio;
con dos conductores a la vez en el camión, a ninguno; y un viaje recogido hace más de
30 días sin entregar no cuenta (el mismo tope del enlace público de seguimiento). Al 2026-12-22 no hay viajes
así en los últimos 7 días, de modo que el bloque aparecerá cuando los haya.

**Cambio.** `GET /booster-fleet/actividad` agrega `manejo` y `manejo_por_conductor`.
Sin migración.

**Criterios.** En `actividad-flota.integration.test.ts` y `src/components/booster-fleet`:

- Dados 120 km con 1 exceso (inicio y término), 1 frenado, 1 aceleración y 3 curvas,
  entonces son 6 eventos y 5 cada 100 km.
- Dado un silencio de 100 minutos, entonces no suma kilómetros.
- Dado un tramo sin viaje, entonces cuenta para el camión y para ningún conductor.
- Dado un camión que no se movió, entonces no se muestra.

**Fuera.** Conductor habitual sin viaje, nota o ranking de conductores y avisos.

## Entrega 4: mantenciones por kilómetros u horas de motor

**Problema.** Una mantención solo vence por fecha. El kilometraje objetivo se guarda,
pero nada lo compara con el camión, y no hay forma de programar por horas de motor.

**Regla (D3).** Fecha, kilómetros y horas: manda lo que ocurra primero. «Próxima» al
faltar 1.000 km o 50 h de motor, «Vencida» al llegar. Sin lectura del camión, ese
objetivo no opina y la tarjeta lo dice.

- **Kilómetros:** el último odómetro CAN (IO 87) en los 7 días anteriores al último
  reporte del camión, así uno detenido en taller conserva su lectura. Si en esa ventana
  varía más de 10.000 km, está alternando entre valores y no se usa: pasa hoy
  en KWKF23.
- **Horas de motor:** desde que se programa, con la misma regla de motor andando del
  ralentí. Sirve también sin CAN. Al quitar el equipo se conserva lo ya contado.

**Cambio.** Migración 0109, aditiva: `horas_motor_objetivo`, `segundos_motor` y
`motor_contado_hasta`. El trabajo horario `analizar-combustible` suma lo anterior a las
últimas 24 h y el panel cuenta en vivo lo que sigue: así un punto que el equipo sube
tarde alcanza a contar, y el panel no relee meses de telemetría. No hay cambios de
infraestructura.

**Criterios.**

- Dado un objetivo de 100.000 km, entonces a 98.999 está programada, a 99.000 próxima y
  a 100.000 vencida; con 250 h, lo mismo a 199,9, 200 y 250. La fecha vencida manda.
  Prueba: `vitest run src/domain/booster-fleet.test.ts` en `packages/shared-schemas`.
- Dadas horas de motor en tres días, entonces acumularlas por partes da lo mismo que
  contarlas de una vez, y repetir el trabajo no suma dos veces.
- Dado un punto que llega tarde dentro de las 24 h, entonces cuenta.
- Dado un odómetro que salta o nulo, entonces no hay lectura; dado un camión detenido hace
  8 días, vale la última.
  Prueba: `test/integration/mantenciones-km-horas.integration.test.ts` en `apps/api`.
- Dado «120.000» en el formulario, entonces se guardan 120.000 km y no 120.
  Prueba: `vitest run src/components/booster-fleet` en `apps/web`.
- Dado un fallo al sumar horas, entonces el análisis de combustible corre igual.
  Prueba: `vitest run test/unit/admin-jobs-route.test.ts` en `apps/api`.

**Fuera.** Mantenciones que se repiten solas, avisos por mensaje, editar una mantención
y partir de un horómetro ingresado a mano.

**Staging y prod.** Programar una mantención con 1.000 km más que el odómetro del
camión y ver «Próxima»; al día siguiente, comprobar que `motor_contado_hasta` avanza.

## Entrega 5: alertas de temperatura del motor y AdBlue

**Problema.** Cinco camiones envían la temperatura del motor (IO 115) y tres el nivel de
AdBlue (IO 111). Booster los guarda y no los muestra.

**Regla (D4).**

- **Temperatura:** cada tramo sobre 105 °C de 5 minutos seguidos o más. Un silencio de más
  de 5 minutos lo corta. Sobre 150 °C es una falla de lectura y no cuenta.
- **AdBlue:** la mediana de las últimas 10 lecturas, bajo 15 %. No la última: JLKT54 mandó un
  10 % suelto entre 26.257 lecturas de 51 % en 7 días.

**Cambio.** `GET /booster-fleet/actividad` agrega `temperatura_motor` y `adblue` por camión.
La web muestra las alertas en Booster Fleet y las últimas lecturas en la ficha. Sin mensajes ni
migración. Un camión que no envía estas lecturas no aparece.
Es una tercera consulta en paralelo sobre la misma ventana: 0,15 s para la flota de JLKT54.

**Criterios.** `test/integration/actividad-flota.integration.test.ts` en `apps/api` y
`src/components/booster-fleet/alertas-motor.test.tsx` en `apps/web`:

- Dados 5 minutos justos sobre 105 °C, cuentan; dados 3, o 105 justos, no.
- Dada una lectura de AdBlue errada y suelta, no avisa; dado 14 % sostenido, sí; 15, no.
- Dado un camión sin esas lecturas en 7 días, entonces es null y no aparece.

**Hoy en prod.** En 7 días nadie pasa de 101 °C y los tres AdBlue están entre 51 y 99 %:
al publicar no habrá alertas.

**Fuera.** Mensajes, umbrales por camión e historial. El significado de los IO 111 y 115 se
dedujo de sus valores: falta compararlos con el tablero de un camión.

**Staging y prod.** Comparar la temperatura y el AdBlue de la ficha de JWTH77 con su tablero.
