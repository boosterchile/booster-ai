# Frente 4 — Del alta al primer viaje

**Estado**: aceptada (goal del PO del 2026-12-02; frente 4 de `docs/design/rediseno-2026-11-25/FRENTES.md`). Permiso del PO del 2026-12-02 para sumar cuatro variables al job «E2E conductor Playwright» de `.github/workflows/e2e-pr.yml` (§5).
**Se apoya en**: la solicitud y su aprobación (`.specs/sec-001-cierre/`, ADR-052), el enlace de alta de un solo uso (`.specs/onboarding-flow-redesign/`, `.specs/alta-cliente-autocontenida/`), la regla única de acceso al panel (`.specs/acceso-panel-plataforma/`), el emisor de correo (`services/notifications/email-sender.ts`, Resend), la activación con código (`routes/auth-activar.ts`) y el viaje propio con su certificado (`.specs/frente7-flota-diaria/` criterio 4). Ninguna spec se reemplaza.
**No toca**: la frontera de SEC-001 (la admisión sigue pasando por la aprobación de alguien de Booster y el alta la autoriza el token de un solo uso), el login con RUT y clave (ADR-035), el matching, la emisión del certificado.

## Objetivo

Que una empresa nueva pase de pedir acceso a su primer viaje cerrado con certificado sin que nadie de Booster le entregue un código o un enlace a mano. Hoy la solicitud no avisa a nadie, el enlace de alta solo se ve en el panel y el administrador lo copia y lo manda por su cuenta, el código de activación vencido no se puede pedir de nuevo y la empresa recién creada llega a un Inicio que no le dice por dónde partir.

## Entradas

- La solicitud de acceso: qué hace (envía carga o transporta carga), nombre, empresa, correo y teléfono.
- Las personas con acceso al panel: cuentas con `es_admin_plataforma = true` en estado `activo` y con correo real, más la lista de respaldo `BOOSTER_PLATFORM_ADMIN_EMAILS`.
- La aprobación desde el panel (o el alta por exención) y el enlace de alta que emite.
- El RUT de quien tiene una activación pendiente y pide un código nuevo.
- Los datos de la empresa recién creada: camiones, conductores, viajes y certificados (transportista); cargas y certificados (generador).

## Salidas

### 1. Solicitar acceso (`/solicitar-acceso`)

- Arriba, qué obtiene cada uno, con los textos de la maqueta `SolicitarAcceso`: «Si envías carga», «Si transportas», «Si recibes» (este último dice que se sigue el camión con el enlace que llega de quien despacha, sin cuenta).
- El formulario pide: «¿Qué haces?» (Envío carga · Transporto carga), nombre, empresa, correo y teléfono. Los cinco son obligatorios en la pantalla.
- Debajo del botón: «Te escribimos a tu correo con tu enlace para entrar.» No se promete un plazo: la maqueta lo deja por definir.
- Enlace «Ya tengo cuenta» (`/login`). La maqueta dibuja además «Tengo un código de seguimiento», pero el seguimiento público se abre solo con su enlace (`/tracking/$token`) y no existe una pantalla donde escribir un código: queda fuera de alcance.
- API: `POST /api/v1/signup-request` acepta, además de `email` y `nombreCompleto`, `tipoSolicitante` (`envia_carga` | `transporta_carga`), `empresa` y `telefono`, los tres opcionales en el contrato para que una pantalla vieja en caché no reciba 422 durante el despliegue. La respuesta sigue siendo idéntica para una solicitud nueva y para un correo ya usado (anti-enumeración).
- Base: migración de expansión en `solicitudes_registro` con tres columnas anulables (`tipo_solicitante` sobre un enum nuevo `tipo_solicitante_registro`, `empresa_nombre`, `telefono`). No toca filas existentes.
- El panel de Solicitudes muestra los tres datos nuevos en cada solicitud.

### 2. Cada solicitud nueva avisa por correo a los administradores

- Cuando una solicitud queda guardada (no cuando el correo ya estaba usado), el API envía un correo a cada persona con acceso al panel (Entradas), sin repetir direcciones.
- El correo dice quién pidió acceso (nombre, empresa, qué hace, correo y teléfono) y lleva el enlace a `${WEB_APP_URL}/app/platform-admin/signup-requests`.
- El envío no cambia la respuesta pública: si el proveedor falla, la solicitud queda guardada, el fallo queda en el log (sin el cuerpo) y la respuesta sigue siendo 202. El aviso se envía antes de responder (el api de Cloud Run no tiene CPU fuera de la request), así que la respuesta 202 tiene un piso de tiempo común (1,5 s) para una solicitud nueva y para un correo ya usado.
- Se reemplaza `LoggingSignupRequestNotifier` por un notificador que usa `EmailSender`. El aviso de rechazo sigue solo en el log (fuera de alcance).

