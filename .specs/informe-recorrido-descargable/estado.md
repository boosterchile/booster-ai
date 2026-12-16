# Estado — Informe de recorrido descargable

Actualizado: 2026-12-16.

- **Nivel:** entregas 1 y 2 en prod (`0a57db13`, Release on request 49702947760), sin el criterio comprobado con un dato real. Entrega 3: spec escrita, sin código.
- **Spec:** [`spec.md`](spec.md), aceptada por el PO el 2026-12-15 con D1 a D6 recomendadas. Entrega 3 agregada el 2026-12-16: D7 aceptada; D8 a D10 esperan al PO.
- **Origen:** el 2026-12-14 un cliente no pudo sacar de la plataforma dónde estuvo un camión en una fecha pasada. El informe se hizo a mano.

## Hecho

- Entrega 1 (#1338): función de tramos, modelo y PDF en `packages/fuel-report`; ruta `GET /vehiculos/:id/informe-recorrido` (hasta 7 días) con span y métrica.
- Entrega 2 (#1340): botón «Descargar informe» en la pantalla «Recorrido», desactivado con su frase sobre 7 días.
- Release (#1342): los 8 servicios de prod en `0a57db13`, `/health` y `/ready` en 200, sin ERROR nuevo en el api.

## Falta

- Comprobar en prod la descarga, los kilómetros, el mapa, el tope de 7 días y la línea de log. Nadie de Booster puede: el informe solo lo descarga la empresa dueña del camión.
- Entrega 3: descarga desde «Flota» en el panel de Booster. Con ella en prod el PO cierra la comprobación.

## Te toca (PO)

- Aceptar D8, D9 y D10 de la entrega 3 (recomendadas: (a) en las tres).
