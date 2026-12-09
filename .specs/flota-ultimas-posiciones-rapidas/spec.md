# La última posición de la flota se busca por vehículo, sin ordenar toda la telemetría

**Estado**: aceptada (PO, 2026-12-09: «Sí, arréglalo») · **Fecha**: 2026-12-09 · **Pedido**: PO (Felipe Vicencio), en la sesión del 2026-12-09: «mide /vehiculos/flota» y luego «Sí, arréglalo».

## 1. El problema

`GET /vehiculos/flota` (la lista y el mapa de Flota) tardó 15,7 s, 9,6 s y 4,6 s en tres cargas seguidas en prod el 2026-12-09 a las 15:15 (hora de Santiago), según los registros de pedidos del API.

### La causa, medida

`ultimasPosicionesDeVehiculos` (`apps/api/src/services/ultimas-posiciones-vehiculos.ts`) pide la última posición válida de cada vehículo con un `SELECT DISTINCT ON (vehiculo_id) … ORDER BY vehiculo_id, timestamp_device DESC` sobre todos los puntos de esos vehículos. Postgres no usa el índice parcial `idx_telemetria_vehiculo_gps_valido`: recorre la tabla entera y ordena en disco.

Medido en prod con `EXPLAIN (ANALYZE, BUFFERS)`, en solo lectura, para la empresa con 9 camiones con equipo (`telemetria_puntos`: 4,1 millones de filas, 3,1 GB):

| Consulta | Tiempo | Plan |
|---|---|---|
| La actual (`DISTINCT ON`) | 4.959 ms | Recorrido paralelo de la tabla, 3,7 millones de filas ordenadas en disco (unos 200 MB temporales), 9 filas de salida |
| Una búsqueda por vehículo (`LATERAL … ORDER BY timestamp_device DESC LIMIT 1`) | 5,6 ms | Índice `idx_telemetria_vehiculo_gps_valido`, 36 páginas leídas |

El tiempo de la consulta actual crece con la telemetría acumulada, no con la cantidad de vehículos.

Que la respuesta llegue a 15 s cuando la consulta sola dura 5 s se explica, por los horarios del registro, porque la pantalla pidió la flota varias veces en pocos segundos y las consultas se estorbaron entre sí. Esto es una inferencia: no se midió por separado.

## 2. Entradas y salidas

- **Entradas**: la lista de vehículos (id, IMEI propio, IMEI espejo) que ya recibe la función.
- **Salidas**: el mismo `Map` de id de vehículo a última posición. No cambia ningún contrato de API ni de pantalla, ni el esquema de la base.

## 3. El cambio

Las tres lecturas de la función pasan a buscar una fila por vehículo con `CROSS JOIN LATERAL (… ORDER BY timestamp_device DESC LIMIT 1)`:

1. Vehículos con equipo propio: por `vehiculo_id` en `telemetria_puntos`, con el filtro de coordenada válida escrito igual que el predicado del índice parcial.
2. Vehículos con equipo espejo: por `imei` en `telemetria_puntos` (índice `idx_telemetria_imei_gps_valido`).
3. Vehículos sin equipo: por `vehiculo_id` en `posiciones_movil_conductor` (índice `idx_posmovil_vehiculo_ts`).

Las filas que devuelve la base pasan por Zod antes de usarse. Sigue siendo una consulta por fuente, no una por vehículo. Sin migración ni índice nuevo.

## 4. Criterios de éxito

- **SC1**: ninguna de las tres lecturas usa `DISTINCT ON`; cada una trae a lo más una fila por vehículo con `LATERAL` y `LIMIT 1`. Prueba unitaria sobre el SQL que se envía.
- **SC2**: la salida no cambia: última posición válida por vehículo, descartando coordenadas nulas y (0,0); el espejo lee por IMEI; el vehículo sin equipo lee el GPS del teléfono; sin posición, el id no está en el resultado. Pruebas unitarias y la prueba de integración `flota-plataforma` contra Postgres real.
- **SC3**: en prod, en solo lectura, la consulta nueva para los 9 camiones de la empresa medida usa el índice y termina en menos de 100 ms.
- **SC4**: tras desplegar, `GET /vehiculos/flota` responde en menos de 2 s en los registros del API. Se comprueba después del release.

## 5. Fuera de alcance

- Que la pantalla de Flota pida `/vehiculos/flota` varias veces seguidas.
- Las demás lecturas de última posición (`/vehiculos/:id/ubicacion`, seguimiento público, asignaciones), que ya buscan un solo vehículo con `LIMIT`.
