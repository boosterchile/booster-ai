# Spec: foto-entrega (rediseño, frente 3 — evidencia de entrega con foto)

- **Autor**: agente, por pedido del PO del 2026-11-30 («resolver lo que no se construyó»; almacenamiento: bucket nuevo).
- **Estado**: aceptada por el pedido del PO.
- **Vinculada a**: `.specs/viaje-por-fases/spec.md` §4 (quedó fuera), `docs/design/rediseno-2026-11-25/FRENTES.md` §3 («evidencia de entrega: posición al confirmar, quién recibe y foto cuando se pueda»), maquetas `ConductorEntregado` y `GeneradorCargaEntregada`.

## 1. Objetivo

El conductor puede adjuntar una foto al confirmar la entrega. La ven su empresa de transporte y quien generó la carga. Quien recibe (enlace público) no la ve.

## 2. Entradas y salidas

- `POST /assignments/:id/evidencia-entrega/foto` — multipart `file`, JPEG o PNG, hasta 8 MB, con magic bytes verificados. Solo el conductor asignado. Con la asignación `asignado` o `recogido`, o hasta 30 minutos después de entregada. Guarda el archivo y deja su ubicación en `asignaciones.evidencia_entrega_url` (columna que ya existía sin uso). Una foto nueva reemplaza la referencia anterior. Responde `{ ok: true }`.
- `GET /assignments/:id/evidencia-entrega/foto` — la imagen, para el conductor asignado y quien gestiona la transportista.
- `GET /trip-requests-v2/:id/evidencia-entrega/foto` — la imagen, para la empresa generadora dueña de la carga.
- `evidencia_entrega.tiene_foto` (booleano) se suma a `GET /assignments/:id`, `GET /assignments/:id/resultado` y `GET /trip-requests-v2/:id`.
- El seguimiento público no cambia: no publica la foto ni que existe.

## 3. Almacenamiento

- Bucket nuevo `…-delivery-evidence-<env>` (Terraform, `infrastructure/storage.tf`): privado, CMEK, registros de acceso, versionado; los objetos se borran a los 730 días. El api lo recibe en `DELIVERY_EVIDENCE_BUCKET`. Objetos bajo `entregas/{asignacionId}/{uuid}.{ext}`.
- El api lee y escribe el archivo; no emite URL firmadas (la imagen pasa por el api, con la autorización de cada lectura).
- Sin la variable, subir responde 503 `storage_unavailable` y la entrega se confirma igual.
- Para las pruebas, `DELIVERY_EVIDENCE_BUCKET=file:<dir>` guarda en disco. Vetado con `NODE_ENV=production`. Con `NODE_ENV=development` y sin la variable, el api usa una carpeta temporal del sistema: es lo que usa la prueba E2E, sin tocar el workflow de CI.
- **Requiere `terraform apply` del PO** antes de funcionar en producción (bucket, permiso de la cuenta de ejecución y variable del api).

## 4. Pantallas

- Conductor: en la confirmación de la entrega, «Foto de la entrega (opcional)», con la cámara del teléfono. Si la subida falla, la entrega se confirma igual y la pantalla lo dice.
- Bloque de la fase «entregado» (conductor, transportista, generador): la evidencia dice «con foto» cuando existe.
- Transportista y generador: «Foto de la entrega» en el detalle, visible al pedirla.

## 5. Fuera de alcance

- Más de una foto por entrega, y fotos del retiro.
- La foto en el certificado.

## 6. Criterios de éxito

1. Una imagen JPEG válida subida por el conductor asignado queda guardada y `tiene_foto` pasa a `true` (test de ruta y E2E).
2. Un archivo que declara JPEG y no lo es se rechaza con 400 `mime_mismatch`; un PDF, con 400 `mime_not_allowed`; más de 8 MB, con 413.
3. Quien no es el conductor asignado recibe 403 al subir; otra empresa recibe 403 o 404 al leer.
4. Con `NODE_ENV=production`, un bucket `file:` hace fallar el arranque.
5. La prueba E2E `viaje-por-fases` sube una foto al entregar y comprueba «con foto» para conductor, transportista y generador, y que el seguimiento público no la menciona.
6. `pnpm run ci` en verde.
