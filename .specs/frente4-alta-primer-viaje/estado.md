# Rediseño, frente 4: del alta al primer viaje: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** una empresa nueva pasa de la solicitud al primer viaje con certificado sin que Booster le entregue un código o un enlace.
**Nivel:** prod verificado hasta el enlace de alta (2026-12-05); el resto en main y desplegado, sin ver.
**Siguiente paso:** probar en prod crear la empresa con el enlace, pedir un código nuevo y ver «Tu primer viaje».
**Te toca:** nada.

## Sin verificar

- crear la empresa con el enlace.
- pedir un código nuevo en `/activar`.
- ver «Tu primer viaje».
- los textos del panel de Solicitudes (#1247).

## Decisiones

- 2026-12-02: la empresa del alta por enlace nace `activa` (PO).
- el plazo de respuesta en Solicitar acceso lo fija el PO.

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

En prod desde el 2026-12-05 (`55117759`); **probado en prod hasta el enlace** el 2026-12-05 (goal del PO del 2026-12-02; `.specs/frente4-alta-primer-viaje/`, #1220). Una empresa nueva pasa de la solicitud al primer viaje con certificado sin que nadie de Booster le entregue un código o un enlace:

- **Correos del alta** (#1221): cada solicitud nueva avisa por correo a quien tiene acceso al panel (marcados activos con correo real + lista de respaldo); aprobar o emitir una exención envía el enlace de alta al correo de la solicitud y el panel dice si salió. La respuesta pública tiene un piso común de 1,5 s. `EMAIL_OUTBOX_DIR` (buzón en disco) solo para el E2E, vetado en producción.
- **Solicitar acceso** (#1231, **migración 0103 expand-only**): pide qué haces, empresa y teléfono, con los textos de la maqueta. **La empresa del alta por enlace nace `activa`** (decisión del PO del 2026-12-02, spec §6): reemplaza la última frase de `acceso-usuarios-empresa-panel` SC5.
- **Pedir un código nuevo** en `/activar` (#1223): `POST /auth/activar/codigo-nuevo`, siempre 202, límites por RUT e IP; el personal de Booster queda fuera (SC9 de `acceso-panel-plataforma`). Ruta clasificada `INTENTIONAL-OPEN`.
- **«Tu primer viaje»** en el Inicio (#1222): `GET /me/primer-viaje`; reemplaza el bloque viejo «Dejemos tu empresa lista» (pedido del PO). Conductor sin viajes con el texto de la maqueta.
- **E2E** `alta-al-primer-viaje.spec.ts` (este PR): de la solicitud al certificado por la interfaz, leyendo los correos del buzón en disco; el job `e2e-conductor-run` enciende el alta (permiso del PO del 2026-12-02).
- **Fuera**: correo de rechazo; plazo de respuesta en Solicitar acceso (lo fija el PO); entrada pública por código de seguimiento (no existe la pantalla).
- **Comprobado tras desplegar** (2026-12-05): migración 0103 aplicada (104 filas; las tres columnas en `solicitudes_registro`); los 8 servicios en `55117759` al 100 %, sin errores ni 5xx en el api.
- **Prueba en prod hasta el enlace** (2026-12-05, PO + agente): solicitud desde `/solicitar-acceso` como transportista, correo `dev+alta-prueba-1205@boosterchile.com`, empresa «Prueba alta frente 4 (no usar)» (`solicitudes_registro` `6c7b5961`). El aviso llegó a dev@ con los cinco datos (`signup-request.notify.admin`: 1 destinatario, el de respaldo); el PO aprobó, el panel dijo «Le enviamos el enlace a …» y llegó «Tu acceso a Booster» con el enlace y su vencimiento (`signup-request.notify.user.approved`, `enviado: true`); ni el token ni el enlace de contraseña quedaron en el log. **No se abrió el enlace**: no hay empresa de prueba; la solicitud queda `aprobado` y el enlace vence el 2026-12-08 18:56. **Sin probar en prod**: crear la empresa con el enlace, pedir un código nuevo en `/activar` y ver «Tu primer viaje». Otra sesión envió en paralelo la solicitud «Prueba frente 4 Booster» (`5cdbabd5`), también `aprobado`.
- **Textos del panel de Solicitudes** (#1247, `.specs/panel-solicitudes-textos-alta/`, en prod desde el 2026-12-06 (`80930de3`), **sin ver en prod**): el enlace de contraseña tras aprobar pasa a «(opcional)», porque el alta con enlace no pide sesión ni correo verificado; «Alta sin cobro de membresía» dice que la empresa queda activa al completar el alta (antes decía «pendiente de verificación»).
