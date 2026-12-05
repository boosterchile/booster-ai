# Posición en el detalle de la asignación, solo con el viaje en curso

**Slug:** `posicion-detalle-asignacion-por-estado` · **Rama:** `fix/posicion-detalle-asignacion-por-estado` · **Base:** `origin/main`

**Estado:** aceptada por el PO el 2026-12-05 («Sí, corrígelo»).

## Problema

`GET /assignments/:id` devuelve `assignment.ubicacion_actual` con el último punto del vehículo sea cual sea el estado del viaje. El seguimiento público y el detalle del generador ya entregan posición solo con el viaje `asignado` o `en_proceso` (`.specs/tracking-privacy-position-ttl`, `POSITION_VISIBLE_STATUSES`). El detalle de la transportista quedó fuera de esa regla.

## Alcance

Solo el handler `GET /assignments/:id` en `apps/api/src/routes/assignments.ts` y su test. No cambia la forma de la respuesta: `ubicacion_actual` ya admite `null`, y la pantalla ya lo trata.

## Entradas y salidas

- Entrada: la misma petición de hoy.
- Salida: con el viaje en `asignado` o `en_proceso`, `ubicacion_actual` como hoy (último punto válido del vehículo). En cualquier otro estado, `ubicacion_actual: null` y no se lee la telemetría.

Se usa la misma lista de estados que el seguimiento (`POSITION_VISIBLE_STATUSES`): una sola regla, y un estado nuevo queda sin posición por defecto.

## Criterios de éxito

1. Viaje `entregado` con vehículo y telemetría: `ubicacion_actual` es `null` y la telemetría no se consulta.
2. Lo mismo con `cancelado`.
3. Viaje `asignado` y `en_proceso`: `ubicacion_actual` trae el último punto, como hoy.
4. El resto de la respuesta no cambia.

## Fuera de alcance

Quién es hoy el dueño del vehículo de una asignación antigua, y los datos de asignaciones ya cerradas.
