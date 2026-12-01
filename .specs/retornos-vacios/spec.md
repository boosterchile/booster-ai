# Retornos vacíos y kilómetros vacíos evitados

**Estado**: aceptada por el PO el 2026-12-01, con las cuatro decisiones de «Decisiones del PO» (pedida el 2026-11-30). Define un dato nuevo que se muestra al cliente y agrega una lectura al API.
**Completa**: el frente 5 de `docs/design/rediseno-2026-11-25/FRENTES.md`, viñetas «Nuevo: el dato de retornos vacíos del mes y de kilómetros vacíos evitados» y «Lo que no está contratado […] aparece como una invitación, con un dato propio de esa empresa».
**Se apoya en**: ADR-021 §6.4 (retorno vacío atribuido al tramo con carga), `actualizar-factor-matching.ts` (la misma geometría), ADR-091 (sello «Estimado») y `.specs/frente5-dos-servicios/`.
**Maquetas**: `TransportistaSoloFleet` («Tus camiones volvieron vacíos 14 veces este mes»), `TransportistaOfertas` («4 fueron retornos: 310 km que no hiciste vacío») y `TransportistaEmpresa`.

## Problema

El lema dice que con Booster se transporta más y se evitan kilómetros vacíos, y la aplicación no lo muestra con una cifra de la empresa. Las maquetas la usan en dos lugares y hoy no existe, ni tiene definición.

Lo que sí existe:

- `metricas_viaje.factor_matching_aplicado`: qué parte del retorno de un viaje quedó cubierta por el viaje siguiente del mismo camión. Se calcula una vez, al confirmar la entrega, cuando el viaje siguiente normalmente todavía no existe. En prod al 2026-11-30: 1 de 13 métricas lo tiene y ninguna es mayor que cero.
- `ofertas.retorno_con_carga`: si el matching vio al camión yendo hacia el origen al ofertar. Es una señal del momento de la oferta, no de lo que pasó.

Ninguna de las dos sirve como cifra del mes: la primera queda congelada antes de saber, y la segunda es una predicción.

## Definición

**La unidad es el viaje entregado con camión conocido.** Cuenta cualquier viaje de la empresa transportista, de Booster Spot o propio.

**El retorno de un viaje** es el tramo desde su destino de vuelta a su origen. Su largo es la distancia en línea recta entre ambos por 1,3, el mismo factor vial que ya usan el certificado y el seguimiento público. Se usan las coordenadas del viaje; si falta alguna, el centro de la región, como hoy.

**El viaje siguiente** de un camión es el primero que ese mismo camión retira después de la entrega, dentro de la ventana de retorno: 48 horas (decisión R1).

**Fracción cubierta** `f`, entre 0 y 1: cuánto del retorno quedó cubierto por el viaje siguiente. Es la regla de `calcularFactorMatchingGeo`, que hoy solo recibe regiones, aplicada a los puntos del viaje cuando existen:

- `f = 1` si el viaje siguiente parte a menos del 10 % del largo del retorno desde el destino.
- `f = 0` si parte tan lejos del destino como el origen, o más.
- En medio, proporcional: `1 − (distancia del destino al origen siguiente) / (largo del retorno)`.
- Sin viaje siguiente dentro de la ventana, `f = 0`.

**Cada retorno queda en uno de tres estados:**

| Estado | Cuándo |
|---|---|
| Con carga | `f ≥ 0,5` |
| Vacío | `f < 0,5`, con la ventana ya cerrada o con un viaje siguiente que no lo cubre |
| Por resolver | La ventana sigue abierta y el camión todavía no retira otro viaje |

**Las cifras del mes** (mes en curso, hora de Santiago, por fecha de entrega):

- **Retornos vacíos**: cuántos retornos quedaron vacíos.
- **Kilómetros vacíos**: la suma de `largo × (1 − f)` de los retornos vacíos y con carga.
- **Kilómetros vacíos evitados**: la suma de `largo × f`.
- **Evitados con Booster Spot**: la parte de los evitados cuyo viaje siguiente es de Booster Spot (`viajes.origen_alta = 'marketplace'`). Es lo que la plataforma puede atribuirse; cuando el viaje siguiente es propio, el mérito es del transportista.

Los retornos por resolver no entran en ninguna cifra y la respuesta dice cuántos son.

