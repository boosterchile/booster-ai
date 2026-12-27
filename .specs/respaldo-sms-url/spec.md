# Spec — El respaldo por SMS vuelve a recibir mensajes

**Slug:** `respaldo-sms-url`
**Pedido:** PO, 2026-12-26: abrir el PR que corrige el respaldo por SMS.
**No cambia:** el parser, la validación de firma, la configuración de los equipos, el número de Twilio ni ningún otro servicio.

## Problema

`WEBHOOK_PUBLIC_URL` está vacía en `booster-ai-sms-fallback-gateway`, en producción. Con esa variable vacía, `apps/sms-fallback-gateway/src/main.ts` responde 503 a todos los mensajes.

**Comprobado**

- El Drift Check [51824000587](https://github.com/boosterchile/booster-ai/actions/runs/51824000587) (2026-12-25) terminó en «No changes». Ese chequeo no recibe `sms_fallback_webhook_url`, así que compara contra el valor por defecto, que es vacío. El módulo `cloud-run-service` no ignora las variables de entorno: con una URL en producción, el plan mostraría la diferencia.
- El token no falta: `whatsapp-bot` monta el mismo secreto y exige 16 caracteres o más para arrancar. Eso prueba que hay un valor, no que sea el correcto: eso lo prueba el criterio 4.
- Es la falla de `docs/handoff/2026-05-24-sms-fallback-webhook-url-incidente.md`. Esa vez el valor se cargó solo en `terraform.tfvars.local`, que no está en el repo.

**Inferido**

- La variable volvió a quedar vacía por un `apply` sin ese archivo. El Drift Check ya salía sin diferencias el 2026-06-07.

## Qué se propone

Derivar la URL del número de proyecto y la región, igual que `cloud_run_api_url`, en `local.sms_fallback_webhook_url`. Un `apply` sin tfvars ya no puede vaciarla. `var.sms_fallback_webhook_url` queda como override, por si el webhook pasa a otro dominio.

Archivos: `infrastructure/compute.tf`, `infrastructure/variables.tf` y el runbook del servicio.

**Alternativa descartada:** escribir la URL como `TF_VAR_*` en el Drift Check y en los tfvars. Mantiene el valor fuera del código, que es lo que falló dos veces.

## Criterios de aceptación

1. **Dado** el estado actual de prod, **cuando** se corre `terraform plan` con los valores de prod (el tfvars del PO o los `TF_VAR_*` del Drift Check) y sin definir `sms_fallback_webhook_url`, **entonces** el único cambio es `WEBHOOK_PUBLIC_URL` en `module.service_sms_fallback_gateway`. Sin los valores de prod, el plan propone además desmontar la clave de Resend y borrar la delegación de staging: ese plan no se aplica.
2. **Dado** un override en `sms_fallback_webhook_url`, **cuando** se evalúa el local, **entonces** vale el override. Prueba: `terraform console`.
3. **Dado** el `apply` hecho, **cuando** llega un formulario sin firma, **entonces** responde 403 y no 503. Prueba: `curl -s -o /dev/null -w '%{http_code}' -d 'Body=prueba' <WEBHOOK_PUBLIC_URL>`.
4. **Dado** que Twilio tiene la misma URL, **cuando** se envía un SMS real de prueba, **entonces** el gateway registra «sms fallback procesado». Prueba: el comando 2 de «Diagnóstico» en `docs/runbooks/service-sms-fallback-gateway.md`.

## Verificación en staging

Staging usa el mismo módulo y deriva su propia URL. Después del `apply` de staging se comprueba el criterio 3. El criterio 4 solo se puede comprobar en prod, que es donde está el número.

## Orden de entrega

1. `terraform plan` contra prod, con la salida en el PR. Si muestra una URL distinta de la derivada, quedó un valor viejo de `sms_fallback_webhook_url` en un tfvars local: se quita antes de aplicar.
2. Fusionar y correr el `apply` (PO). Entre el merge y el `apply`, el Drift Check queda en rojo por este cambio.
3. En la consola de Twilio, dejar en el número de respaldo exactamente la URL derivada. El incidente de mayo registra otra dirección del mismo servicio; si Twilio conserva esa, la firma no coincide y el gateway responde 403.
4. SMS de prueba.

## Fuera de alcance

Que el SMS de un FMC150 cumpla el formato que exige `parser.ts`. La guía del fabricante describe la fecha como `yyyy/mm/dd` y la hora como `hh:mm:ss`, y el parser exige `YYYYMMDDTHHmmss`. No se ha visto la configuración real de los equipos.
