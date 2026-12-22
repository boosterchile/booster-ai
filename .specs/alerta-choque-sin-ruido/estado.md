# Alerta de choque sin ruido: estado

Actualizado: 2026-12-21

**Objetivo:** que la alerta de choque y el aviso al transportista salgan una vez por choque y solo cuando el camión quedó detenido o dejó de reportar.
**Nivel:** prod desplegado (`814f082f`, release 50917638258, 2026-12-21); Terraform de prod a medio aplicar.
**Siguiente paso:** fusionar el arreglo de la métrica P0 y repetir el `apply` en prod.
**Te toca:** correr `terraform apply` tras el merge; si falla con 404 al mover la alerta, repetirlo a los 10 minutos.

## Sin verificar

- La tabla de valores del IO 247 contra la wiki de Teltonika: la página pide una verificación de persona. Los datos de prod coinciden con la tabla.
- Que el reemplazo de la métrica P0 aplique limpio: solo hay `terraform plan` (prod 1, 1, 1; staging 5, 1, 1). El primer `apply` de prod falló con Error 400.
- Que `EXTRACT(jsonPayload.io247)` entregue el número como etiqueta y que la ventana de 23 h limite los avisos de calibración: se ve recién con el `apply`.
- La espera de hasta 120 s con mensajes reales de Pub/Sub: solo con tests y reloj falso.
- El primer choque real con la regla nueva: al cierre del release no había ningún log `choque clasificado`.
- Staging: no se probó con un paquete de impacto real ni se aplicó su Terraform.

## Decisiones

- 2026-12-21: el PO aprueba la regla «quedó detenido o sin datos posteriores»; la calibración no decide el P0.
- 2026-12-21: el PO acepta que un choque real avise hasta 2 minutos más tarde.
- 2026-12-21: la alerta de prioridad menor usa los mismos canales del P0, con severidad de advertencia.

## Detalle

- Spec: `.specs/alerta-choque-sin-ruido/spec.md`. Runbook: `docs/runbooks/oncall-telemetry-incidents.md`.
- Prod tras el `apply` del 2026-12-21: existen las métricas y alertas `crash_por_revisar` y `crash_equipo_sin_calibrar` (alertas creadas por el PO con un `apply` dirigido); la métrica `telemetry/crash_events` y la alerta P0 siguen con el filtro viejo (`crash-trace persistido`), así que la P0 aún salta por ruido. El aviso al transportista ya usa la regla nueva.
- El panel `telemetry_overview` ignora cambios de su JSON: tras el `apply`, su gráfico de choques se repunta a mano a `telemetry/crash_events_p0`.
- Si el processor muere durante la espera (hasta 120 s por choque), Pub/Sub reentrega: dos filas en `crash_events` y, si ya había clasificado, la alerta cuenta dos veces.
- Las dos consultas nuevas a Postgres se corrieron contra prod en solo lectura; el processor no tiene `test/integration/` y no quedó test automático contra Postgres.
- Fuera de alcance: calibrar equipos, corregir las 309 filas existentes, mostrar la calibración en Flota.