**Retornos que no se pueden ubicar.** Tampoco entran en ninguna cifra, y la respuesta dice cuántos son (`sin_ubicacion`), los retornos de estos tres casos, precisados al implementar el cálculo (#1183):

- Falta el punto de origen o el de destino: no hay coordenadas ni región conocida.
- El retorno mide cero: origen y destino caen en el mismo punto, como pasa cuando ambos usan el centro de la misma región. Contarlo daría un «vacío» de 0 km.
- Hay viaje siguiente, pero no se sabe de dónde parte: no se afirma ni vacío ni con carga.

### Lo que la cifra no es

- **No es una medición.** No mira por dónde anduvo el camión: es geometría entre los puntos de los viajes registrados. Se muestra con el sello «Estimado» y nunca con «Medido».
- **No ve los viajes que la empresa no registra en Booster.** Un camión que volvió cargado por un trato que no pasó por la plataforma cuenta como vacío. Por eso el texto dice «según los viajes registrados en Booster».
- **No cambia el certificado.** `factor_matching_aplicado` y el ahorro que imprime el PDF siguen como están (ADR-021). Ver «Hallazgo aparte».

## Entradas

- `asignaciones` entregadas de la empresa con camión, y su `viajes` (origen, destino, coordenadas, región, `origen_alta`, `entregado_en`, ventana de retiro).
- Los viajes posteriores de esos mismos camiones, hasta el cierre de la ventana.
- La ventana de retorno y el umbral de «con carga», como constantes del paquete.

## Salidas

1. **Función pura** `resumirRetornos(viajes, ahora, opciones)` en `packages/matching-algorithm` (el dominio es el del matching; no calcula emisiones). Devuelve el estado de cada retorno y las cifras del mes. Sin base de datos ni reloj propio.
2. **API, solo lectura**: `GET /assignments/retornos-mes`, con los permisos de `GET /assignments/huella-mes`. Responde:
   ```json
   {
     "mes": "2026-11",
     "viajes_entregados": 12,
     "sin_ubicacion": 0,
     "retornos": { "con_carga": 4, "vacios": 7, "por_resolver": 1 },
     "km_vacios": 1840,
     "km_evitados": 310,
     "km_evitados_spot": 310,
     "ventana_horas": 48
   }
   ```
   Kilómetros redondeados al entero. Con span y métrica de negocio, como exige el contrato.
3. **Invitación con dato** (`ServiciosContratados` en Empresa y el Inicio de Booster Fleet solo), cuando Booster Spot no está contratado:
   - Con al menos un retorno vacío: «Según los viajes registrados en Booster, tus camiones volvieron vacíos N veces este mes: unos X km. Con Booster Spot recibes ofertas para esos retornos.» Con el sello «Estimado».
   - Sin retornos vacíos o sin viajes entregados: la invitación de hoy, sin cifra. Nunca «0 veces».
4. **Servicio completo** (pie de Ofertas y tarjeta en Empresa): «Este mes K de tus viajes fueron retornos con carga: unos X km que no hiciste vacío», y debajo cuántos de esos kilómetros vinieron de Booster Spot. Sin retornos con carga, no se muestra.
5. Las cifras de kilómetros pasan por un formateador único, como las de emisiones (`una-sola-verdad-por-dato`).

## Criterios de éxito

1. `resumirRetornos` tiene pruebas con estos casos, cada uno con su resultado esperado escrito: viaje sin siguiente y ventana cerrada (vacío); sin siguiente y ventana abierta (por resolver); siguiente que parte en el destino (con carga, `f = 1`); siguiente a medio camino (`f` proporcional, a un lado y al otro de 0,5); siguiente fuera de la ventana (vacío); viaje sin coordenadas (usa la región); viaje sin región conocida (no entra y se cuenta aparte); dos camiones que no se mezclan.
2. El mes se corta en hora de Santiago: un viaje entregado el día 1 a las 00:30 de Santiago cuenta en ese mes aunque en UTC sea el día anterior.
3. `GET /assignments/retornos-mes` responde 403 a una empresa que no es transportista y solo lee viajes de la empresa activa.
4. Una empresa sin viajes entregados en el mes ve la invitación sin cifra; el texto «0 veces» no aparece en ninguna pantalla.
5. La cifra de retornos vacíos y la de kilómetros son las mismas en Empresa y en el Inicio de Booster Fleet solo (`una-sola-verdad.spec.ts` las compara).
6. Toda cifra de kilómetros vacíos sale con el sello «Estimado».

## Decisiones del PO

Tomadas el 2026-12-01; el PO aceptó las cuatro recomendaciones.

- **R1 · Ventana de retorno: 48 horas.** Es cuánto después de la entrega puede retirar el viaje siguiente para contar como retorno con carga. El certificado usa 7 días para su propio cálculo, pero ahí el error favorece al cliente en una cifra que hoy casi nunca se activa; aquí una ventana larga contaría como «retorno con carga» un viaje retirado cinco días después, con el camión ya de vuelta en su base, e inflaría los kilómetros evitados. Se descartó usar 7 días para tener una sola regla: quedan dos ventanas distintas, esta y la del certificado.
- **R2 · Umbral de «con carga»: `f ≥ 0,5`.** El viaje siguiente cubre al menos la mitad del retorno. Se descartó contar cualquier `f > 0`.
- **R3 · Quién se lleva el mérito: el total y, aparte, la parte de Booster Spot.** Se descartó mostrar solo lo de Booster Spot.
- **R4 · Texto de la invitación: siempre «según los viajes registrados en Booster».** La maqueta dice «Tus camiones volvieron vacíos 14 veces», que afirma más de lo que el dato sabe.

## Lo que hay hoy en prod (2026-11-30, solo lectura)

12 viajes entregados, todos de Booster Spot y de una sola empresa, con 5 camiones; 10 tienen coordenadas de origen y 3 de destino, así que la mayoría usaría el centro de la región. No hay viajes propios entregados. Con estos datos las cifras serían casi todas «vacío» y, para una empresa con Booster Fleet solo, no habría dato: la invitación seguiría sin cifra hasta que registre viajes propios. La spec deja el dato listo; no lo hace aparecer.

## Hallazgo aparte

`factor_matching_aplicado` se calcula solo al confirmar la entrega. El viaje siguiente casi nunca existe en ese momento, así que el ahorro por retorno que imprime el certificado es cero en la práctica (0 de 13 en prod). Recalcularlo cuando aparece el viaje siguiente cambiaría cifras de certificados ya emitidos y toca ADR-021: es una decisión aparte, con su propia spec. Esta spec no lo toca.

## Fuera de alcance

- Medir el retorno con Teltonika (si el camión volvió y por dónde). Daría una cifra «Medida», y necesita saber cuándo un camión va cargado.
- El ahorro de ruta y el «calza con un retorno» de cada oferta (`TransportistaOfertas`): es el dato por oferta, antes del viaje; va con ADR-094 y ADR-095.
- Emisiones evitadas por retornos: salen del certificado, no de esta cifra.
- Cifras por camión o por conductor, e históricos de meses anteriores.