### 3. Quien es aprobado recibe su enlace

- Al aprobar una solicitud, y al emitir un alta por exención, el API envía al correo de la solicitud el enlace de alta `${WEB_APP_URL}/onboarding-admin?token=…`, con su vencimiento en palabras (hoy 72 h, `ONBOARDING_TOKEN_TTL_HOURS`). El enlace del correo se arma con `WEB_APP_URL` del servidor, no con la base que manda la pantalla.
- El token nunca entra a un log.
- La respuesta del API al panel suma `enlace_enviado` (booleano). El panel dice «Le enviamos el enlace a <correo>.» cuando salió, o «No pudimos enviar el correo. Copia el enlace y entrégaselo.» cuando no; el enlace se sigue mostrando como respaldo, igual que el código de activación.

### 4. Activar cuenta permite pedir un código nuevo (`/activar`)

- La pantalla sigue la maqueta `PublicoActivar`: los tres pasos (te llegó un código · eliges tu clave · entras), el formulario actual y «No me llegó el código: pedir uno nuevo».
- «Pedir uno nuevo» pide el RUT y llama a `POST /auth/activar/codigo-nuevo`. La respuesta es siempre la misma (202), exista o no el RUT y tenga o no una activación pendiente: la pantalla dice «Si tu RUT tiene una activación pendiente, te enviamos un código nuevo.»
- Hay código nuevo solo si la cuenta tiene una activación pendiente: sin clave, no `suspendido` ni `eliminado`, y con su invitación a una empresa todavía pendiente (vencida o no) o un alta de conductor viva. El código anterior deja de servir; el de una invitación vence a los 7 días, como hoy. El personal de Booster queda fuera: `.specs/acceso-panel-plataforma` SC9 deja que solo el panel emita su código (`activacion_vence_en`), así que `/activar` le responde lo mismo y no le emite nada.
- El código va al correo real de la cuenta con el texto de `cuenta-activacion-email.ts`; si la cuenta es de un conductor, por los mismos canales que su invitación (`conductor-activacion-email.ts` y `conductor-activacion-whatsapp.ts`). Una cuenta sin canal no recibe nada y la respuesta es la misma.
- Límite por RUT y por IP con los cubos de rate limit existentes (fail-closed si Redis no responde), para que el endpoint no sirva para mandar correos en masa.

### 5. La empresa recién creada ve sus pasos para el primer viaje

- `GET /me/primer-viaje` devuelve, para la empresa activa, los pasos que le faltan y si ya completó su primer viaje con certificado. Con span OTel y métrica de negocio.
  - Transportista: (1) registrar un camión, (2) sumar a quien conduce, (3) crear un viaje, (4) entregarlo y recibir su certificado.
  - Generador: (1) publicar una carga, (2) que un transportista la tome, (3) recibir la carga y su certificado.
- El Inicio de la empresa muestra «Tu primer viaje» con esos pasos, cada uno con su estado y un enlace a la pantalla donde se hace, mientras el último paso no esté hecho. Con el primer certificado emitido, el bloque desaparece.
- Conductor · Sin viajes alinea su texto con la maqueta: «No tienes viajes asignados. Cuando tu empresa te pase uno, aparece aquí y Booster te avisa.»

### 6. La empresa del alta por enlace nace activa

- **Decisión del PO del 2026-12-02.** La empresa que se crea con el enlace de una solicitud aprobada (`/onboarding-admin`, `authorizedBy = 'admin_provisioned'`) nace `activa`: la aprobación de alguien de Booster es la verificación, como ya pasa con `POST /admin/empresas`. Reemplaza la última frase de `.specs/acceso-usuarios-empresa-panel` SC5 («El alta por enlace sigue naciendo en `pendiente_verificacion`»).
- Sin esto la empresa nueva no puede crear su primer viaje ni publicar (`empresa_not_active`) hasta que alguien la active a mano en el panel.
- El autoservicio viejo (apagado por SEC-001) sigue naciendo `pendiente_verificacion`. Sin migración: las empresas existentes no cambian.

