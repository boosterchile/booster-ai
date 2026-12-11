# Spec — Alerta de uptime por regiones, no por sondeo

## Entradas

- `google_monitoring_alert_policy.uptime_failures` (`infrastructure/monitoring.tf`)
  filtra todos los `uptime_url` del proyecto: `API /health`, `Marketing home`,
  `Signup flow` y, desde #756 (2026-10-10), el check TCP 5027 del gateway de
  telemetría (`slo.tf`).
- La condición actual es `ALIGN_FRACTION_TRUE` por región, `REDUCE_MEAN` por
  host y umbral `< 1` durante 120 s. Un solo sondeo fallido entre todas las
  regiones deja la media bajo 1 y abre un incidente.
- Evidencia (correos de Cloud Monitoring a dev@, leídos el 2026-12-11):
  - Staging, host `34.176.93.124` (LB TCP del gateway): 34 pares
    ALERT/RESOLVED entre el 2026-11-30 y el 2026-12-11. Los incidentes del
    7 al 11 de diciembre duraron entre 5 y 50 s. Los valores leídos al
    disparar fueron 0,972 (35 de 36 sondeos OK) y 0,917.
  - Prod, host `34.176.238.106` (mismo check en prod): el mismo patrón,
    con valor 0,972 (p. ej. 2026-12-08 09:31 UTC).
  - Los disparos no coinciden con los deploys de `release-staging.yml`
    (p. ej. 2026-12-11 00:46, 02:09 y 03:28 UTC sin deploy desde las
    22:41 del día anterior).
- La disponibilidad del gateway ya la miden el SLO windows-based (ventana
  buena si algún checker conecta) con burn-rate fast/slow, y
  `telemetry_gateway_down_p1` (pod ausente 10 min).

## Salidas

- La condición pasa al criterio por defecto de Google para uptime checks:
  `ALIGN_NEXT_OLDER` (alineación 1200 s), `REDUCE_COUNT_FALSE` agrupado por
  `resource.label.host` y `metric.label.check_id`, `COMPARISON_GT 1`,
  duración 60 s. Dispara cuando 2 o más regiones fallan a la vez.
- Mismo nombre, mismo filtro, mismos canales. Ningún recurso de IAM,
  Billing, service accounts, KMS ni firewall.
- Runbooks `service-api.md` y `service-web.md` describen el nuevo criterio.

## Criterios de éxito

- [ ] `terraform fmt -check` limpio (CI).
- [ ] `terraform plan` de prod y de staging: un solo `update in-place` sobre
      `google_monitoring_alert_policy.uptime_failures`, sin otros cambios.
- [ ] Post-apply (PO), 72 h: cero incidentes de `Uptime check failing` con
      valor de una sola región en el host del gateway, en prod y en staging.
- [ ] Prueba de no regresión (PO, opcional): con el gateway de staging
      escalado a 0 réplicas unos minutos, la política dispara.
