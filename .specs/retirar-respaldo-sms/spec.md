# Spec — Retirar el respaldo por SMS

**Slug:** `retirar-respaldo-sms`
**Pedido:** PO, 2026-12-27: preparar el PR que retira el respaldo por SMS.
**Reemplaza a:** `.specs/respaldo-sms-url/` (#1384), que corrigió la URL del webhook ese mismo día.
**No cambia:** el gateway TCP, la detección de pánico, las alertas, el bot de WhatsApp, el número de Twilio, el secreto `twilio-auth-token` (lo usa el bot) ni los comandos por SMS hacia los equipos.

## Problema

`sms-fallback-gateway` espera que un FMC150 sin datos envíe un SMS a Twilio, y ningún SMS de los camiones va a Twilio.

- El PO lo confirma: los camiones envían a Booster por la red móvil, y el SMS de Truphone se usa solo para mandar comandos a los equipos (2026-12-27).
- `FMC150_Booster_Wave_6.cfg` (entregado por el PO, 2026-12-27) define tres eventos SMS, con los AVL 247, 252 y 318, y los manda al `6260`, el número corto del portal de Truphone. El número de Twilio no aparece en el archivo. Según `.specs/combustible/estado.md`, el 2026-12-03 toda la flota usaba `Wave_6` salvo JLKT54 (`Wave_5`), que no se revisó.
- Los avisos de choque, desconexión e interferencia llegan por WhatsApp (PO, 2026-12-27). Ese camino no pasa por este servicio.
- La SIM revisada el 2026-05-11 tenía `SMS MO Service: Suspended`, es decir, sin envío desde el equipo, y `SMS MT Service: Active` (`docs/handoff/2026-05-11-wave-3-incidente-rollback.md`). ADR-040, lección 5, lo describe como el valor por defecto de Truphone IoT.
- El servicio respondió 503 a todo mientras `WEBHOOK_PUBLIC_URL` estuvo vacía (`.specs/respaldo-sms-url/spec.md`).

## Qué se pierde

La posibilidad de un aviso inmediato de choque, desconexión o interferencia crítica cuando el camión no tiene datos. Ese aviso no estaba funcionando. El equipo guarda los registros y los envía al recuperar la conexión, según el soporte de Teltonika; no se probó con los equipos de Booster.

## Qué se propone

- Borrar `apps/sms-fallback-gateway` y su runbook.
- Quitar su build, push y deploy de `cloudbuild.production.yaml`.
- Quitar de Terraform el módulo `service_sms_fallback_gateway`, `var.sms_fallback_webhook_url`, su local y la métrica `telemetry/sms_fallback_received`.
- Poner al día comentarios y docs vigentes que lo nombran.

`telemetry-processor` conserva la búsqueda del vehículo por IMEI: el gateway TCP también publica `vehicleId` null. Su lógica no cambia; solo cambian comentarios y el texto de un log.

**Alternativas descartadas por el PO:** activar el envío de SMS en Truphone y dejar el servicio como está.

## Criterios de aceptación

1. **Dado** el repo, **cuando** se busca `sms-fallback` o `sms_fallback` fuera de ADRs, specs, handoffs, auditorías fechadas y archivo, **entonces** no aparece. Prueba: `git grep -iE "sms[-_]fallback" -- . ':!docs/adr' ':!.specs' ':!docs/handoff' ':!docs/audits/*-20*' ':!docs/archive' ':!audit-outputs'`.
2. **Dado** prod con #1384 aplicado, **cuando** se corre `terraform plan` con los valores de prod, **entonces** muestra 0 altas, 0 cambios y 4 bajas: el servicio `booster-ai-sms-fallback-gateway`, su permiso `invoker`, su `terraform_data.wait_for_secret_versions` y la métrica `sms_fallback_received`.
3. **Dado** el `apply` hecho, **cuando** se listan los servicios de Cloud Run, **entonces** no está `booster-ai-sms-fallback-gateway` y los demás siguen listos. Prueba: `gcloud run services list`.
4. **Dado** un release posterior, **cuando** corre Cloud Build, **entonces** termina sin pasos del gateway SMS.

## Verificación en staging

`release-staging` en verde con el `cloudbuild` nuevo. Después, el `plan` de staging muestra las mismas 4 bajas y el PO lo aplica. El Drift Check solo mira prod, así que no avisa si falta.

## Orden de entrega

1. `terraform plan` contra prod, con la salida en el PR (PO).
2. Fusionar. Entre el merge y el `apply`, el Drift Check queda en rojo por estas 4 bajas.
3. `apply` de prod (PO). Va después del merge: con el `cloudbuild` anterior, un release intenta actualizar un servicio que ya no existe.
4. `apply` de staging (PO).
5. En la consola de Twilio, quitar el webhook de SMS del número (PO). El de WhatsApp es otro y no se toca.

## Volver atrás

Revertir el PR, correr `apply`, hacer un release y volver a poner el webhook de SMS en Twilio, con la URL derivada en Terraform. El servicio no guarda datos.

Después del `apply`, no se relanza un release de un commit anterior a este PR: su paso `deploy-sms-fallback-gateway` debería fallar por permisos (inferido) y, si no falla, crea el servicio fuera de Terraform. Para volver a una versión anterior de otro servicio se cambia su tráfico a la revisión previa.

## Fuera de alcance

- Las imágenes ya publicadas en Artifact Registry.
- Los ADR-062, 063 y 075, que nombran el servicio: son históricos y no se editan.
- Quitar los tres eventos SMS de la configuración de los FMC150.
