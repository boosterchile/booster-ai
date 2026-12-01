# Archivos de los documentos de la flota

**Estado**: aceptada (pedido del PO del 2026-12-01: «tenemos que poder subir un archivo de cualquier formato»; decisión del PO del mismo día: bucket nuevo, no el bucket `documents`).
**Se apoya en**: `.specs/frente7-flota-diaria/` (la pantalla «Subir un documento», §1) y el almacén de la foto de entrega (`.specs/foto-entrega/`), que sirve de patrón. Saca de «Fuera de alcance» del frente 7 la subida del archivo.
**No toca**: el cálculo de documentos pendientes (`calcularDocumental`), los tipos de documento ni el esquema de la base.

## Objetivo

Que un documento de un camión o de un conductor guarde su archivo en Booster, en cualquier formato, y que quien gestiona la flota lo pueda descargar después. Hoy solo se guarda un enlace externo.

## Decisiones

1. **Almacén** (PO): un bucket privado propio, `<proyecto>-fleet-documents-<entorno>`, sin retención obligatoria. Borrar el documento borra su archivo. Cifrado con la key operacional, registros de acceso, versionado con las versiones archivadas borradas a los 7 días (como `delivery-evidence`). Sin borrado por antigüedad: el archivo vive mientras viva el documento. La cuenta de ejecución de Cloud Run tiene `roles/storage.objectAdmin` sobre ese bucket, no sobre el proyecto.
2. **Formato**: cualquiera. Tope de 15 MB por archivo, el mismo de los documentos de transporte (`MAX_DOCUMENT_BYTES`).
3. **El archivo nunca se abre en el navegador desde Booster**: se descarga siempre como adjunto (`Content-Disposition: attachment` con el nombre original, `X-Content-Type-Options: nosniff` y `Content-Security-Policy: sandbox`). Así un HTML o un SVG subido no corre como página de Booster.
4. **Quién**: suben, reemplazan, descargan y borran los roles que gestionan la flota (dueño, administrador y despachador), de la empresa dueña del camión o del conductor.
5. **Sin migración**: la ubicación del archivo va en `archivo_url` (`gs://…`, o `file:…` en pruebas) y el nombre original va en la ruta del objeto. El API no acepta una ubicación `gs:` o `file:` por las rutas JSON: solo se llega a una por la subida.

## Entradas

- Un documento ya creado (`POST /documentos/vehiculo/:id` o `/documentos/conductor/:id`).
- El archivo: multipart, campo `file`.

## Salidas

1. **API**:
   - `POST /documentos/vehiculo-doc/:id/archivo` y `POST /documentos/conductor-doc/:id/archivo`: guardan el archivo bajo `documentos-flota/<empresa>/<vehiculo|conductor>/<documento>/<uuid>-<nombre>`, reemplazan la ubicación anterior y borran el objeto anterior. Responden el documento.
   - `GET /documentos/vehiculo-doc/:id/archivo` y `GET /documentos/conductor-doc/:id/archivo`: el archivo, como adjunto.
   - `DELETE` del documento borra también su archivo.
   - Las listas devuelven `archivo_url` solo cuando es un enlace externo; para un archivo guardado devuelven `archivo_url: null` y `archivo_subido: { nombre }`.
   - Sin bucket configurado, la subida responde 503 `storage_unavailable` y el documento queda como estaba.
2. **Web**:
   - «Subir un documento» (`/app/flota/documentos/subir`) tiene «Elegir archivo» y, en el teléfono, «Tomar una foto». El archivo es opcional: sin él siguen siendo tres pasos. Si la subida falla, el documento recién creado se borra y la pantalla dice por qué.
   - La sección de documentos de la ficha del camión y del conductor muestra «Descargar archivo» para un archivo guardado y permite adjuntarlo al agregar un documento.
3. **Terraform**: el bucket, su permiso y `FLEET_DOCUMENTS_BUCKET` en el api. Lo aplica el PO en staging y en prod.

## Criterios de éxito

1. Un archivo de un formato que no es PDF ni imagen (por ejemplo, una planilla) se sube desde «Subir un documento» y se descarga desde la ficha con el mismo contenido y su nombre original. Lo comprueba `apps/web/e2e-conductor/subir-documento.spec.ts`.
2. La descarga responde con `Content-Disposition: attachment`, `nosniff` y `sandbox`, también para un archivo HTML. Con prueba del API.
3. Un usuario de otra empresa recibe 404 al subir, descargar o borrar; un rol sin gestión de flota recibe 403. Con prueba de integración.
4. Una ubicación `gs:` o `file:` enviada por `POST` o `PATCH` JSON se rechaza con 400. Con prueba unitaria.
5. Reemplazar el archivo y borrar el documento borran el objeto anterior. Con prueba de integración contra el almacén local.
6. Un archivo de más de 15 MB responde 413.
7. `pnpm run ci` y el E2E del PR en verde.

## Fuera de alcance

- Revisar el contenido del archivo (antivirus, lectura de la fecha).
- Archivos de los documentos de transporte del viaje: ya tienen su flujo (`.specs/repositorio-documental-transporte/`).
- Ver el archivo dentro de la aplicación sin descargarlo.
