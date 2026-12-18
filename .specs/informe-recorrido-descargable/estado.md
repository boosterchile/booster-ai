# Estado — Informe de recorrido descargable

Actualizado: 2026-12-18.

- **Nivel:** entregas 1 y 2 en prod (`0a57db13`, Release on request 49702947760), sin el criterio comprobado con un dato real. Entrega 3: código, en el PR #1350. Entrega 4: sin código.
- **Spec:** [`spec.md`](spec.md), aceptada por el PO el 2026-12-15 (D1 a D6). Entregas 3 y 4 agregadas el 2026-12-16, con D7 a D11 decididas por el PO.
- **Origen:** el 2026-12-14 un cliente no pudo sacar de la plataforma dónde estuvo un camión en una fecha pasada. El informe se hizo a mano.

## Hecho

- Entrega 1 (#1338): función de tramos, modelo y PDF en `packages/fuel-report`; ruta `GET /vehiculos/:id/informe-recorrido` (hasta 7 días) con span y métrica.
- Entrega 2 (#1340): botón «Descargar informe» en la pantalla «Recorrido», desactivado con su frase sobre 7 días.
- Release (#1342): los 8 servicios de prod en `0a57db13`, `/health` y `/ready` en 200, sin ERROR nuevo en el api.
- Entrega 3 (#1350): descarga desde la ficha de «Flota» para quien tiene el permiso `descargar_informe_recorrido` (ADR-102), tabla `descargas_informe_recorrido` (migración 0107), lista de las últimas descargas en la ficha, y el permiso dentro de «Entrar como un usuario» (D11).

## Falta

- Fusionar el PR #1350 y probarlo en staging y en prod (el PO descarga JWTH77 del 2026-12-15 desde «Flota»). Con eso se comprueban también los puntos pendientes de las entregas 1 y 2.
- Entrega 4: página «Descargas de recorrido» con todas las descargas.

## Te toca (PO)

- Confirmar la frase «Tu rol no permite descargar el informe de recorrido.» o dar otra.
