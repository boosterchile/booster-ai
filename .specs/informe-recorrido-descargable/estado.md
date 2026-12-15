# Estado — Informe de recorrido descargable

Actualizado: 2026-12-15.

- **Nivel:** entrega 1 en main (#1338, `e7f77ebf`); entrega 2 en código (PR #1340). Sin desplegar.
- **Spec:** [`spec.md`](spec.md), aceptada por el PO el 2026-12-15 con D1 a D6 recomendadas.
- **Origen:** el 2026-12-14 un cliente no pudo sacar de la plataforma dónde estuvo un camión en una fecha pasada. El informe se hizo a mano.

## Hecho

- Entrega 1: función de tramos, modelo y PDF en `packages/fuel-report`; ruta `GET /vehiculos/:id/informe-recorrido` (hasta 7 días) con span y métrica.
- Entrega 2: botón «Descargar informe» en la pantalla «Recorrido», desactivado con su frase sobre 7 días.
- La spec se corrigió en cinco puntos al implementar: ver «Cambios al implementar».

## Falta

- Prueba en staging (por confirmar si staging tiene telemetría), incluido el mapa con una llave real.
- Release a prod: lo pide el PO.

## Te toca (PO)

- Nada.
