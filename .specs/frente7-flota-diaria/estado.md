# Rediseño, frente 7: Flota como herramienta diaria: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** Flota sirve para el trabajo diario: subir documentos y llevar un viaje propio hasta el certificado.
**Nivel:** main; desplegado en prod el 2026-12-01, sin ver con sesión real.
**Siguiente paso:** una subida de documento en prod.
**Te toca:** nada.

## Sin verificar

- una subida de documento en prod.
- «Descargar certificado» (el almacén local no firma enlaces).

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

En prod desde el 2026-12-01 (#1191, #1193, #1194; `.specs/frente7-flota-diaria/`). **Sin ver** con sesión real.

- **Subir un documento** (`/app/flota/documentos/subir?de=&id=&tipo=`): cada pendiente de Flota abre el formulario con el camión o conductor y el tipo puestos; una licencia con vencimiento posterior actualiza la ficha. E2E `subir-documento.spec.ts`.
- **Archivo del documento** (#1203/#1204, `.specs/archivo-documentos-flota/`, bucket nuevo por decisión del PO): cualquier formato hasta 15 MB, se descarga siempre como adjunto; `POST`/`GET /documentos/{vehiculo|conductor}-doc/:id/archivo`; sin migración. **Sin ver**: una subida en prod.
- **Viaje propio hasta el certificado**: E2E `viaje-propio-certificado.spec.ts` (cliente externo y generador registrado); «Descargar certificado» no se prueba (el almacén local no firma enlaces).
- **Equipo Teltonika en la ficha del camión**: «Dispositivos» salió del menú; se perdió el dato de conexiones del equipo.
- **Fuera**: camión y conductor dentro del formulario de viaje propio; «toda la fila abre su ficha».
