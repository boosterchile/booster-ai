# Alerta de choque sin ruido: estado

Actualizado: 2026-12-22

**Objetivo:** que la alerta de choque y el aviso al transportista salgan una vez por choque y solo cuando el camión quedó detenido o dejó de reportar.
**Nivel:** prod desplegado (`814f082f`, release 50917638258, 2026-12-21) y Terraform aplicado en prod y staging (2026-12-22, arreglo #1367); falta el criterio con un choque real.
**Siguiente paso:** comprobar el primer choque real: un log `choque clasificado`, una fila en `crash_events` y la alerta que corresponde.
**Te toca:** nada.

## Sin verificar

- La tabla de valores del IO 247 contra la wiki de Teltonika: la página pide una verificación de persona. Los datos de prod coinciden con la tabla.
- Que `EXTRACT(jsonPayload.io247)` entregue el número como etiqueta y que la ventana de 23 h limite los avisos de calibración: se ve recién con el primer evento.
- La espera de hasta 120 s con mensajes reales de Pub/Sub: solo con tests y reloj falso.
- El primer choque real con la regla nueva: al 2026-12-22 el processor no registra ningún evento de choque desde el deploy.
- Staging: no se probó con un paquete de impacto real.

## Decisiones

- 2026-12-21: el PO aprueba la regla «quedó detenido o sin datos posteriores»; la calibración no decide el P0.
- 2026-12-21: el PO acepta que un choque real avise hasta 2 minutos más tarde.
- 2026-12-21: la alerta de prioridad menor usa los mismos canales del P0, con severidad de advertencia.

## Detalle

- Spec: `.specs/alerta-choque-sin-ruido/spec.md`. Runbook: `docs/runbooks/oncall-telemetry-incidents.md`.
- Prod tras el `apply` del 2026-12-22: métricas `telemetry/crash_events_p0`, `crash_por_revisar` y `crash_equipo_sin_calibrar`, cada una con su alerta habilitada; la métrica vieja `telemetry/crash_events` se borró y `terraform plan` no muestra cambios.
- Staging tras el `apply` del 2026-12-22: las mismas tres métricas y alertas que prod, y `terraform plan` sin cambios.
- El panel `telemetry_overview` ignora cambios de su JSON: su gráfico de choques se repuntó a mano a `telemetry/crash_events_p0` el 2026-12-22, en prod y en staging. La referencia del panel no bloqueó el borrado de la métrica vieja.
- Cambiar las etiquetas de una métrica con alerta toma dos `apply`: el primero crea la métrica y falla con 404 al mover la alerta; el segundo, a los 10 minutos, la mueve y borra la anterior.
- Si el processor muere durante la espera (hasta 120 s por choque), Pub/Sub reentrega: dos filas en `crash_events` y, si ya había clasificado, la alerta cuenta dos veces.
- Las dos consultas nuevas a Postgres se corrieron contra prod en solo lectura; el processor no tiene `test/integration/` y no quedó test automático contra Postgres.
- Fuera de alcance: calibrar equipos, corregir las 309 filas existentes, mostrar la calibración en Flota.
