# Alerta de choque sin ruido: estado

Actualizado: 2026-12-21

**Objetivo:** que la alerta de choque y el aviso al transportista salgan una vez por choque y solo cuando el camión quedó detenido o dejó de reportar.
**Nivel:** main (#1365, `e345c46c`). Release pedido el 2026-12-21; sin `terraform apply`.
**Siguiente paso:** aprobar el release, comprobar prod y después el `apply`.
**Te toca:** aprobar el Environment production; tras el release, correr `terraform apply` (métricas y alertas nuevas).

## Sin verificar

- La tabla de valores del IO 247 contra la wiki de Teltonika: la página pide una verificación de persona. Los datos de prod coinciden con la tabla.
- `terraform plan` solo contra staging (5 por crear, 1 por cambiar, 1 por destruir: la métrica `crash_events` se recrea por las etiquetas nuevas). Falta el de prod.
- Que `EXTRACT(jsonPayload.io247)` entregue el número como etiqueta y que la ventana de 23 h limite los avisos de calibración: se ve recién con el `apply`.
- La espera de hasta 120 s con mensajes reales de Pub/Sub: solo con tests y reloj falso.
- Staging: no se probó con un paquete de impacto real.

## Decisiones

- 2026-12-21: el PO aprueba la regla «quedó detenido o sin datos posteriores»; la calibración no decide el P0.
- 2026-12-21: el PO acepta que un choque real avise hasta 2 minutos más tarde.
- 2026-12-21: la alerta de prioridad menor usa los mismos canales del P0, con severidad de advertencia.

## Detalle

- Spec: `.specs/alerta-choque-sin-ruido/spec.md`. Runbook: `docs/runbooks/oncall-telemetry-incidents.md`.
- Orden de despliegue: primero el release, después el `apply`. Entre ambos la alerta P0 actual sigue viva (una por choque, sin clasificar) porque el log `crash-trace persistido` se mantiene.
- Si el processor muere durante la espera (hasta 120 s por choque), Pub/Sub reentrega: dos filas en `crash_events` y, si ya había clasificado, la alerta cuenta dos veces.
- Las dos consultas nuevas a Postgres se corrieron contra prod en solo lectura; el processor no tiene `test/integration/` y no quedó test automático contra Postgres.
- Fuera de alcance: calibrar equipos, corregir las 309 filas existentes, mostrar la calibración en Flota.
