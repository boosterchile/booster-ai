# «Tu primer viaje» no va en el Inicio de Booster Fleet

**Estado**: aceptada (decisión del PO del 2026-12-05).
**Se apoya en**: `.specs/frente4-alta-primer-viaje/` §5 («Tu primer viaje» en el Inicio de la empresa) y `.specs/booster-fleet-interfaz/` §4.2 (el Inicio del dueño y del admin de una empresa con Booster Fleet solo es la pantalla Flota). Acota §5 del frente 4; no reemplaza ninguna otra spec.
**No toca**: `GET /me/primer-viaje`, el bloque en el Inicio de las empresas con el plan Booster (transportistas con ofertas de carga y generadores), el matching, la emisión del certificado ni el esquema de la base.

## Objetivo

Que las empresas con el plan Booster Fleet no vean «Tu primer viaje». El plan Booster Fleet vende gestión de flota, no el recorrido hasta el certificado, y lo usan clientes que ya operan con sus camiones: en prod, TransJavier ve el bloque con «2 de 4 pasos listos» arriba de su panel de flota, aunque no lo contrató para eso.

## Entradas

- `productoDe(me)` (`apps/web/src/lib/producto.ts`): `fleet` para la transportista no generadora sin ofertas de carga.
- `puedeVerBoosterFleet(me)`: dueño o admin de esa empresa.

## Salidas

- `/app/booster-fleet` (Inicio del dueño y del admin con Booster Fleet solo) muestra la pantalla Flota sin «Tu primer viaje».
- El Inicio de `/app` sigue mostrando el bloque como fija §5 del frente 4 para las demás empresas (Booster completo y generadores); para Booster Fleet ya redirige a `/app/booster-fleet`.

## Criterios de éxito

1. Con prueba de componente y el rojo exhibido: el Inicio de Booster Fleet solo no monta «Tu primer viaje».
2. Las pruebas existentes del Inicio de `/app` (bloque visible para transportista con ofertas y para generador) siguen en verde.
3. `pnpm run ci` en verde.
