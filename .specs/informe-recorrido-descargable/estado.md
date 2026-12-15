# Estado — Informe de recorrido descargable

Actualizado: 2026-12-15.

- **Nivel:** código (entrega 1, PR #1338). Sin fusionar, sin desplegar.
- **Spec:** [`spec.md`](spec.md), aceptada por el PO el 2026-12-15 con D1 a D6 recomendadas.
- **Origen:** el 2026-12-14 un cliente no pudo sacar de la plataforma dónde estuvo un camión en una fecha pasada. El informe se hizo a mano.

## Hecho

- Entrega 1: función de tramos, modelo y PDF en `packages/fuel-report`; ruta `GET /vehiculos/:id/informe-recorrido` (hasta 7 días) con span y métrica.
- La spec se corrigió en cuatro puntos al implementar: ver «Cambios al implementar».

## Falta

- Entrega 2: botón «Descargar informe» en la pantalla «Recorrido». Hasta entonces la ruta existe pero ninguna pantalla la usa.
- Prueba en staging (por confirmar si staging tiene telemetría).

## Te toca (PO)

- Nada para la entrega 1. Los cuatro cambios a la spec están en su sección «Cambios al implementar».
