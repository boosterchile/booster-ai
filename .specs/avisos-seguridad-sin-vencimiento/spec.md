# Spec — La suscripción de los avisos de seguridad no vence

**Slug:** `avisos-seguridad-sin-vencimiento`
**Pedido:** PO, 2026-12-27: preparar un PR pequeño que proteja los avisos por WhatsApp del vencimiento.
**No cambia:** el endpoint, la autenticación, los reintentos, la DLQ, la retención, los permisos ni ninguna otra suscripción.

## Problema

`telemetry-events-safety-p0-notification-sub` lleva los eventos P0 de choque, desconexión y bloqueo de GPS hasta `POST /internal/safety-events` del api, que avisa por push y WhatsApp. Es la única de las ocho suscripciones de Terraform sin `expiration_policy`.

**Comprobado**

- El bloque existía y se quitó en #473 (2026-06-15), al pasar la suscripción de pull a push.
- Prod no vence: el `plan` del 2026-12-27 con este cambio da «No changes». La suscripción se creó antes de #473 y conservó su valor.
- Staging sí vence: su `plan` del 2026-12-27 muestra `ttl = "2678400s" -> null`. Se creó el 2026-11-24, ya sin el bloque.
- Sin ese bloque rige el valor por defecto de Pub/Sub: la suscripción se borra tras 31 días sin actividad del suscriptor ni cambios. En una push, la actividad son las entregas exitosas ([Subscription properties](https://docs.cloud.google.com/pubsub/docs/subscription-properties)).
- El `plan` de staging del 2026-12-27 pedía crearla de nuevo: había desaparecido. El `apply` de ese día la repuso, todavía sin protección.
- Desde el 21 y el 23 de diciembre, un choque o un bloqueo de GPS `por_revisar` no sale como P0 (`.specs/alerta-choque-sin-ruido/`, `.specs/alerta-jamming-sin-ruido/`). Con menos eventos P0, es más fácil llegar a 31 días sin entregas.

**Inferido**

- En staging la borró el vencimiento: calza con los 31 días desde su creación. No se vio el registro del borrado.

El riesgo en prod aparece si la suscripción se recrea: nacería con 31 días. Si vence, los eventos P0 publicados desde ese momento no llegan al api y nadie recibe el aviso. El topic los guarda 7 días, así que recrear la suscripción no los entrega por sí solo. El Drift Check diario lo mostraría como una alta pendiente; en staging no hay chequeo equivalente.

## Qué se propone

El mismo bloque de las otras siete, en `infrastructure/messaging.tf`:

```hcl
expiration_policy {
  ttl = ""
}
```

Con `ttl` vacío la suscripción no vence nunca.

`messaging.tf` declara IAM y es archivo protegido (CLAUDE.md §10). El PO pidió este cambio el 2026-12-27. Ningún recurso de IAM cambia.

## Criterios de aceptación

1. **Dado** el repo, **cuando** se recorren los recursos `google_pubsub_subscription`, **entonces** los ocho declaran `expiration_policy`. Prueba: este comando no imprime nada.

   ```bash
   awk '/^resource "google_pubsub_subscription" /{n=$3;e=0} n&&/^  expiration_policy \{/{e=1} n&&/^}/{if(!e)print n;n=""}' infrastructure/*.tf
   ```

2. **Dado** el estado actual de prod y de staging, **cuando** se corre `terraform plan` con los valores de cada entorno, **entonces** el único cambio es `expiration_policy` en `google_pubsub_subscription.telemetry_events_safety_p0_notification`, en el mismo recurso y sin reemplazarlo: `0 to add, 1 to change, 0 to destroy`. «No changes» también es válido: significa que en ese entorno ya no vencía, y no necesita `apply`.
3. **Dado** el `apply` hecho, **cuando** se describe la suscripción, **entonces** `expirationPolicy` no trae `ttl`. Prueba, con el proyecto de cada entorno: `gcloud pubsub subscriptions describe telemetry-events-safety-p0-notification-sub --project=<proyecto> --format='json(expirationPolicy)'`.

## Verificación en staging

Los criterios 2 y 3 en staging (`docs/runbooks/staging.md` §1 y §2).

## Orden de entrega

1. `terraform plan` contra prod y staging, con la salida en el PR (PO). Hecho el 2026-12-27.
2. Fusionar.
3. `apply` de staging (PO). Prod no lo necesita.

## Volver atrás

Quitar el bloque no basta, porque el proveedor conserva el valor que ya tiene la suscripción: hay que fijar `ttl = "2678400s"` y correr `apply` para volver a los 31 días.

## Fuera de alcance

- Un chequeo en el CI que exija `expiration_policy` en toda suscripción nueva.
- Un Drift Check para staging.
