# Alerta de bloqueo de GPS sin ruido: estado

Actualizado: 2026-12-23

**Objetivo:** que la alerta P0 de bloqueo de GPS y el aviso al transportista salgan solo cuando el bloqueo sigue a los 5 minutos con el camión en operación.
**Nivel:** main (#1377, `f31d200b`). Nada desplegado ni aplicado.
**Siguiente paso:** release (solicitud `.github/release-requests/2026-12-23-alerta-jamming-sin-ruido.md`) y después `terraform apply` en prod y staging (lo corre el PO), en ese orden.
**Te toca:** fusionar la solicitud, aprobar el release y correr el `apply`.

## Sin verificar

- La consulta nueva a `telemetria_puntos` no tiene test automático contra Postgres: el processor no tiene `test/integration/`. Se corrió contra prod en solo lectura para los cinco eventos reales.
- La espera de 5 min 30 s con un mensaje real de Pub/Sub sin confirmar: solo con tests y reloj falso. El choque ya espera 120 s así en prod.
- La regla con un evento real: se ve con el primer IO 318 = 2 tras el release (log `bloqueo de gps clasificado`).
- Que el motor encendido bajo techo más de 5 minutos sea raro: en 30 días no ocurrió, pero el 18-dic estuvo a 79 s.

## Decisiones

- 2026-12-23: el PO elige «5 minutos y en operación»: P0 y aviso solo si el crítico sigue a los 5 minutos con el motor encendido o en movimiento.
- 2026-12-23: el PO confirma el agregado del agente: motor encendido y ningún punto posterior también vale P0 (`sin_datos_posteriores`).
- «En movimiento» se mide por posición (300 m con satélites), no por el sensor IO 240, que alterna con el camión detenido.

## Detalle

- Spec: `.specs/alerta-jamming-sin-ruido/spec.md`. Runbook: `docs/runbooks/oncall-telemetry-incidents.md`.
- Frente hermano, misma fila del índice: `.specs/alerta-choque-sin-ruido/estado.md` (en prod; falta ver el primer choque probable).
- Medido en prod, 30 días: 5 eventos críticos en 4 episodios y 3 camiones; la alerta P0 abrió 5 veces y el transportista recibió aviso. Con la regla nueva los cinco quedan `por_revisar`.
- `terraform plan` del 2026-12-23, prod y staging: 2 por crear, 2 por cambiar en sitio, 0 por destruir.
- Orden obligado: primero el release, después el `apply`. Al revés la alerta P0 queda sin datos hasta que el processor nuevo sirva.
- La alerta nueva puede fallar con 404 en el primer `apply` (Monitoring tarda hasta 10 minutos en ver una métrica nueva); se repite.
- Durante la espera el mensaje queda sin confirmar. Si el processor muere, Pub/Sub lo reentrega y el log puede salir dos veces.
- Fuera de alcance: la alerta de desconexión, mostrar el bloqueo en Flota, descartar lugares techados por posición.
