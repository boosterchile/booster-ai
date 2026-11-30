# Release request — rediseño, frente 3: mensajes cortos, mapa único, foto de la entrega y datos para la guía

**Fecha**: 2026-11-30 · America/Santiago  
**Motivo**: llevar a producción lo fusionado en `main` desde el último release (`6282d154`, run 46426631802), hasta la punta de `main` al fusionar esta solicitud.  
**Pedido**: del PO — «Sí, pide el release», tras «resolver lo que no se construyó» del frente 3.

## Qué entra

- **Mensajes cortos hacia quien conduce** (#1139): migración **0096** `mensajes_cortos_viaje`, expand-only (tabla nueva; no toca datos; reversa en `drizzle/down/`). Catálogo cerrado de cuatro frases, de una vía, desde el enlace público (`POST /public/tracking/:token/mensajes`) y desde el detalle de la carga; el teléfono del conductor las lee por audio. El chat de texto libre no cambia.
- **Un solo mapa por pantalla** (#1140): la ruta se dibuja desde la posición del camión. En la pantalla del conductor queda solo el mapa de «Cómo llegar»; en el detalle de la asignación, la ruta sugerida o el recorrido real, nunca los dos. Solo web.
- **Foto de la entrega** (#1138): `POST /assignments/:id/evidencia-entrega/foto` y la lectura para transportista y generador. Sin migración.
- **Datos para la guía de despacho** (#1141): `datos_guia` en `GET /trip-requests-v2/:id` y la tarjeta en el detalle de la carga. El generador recibe la cédula de quien conduce con el viaje asignado. Sin migración.

## Qué no cambia

- `PRICING_V3_ACTIVATED` sigue apagado.
- El seguimiento público sigue sin publicar nada del conductor: ni respuesta a los mensajes, ni la foto, ni los datos de la guía.

## Qué queda a medias hasta el `terraform apply` del PO

La foto de la entrega necesita el bucket `delivery-evidence`, su permiso para la cuenta de ejecución y `DELIVERY_EVIDENCE_BUCKET` en el api (`infrastructure/storage.tf` y `compute.tf`, #1138). Este release no los crea. Hasta el `apply`, subir la foto responde 503 `storage_unavailable`, la pantalla del conductor lo avisa y la entrega se confirma igual. El Drift Check programado queda en rojo hasta entonces.

## Qué mirar tras el deploy

- En los registros del api, `Drizzle migrate() complete` con la 0096, sin `runMigrations failed`.
- En solo lectura: `SELECT to_regclass('public.mensajes_cortos_viaje')` no nulo.
- Con un viaje asignado: el generador ve «Datos para tu guía de despacho» y «Avísale algo a quien conduce»; el enlace público ve «Avísale algo a quien conduce»; un mensaje enviado aparece en la pantalla del conductor en menos de 15 segundos.
- Si la web se despliega antes que el api: los mensajes responden 404 y la tarjeta dice «No pudimos enviar el mensaje»; la guía no aparece hasta que el api nuevo responda.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
