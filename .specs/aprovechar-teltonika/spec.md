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
