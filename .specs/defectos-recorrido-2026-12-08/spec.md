# Defectos del recorrido de prod del 2026-12-08

**Estado**: aceptada · **Fecha**: 2026-12-08 · **Pedido**: PO (Felipe Vicencio), en la sesión del 2026-12-08: «Arregla los defectos anotados del recorrido».

## 1. El problema

El recorrido de prod del 2026-12-08 (generador de prueba y transportista, solo lectura, con `76611ed9`) dejó seis defectos anotados en `docs/handoff/CURRENT.md`. Todos son de la web. El API no cambia.

| # | Pantalla | Qué se ve hoy |
|---|---|---|
| 1 | Panel de Booster, con una cuenta que no es de Booster | El código `forbidden_platform_admin` dos veces y las 16 tarjetas del panel |
| 2 | Inicio del generador, en pantalla angosta | «Regla pendiente» se sale de su columna y tapa «Huella diciembre» |
| 3 | Detalle de una carga entregada | «Ubicación del vehículo», «sin posición todavía», «Sin posición GPS aún» y «Ver en vivo» |
| 4 | Empresa, sección Equipo | Correos de relleno (`…@boosterchile.invalid`) como si fueran el correo de la persona |
| 5 | Huella y certificados | La ayuda de la línea del método dice «Método de cálculo (ADR-077)» |
| 6 | Detalle de la carga y vista en vivo | Decimales con punto: «464.85 km», «21.9 °C» |

## 2. Entradas y salidas

- **Entradas**: `GET /me` (`user.is_platform_admin`), el estado de la carga, el correo de cada miembro, las métricas de la carga y la temperatura de la vista en vivo. Ninguna respuesta del API cambia.
- **Salidas**: lo que dibuja cada pantalla.

## 3. Criterios de éxito

- [x] **SC1 — El panel no se dibuja para quien no es de Booster.** `PlatformAdminFrame` lee `/me`. Si responde y la persona no tiene `is_platform_admin`, o no tiene registro, muestra «Esta sección es del personal de Booster.» con un enlace a `/app` y no monta el contenido: no salen pedidos al panel ni se ve su código de error. Mientras `/me` carga muestra «Cargando…». Si `/me` falla, monta el contenido como hoy: el API sigue siendo quien niega.
- [x] **SC2 — «Regla pendiente» no tapa el rótulo vecino.** En `MoneyPair` el rótulo y el distintivo pasan a la línea siguiente cuando no caben, y el distintivo no se parte.
- [x] **SC3 — La ubicación solo con el viaje en curso.** En el detalle de la carga, «Ubicación del vehículo» se muestra con la carga en `asignado` o `en_proceso`, los mismos estados con que el API entrega la posición (`.specs/posicion-detalle-asignacion-por-estado`). En los demás estados no aparece.
- [x] **SC4 — Un correo de relleno no se muestra.** En Equipo, un correo que termina en `@boosterchile.invalid` se reemplaza por «Sin correo». El RUT va separado del correo por « · ».
- [x] **SC5 — Sin siglas internas para el cliente.** La ayuda de la línea del método dice «Método de cálculo».
- [x] **SC6 — Decimales con coma.** La distancia estimada y la real del detalle de la carga, y las dos temperaturas de la vista en vivo, se escriben con el formato de Chile: «464,85 km», «21,9 °C».

## 4. Lo que no entra

- La ficha del vehículo tarda más de 8 s en cargar: es de rendimiento y pide medir antes.
- Las cuatro pantallas del panel que no usan `PlatformAdminFrame` (algoritmo, observabilidad, solicitudes de cuenta y configuración del sitio): ya tratan el 403 por su cuenta.
- Otros decimales con punto fuera de las dos pantallas donde se vieron.
- Lo que quedó sin ver: el panel con cuenta de Booster y las pantallas del conductor.

## 5. Pruebas

Una prueba por criterio, junto al archivo que cambia, escrita antes del arreglo. SC1 y SC2 además en Chromium: `apps/web/e2e-conductor/defectos-recorrido.spec.ts`.
