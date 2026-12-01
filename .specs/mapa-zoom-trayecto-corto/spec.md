# Spec — El mapa no se acerca al máximo con un trayecto corto

**Pedido**: el PO, el 2026-12-01, con una captura de la ficha de VFZH68 (`/app/vehiculos/:id`):
«Último trayecto en el mapa» de 0,0 km muestra solo un trozo de calle, sin nada que permita
reconocer dónde está el camión.

## Problema

`TrazaMapPreview` (y `EcoRouteMapPreview`) encuadran el mapa con `fitBounds` sobre el rectángulo
que cubren los puntos (`boundsOf`). Si todos los puntos caen en el mismo lugar (un trayecto de
0,0 km, o un camión detenido), el rectángulo mide cero y Google acerca el mapa al zoom máximo.

## Cambio

- `conEncuadreMinimo(bounds)` en `apps/web/src/lib/polyline.ts`, pura: si el rectángulo mide
  menos de 0,01° de alto o de ancho (unos 1,1 km), lo agranda a 0,01° alrededor de su centro. Un
  rectángulo más grande queda igual.
- `TrazaMapPreview` y `EcoRouteMapPreview` encuadran con `conEncuadreMinimo(boundsOf(...))`.
- 0,01° deja el mapa más o menos en el zoom 14 que usa `VehicleMap` para un solo punto.

Sin API, sin migración, sin Terraform.

## Criterios de éxito

- Tests de `conEncuadreMinimo`: un punto se agranda a 0,01° centrado; un rectángulo angosto solo
  crece en la dimensión angosta; uno de más de 0,01° no cambia.
- Test de `TrazaMapPreview`: con todos los puntos iguales, `fitBounds` recibe un rectángulo de
  0,01°.
- `pnpm run ci` en verde.
- Después del deploy, la ficha de VFZH68 con un trayecto corto muestra calles y nombres alrededor
  del camión (lo mira el PO; en local no hay clave de Maps).

## Fuera de alcance

`FleetMap` (ya fija zoom 13 con un solo vehículo) y `VehicleMap` (zoom 14 fijo).