## Criterios de éxito

1. **E2E del recorrido completo** (`apps/web/e2e-conductor/alta-al-primer-viaje.spec.ts`), todo por la interfaz y sin leer ningún enlace ni código del panel: una persona pide acceso como transportista; los administradores reciben el correo de aviso; un administrador aprueba y el panel dice que el enlace fue enviado; la persona abre el enlace del correo, crea su empresa, su RUT y su clave y entra; el Inicio muestra «Tu primer viaje» con los cuatro pasos pendientes; registra un camión y suma a quien conduce; quien conduce pide un código nuevo en `/activar`, activa con el código del correo nuevo (el primero ya no sirve) y entra; la dueña crea un viaje propio y lo asigna; quien conduce retira y entrega; el certificado queda emitido a nombre de la empresa nueva y el Inicio deja de mostrar «Tu primer viaje». Los correos se leen del buzón en disco del API del E2E (`EMAIL_OUTBOX_DIR`).
2. Con prueba de integración del API: una solicitud nueva envía un correo a cada persona con acceso al panel (marca activa con correo real y lista de respaldo, sin duplicados) y ninguno a una cuenta suspendida, sin marca o con correo sintético; un correo ya usado no envía nada y la respuesta es idéntica.
3. Con prueba del API: aprobar y emitir por exención envían el enlace al correo de la solicitud, con `WEB_APP_URL` del servidor; `enlace_enviado` refleja el resultado del envío; un fallo del proveedor no deshace la aprobación. Con prueba de componente: el panel muestra cada uno de los dos mensajes.
4. Con prueba de integración del API: `POST /auth/activar/codigo-nuevo` responde igual para RUT inexistente, cuenta ya activada, cuenta suspendida, cuenta del personal de Booster y activación pendiente; solo en el último caso cambia el código (el anterior deja de activar) y sale por el canal de la cuenta; el límite responde 429.
5. Con prueba de integración del API: `GET /me/primer-viaje` devuelve los pasos correctos para una transportista vacía, una con camión y conductor, una con un viaje entregado sin certificado y una con certificado; y para un generador sin cargas y con una carga entregada y certificada. Con prueba de componente: el Inicio muestra el bloque mientras falte el último paso y no lo muestra después.
6. Con prueba de componente: `/solicitar-acceso` no envía sin los cinco datos y manda los cinco al API.
7. `EMAIL_OUTBOX_DIR` queda vetado en producción por `config.ts`, con prueba.
7b. Con prueba de integración del API y el rojo exhibido: la empresa del alta con token nace `activa` y la del autoservicio viejo, `pendiente_verificacion`.
8. `pnpm run ci` en verde y el E2E del PR en verde en cada PR.

## Fuera de alcance

- El correo de rechazo de una solicitud (sigue en el log).
- Volver a emitir el enlace de alta vencido desde la pantalla pública: el enlace lo emite una aprobación, que sigue en manos de Booster. «Pedir un código nuevo» es para la activación con código (`/activar`).
- Rediseñar el panel de Solicitudes y Empresas (frente 10) más allá de mostrar los datos nuevos y el estado del envío.
- El plazo de respuesta que la maqueta deja como «[PLAZO DE RESPUESTA]»: lo fija el PO.
- Prellenar el formulario de alta con los datos de la solicitud.
- Los pasos del Inicio para una empresa que es generadora y transportista a la vez: se muestran los de transportista si tiene camiones o conductores y, si no, los de generador.

## Entrega

1. Esta spec.
2. Correo a los administradores y enlace al aprobado (§2, §3), con el buzón en disco para el E2E y la prueba de veto en producción.
3. Solicitar acceso con los datos nuevos (§1) y su migración.
4. Pedir un código nuevo (§4).
5. «Tu primer viaje» en el Inicio y el texto del conductor sin viajes (§5).
6. La prueba E2E del recorrido (criterio 1) con las cuatro variables en `e2e-pr.yml`: `SIGNUP_REQUEST_FLOW_ACTIVATED=true`, `ADMIN_PROVISIONED_ONBOARDING_ENABLED=true`, `ONBOARDING_TOKEN_SIGNING_SECRET` con un valor de prueba visible y `EMAIL_OUTBOX_DIR`.
7. La solicitud de release a producción.
