# Spec: mapa-unico-viaje (rediseño, frente 3)

- **Autor**: agente, por pedido del PO del 2026-11-30 («resolver lo que no se construyó»).
- **Estado**: aceptada por el pedido del PO.
- **Vinculada a**: `docs/design/rediseno-2026-11-25/FRENTES.md` §3 («un solo mapa por pantalla, que parte de la posición real del camión»), `.specs/viaje-por-fases/` §4, `.specs/conductor-vista-ruta-resultado/`.

## 1. Objetivo

Cada pantalla de un viaje muestra un solo mapa. Cuando se conoce la posición del camión, la ruta se dibuja desde ahí y no desde el origen de la carga.

## 2. Hoy

- Conductor (`/app/conductor`): dos mapas con la misma ruta, la tarjeta «Ruta eco-eficiente sugerida» y el panel «Cómo llegar». Los dos pueden quedar abiertos a la vez y los dos dibujan la ruta completa desde el origen, también con la carga ya retirada.
- Transportista (`/app/asignaciones/$id`): la tarjeta de ruta sugerida y la de recorrido real, que pueden abrirse a la vez.
- Generador y seguimiento público: un mapa o ninguno. No cambian.

## 3. Cambio

- `rutaDesdePosicion(puntos, posicion)` (función pura, `lib/polyline.ts`): corta la ruta en el vértice más cercano a la posición y la hace partir de ella.
- `EcoRouteMapPreview` acepta `posicion`. Con ella dibuja la ruta desde el camión, con un marcador «Camión» en vez del de origen, y encuadra ese tramo.
- Conductor: queda un solo mapa, el de «Cómo llegar» / «Ir al origen» / «Ir al destino». Parte de la última posición del teléfono cuando el camión no tiene equipo. La tarjeta «Ruta eco-eficiente sugerida» sale de esta pantalla (era la misma ruta).
- Transportista: con el viaje asignado se muestra la ruta sugerida, desde la posición del camión si se conoce; con la carga retirada o entregada, solo el recorrido real (que ya dibuja la ruta esperada). Nunca las dos.

## 4. Fuera de alcance

- Un componente de mapa común para toda la aplicación (frente 8): este cambio reutiliza los que existen.
- La posición en el teléfono del conductor cuando el camión tiene Teltonika: el teléfono no la conoce y la ruta parte del origen.
- Recalcular la ruta con Routes API desde la posición: se recorta la ya calculada.

## 5. Criterios de éxito

1. `rutaDesdePosicion` devuelve la ruta desde el vértice más cercano, precedida por la posición; con la posición más allá del final deja posición y destino; sin posición o sin puntos devuelve la ruta tal cual (test unitario).
2. `EcoRouteMapPreview` con `posicion` dibuja la polilínea recortada, muestra el marcador del camión y no el de origen (test de componente).
3. La pantalla del conductor no monta la tarjeta de ruta sugerida y pasa la posición del teléfono al único mapa (test).
4. El detalle de la asignación muestra la ruta sugerida solo con el viaje asignado y el recorrido real solo después (test).
5. `pnpm run ci` en verde.
