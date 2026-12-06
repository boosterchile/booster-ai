# Estado actual del proyecto — Booster AI

**Última actualización**: 2026-12-06 · America/Santiago (release del 2026-12-05 con recuperar la clave, #1240 y la entrega 1 del informe de combustible).
**Prod**: `769b8afa` (Release on request [47577839083](https://github.com/boosterchile/booster-ai/actions/runs/47577839083), terminado con éxito el 2026-12-06 01:54Z, solicitud #1249). Lleva restablecer y recuperar la clave (#1236, #1237), #1240, #1248 y la entrega 1 del informe de combustible (#1246, análisis versión 6); sin migraciones. De esa corrida esta nota solo comprobó el resultado en GitHub: revisiones, tráfico y los pasos «Tras desplegar» quedan por anotar. Antes: `55117759` (2026-12-05 21:32Z, frente 4 con la migración 0103) y `83e3b494` (2026-12-02 22:27Z).
**`main`**: sobre prod lleva solo documentación (#1245, #1251 y esta nota) y #1247 (textos del panel de Solicitudes, sin desplegar). Sin corridas de «Release on request» en espera (la de la solicitud #1239 quedó cancelada). Con un release en espera no se fusiona nada a `main`: cada fusión lo vence (pasó dos veces el 2026-12-05). **`terraform apply` pendiente del PO**: el Scheduler `cierre-plazos-asignacion` (#1160, una alta, sin IAM). El bucket de #1204 está aplicado en prod y staging (2026-12-01).
**Contrato**: `CLAUDE.md`. Frentes: `docs/frentes-vivos.md`.

## Restablecer la clave desde el panel

Panel (#1236) y autoservicio por correo (#1237) en prod desde el 2026-12-05 (`769b8afa`), **sin ver** (pedido del PO del 2026-12-03, `.specs/restablecer-clave-panel/`; fuera de slot). Una persona con la cuenta activa que olvidó su clave no tenía cómo volver a entrar: la recuperación por WhatsApp del ADR-035 no está construida y el panel solo reemitía códigos de invitaciones pendientes.

- **Panel** (Empresas → «Restablecer clave»): `POST /admin/usuarios/restablecer-clave` con el RUT emite un código de un solo uso, vigente 24 horas. No toca la clave actual. No se emite a cuentas sin clave, no activas ni del personal de Booster.
- **Persona** (`/restablecer-clave`, enlazada desde `/login`): `POST /auth/restablecer-clave` con RUT, código y clave nueva. Un solo 401 para todo rechazo, límites por RUT e IP, cierra las sesiones abiertas y no entrega sesión. Ruta clasificada `INTENTIONAL-OPEN`.
- **Autoservicio por correo** ([ADR-097](../adr/097-recuperacion-de-clave-por-correo.md), `.specs/recuperar-clave-correo/`, #1237): `POST /auth/restablecer-clave/codigo` responde siempre 202 y manda al correo de la cuenta un código de 30 minutos; `/restablecer-clave` parte pidiendo el RUT. Reemplaza la sección «Recovery flow» del ADR-035 (WhatsApp queda fuera). El panel es el respaldo de las cuentas sin correo real. **Sin ver**: un correo real en producción.
- Sin migración: usa `recovery_otp_hash` y `recovery_otp_expires_at`, que existían sin uso.
- **Caso que lo originó**: una usuaria de TransJavier sin acceso. Tras desplegar, emitirle el código desde el panel.
- **Fuera**: recuperación por WhatsApp, aviso de «tu clave cambió» y listar miembros activos en el panel.

## Rediseño, frente 4: del alta al primer viaje

En prod desde el 2026-12-05 (`55117759`); **probado en prod hasta el enlace** el 2026-12-05 (goal del PO del 2026-12-02; `.specs/frente4-alta-primer-viaje/`, #1220). Una empresa nueva pasa de la solicitud al primer viaje con certificado sin que nadie de Booster le entregue un código o un enlace:

- **Correos del alta** (#1221): cada solicitud nueva avisa por correo a quien tiene acceso al panel (marcados activos con correo real + lista de respaldo); aprobar o emitir una exención envía el enlace de alta al correo de la solicitud y el panel dice si salió. La respuesta pública tiene un piso común de 1,5 s. `EMAIL_OUTBOX_DIR` (buzón en disco) solo para el E2E, vetado en producción.
- **Solicitar acceso** (#1231, **migración 0103 expand-only**): pide qué haces, empresa y teléfono, con los textos de la maqueta. **La empresa del alta por enlace nace `activa`** (decisión del PO del 2026-12-02, spec §6): reemplaza la última frase de `acceso-usuarios-empresa-panel` SC5.
- **Pedir un código nuevo** en `/activar` (#1223): `POST /auth/activar/codigo-nuevo`, siempre 202, límites por RUT e IP; el personal de Booster queda fuera (SC9 de `acceso-panel-plataforma`). Ruta clasificada `INTENTIONAL-OPEN`.
- **«Tu primer viaje»** en el Inicio (#1222): `GET /me/primer-viaje`; reemplaza el bloque viejo «Dejemos tu empresa lista» (pedido del PO). Conductor sin viajes con el texto de la maqueta.
- **E2E** `alta-al-primer-viaje.spec.ts` (este PR): de la solicitud al certificado por la interfaz, leyendo los correos del buzón en disco; el job `e2e-conductor-run` enciende el alta (permiso del PO del 2026-12-02).
- **Fuera**: correo de rechazo; plazo de respuesta en Solicitar acceso (lo fija el PO); entrada pública por código de seguimiento (no existe la pantalla).
- **Comprobado tras desplegar** (2026-12-05): migración 0103 aplicada (104 filas; las tres columnas en `solicitudes_registro`); los 8 servicios en `55117759` al 100 %, sin errores ni 5xx en el api.
- **Prueba en prod hasta el enlace** (2026-12-05, PO + agente): solicitud desde `/solicitar-acceso` como transportista, correo `dev+alta-prueba-1205@boosterchile.com`, empresa «Prueba alta frente 4 (no usar)» (`solicitudes_registro` `6c7b5961`). El aviso llegó a dev@ con los cinco datos (`signup-request.notify.admin`: 1 destinatario, el de respaldo); el PO aprobó, el panel dijo «Le enviamos el enlace a …» y llegó «Tu acceso a Booster» con el enlace y su vencimiento (`signup-request.notify.user.approved`, `enviado: true`); ni el token ni el enlace de contraseña quedaron en el log. **No se abrió el enlace**: no hay empresa de prueba; la solicitud queda `aprobado` y el enlace vence el 2026-12-08 18:56. **Sin probar en prod**: crear la empresa con el enlace, pedir un código nuevo en `/activar` y ver «Tu primer viaje». Otra sesión envió en paralelo la solicitud «Prueba frente 4 Booster» (`5cdbabd5`), también `aprobado`.
- **Textos del panel de Solicitudes** (#1247, `.specs/panel-solicitudes-textos-alta/`, en `main` `f1b3f6da`, **sin desplegar**): el enlace de contraseña tras aprobar pasa a «(opcional)», porque el alta con enlace no pide sesión ni correo verificado; «Alta sin cobro de membresía» dice que la empresa queda activa al completar el alta (antes decía «pendiente de verificación»).

## Combustible: fuente por datos y desviación confiable

- **Desviación confiable** (spec `.specs/desviacion-combustible-confiable/`, D1–D4 del PO; #1129 a #1134, en prod desde el 2026-11-30): paquete `packages/fuel-deviation`, registro de cargas (migración 0093), tabla `analisis_combustible` (0094) con el trabajo `/admin/jobs/analizar-combustible` y su Scheduler cada hora, balance del mes en Booster Fleet y «Revisión de combustible» en `/app/platform-admin/combustible`. Booster Fleet muestra solo lo confirmado por balance.
- **Fuente por datos** (`.specs/fuente-combustible-por-datos/`): entregas 1 y 2 en prod desde `80db36ef`; la 3 (#1212: sin selector de fuente, «Pedir que configuren el equipo», migración 0102) desde `c6593928`. JLKT54, FHJS10 y VFZH68 volvieron a `sin_sensor` por SQL el 2026-12-02, a pedido del PO.
- **Combustible claro** (`.specs/combustible-claro/`, #1216, aceptada por el PO el 2026-12-02; reemplaza la regla D5, que se atrasaba 30 días). Entrega 1 (#1217, en prod desde `9ade7716`): la fuente se mide en las últimas 500 lecturas en movimiento (sobre 5 km/h) de 30 días; análisis versión 5; aviso «Dejó de enviar combustible el <fecha>» en Flota del panel. Al desplegar, correr a mano el Scheduler `analisis-combustible` (los análisis v4 quedan ausentes hasta la corrida siguiente). Entrega 2 (#1218, en prod desde `088d1e30`): un estado y un texto por camión (`TEXTO_LECTURA_COMBUSTIBLE`) en la ficha, Consumo, Trayectos y Booster Fleet; `GET /vehiculos/:id` trae `combustible`; se retiran `cta_sensor`, `cta_capacidad_estanque` y `falta_capacidad`. Entrega 3 (#1224, en prod desde `83e3b494`): los trayectos pasan el nivel en % a litros solo con la capacidad que implica la calibración (`capacidadParaLitrosDe`: cargas o contador), nunca la declarada; sin calibración, el % sin litros ni nota; las notas ya no nombran el IO. La capacidad declarada solo la usa la huella (`resumen-can-segmento`).
- **Camiones** (2026-12-02): KZXB64 perdió el CAN cuando FOTA lo pasó de `Autoscan` a `Scania PRT Range mk2 (2017+)` el 2026-12-01; volvió a `Autoscan` y su CAN volvió a las 11:25. VFZH68 envía el nivel desde el 2026-12-01; sin CAN desde julio por la configuración del equipo (`lvcancheck` en FOTA). PLFL57 perdió todo el bloque CAN (19 IO) al reencender el motor a las 11:20:59; volvió a ratos entre las 16:20 y las 17:00 y se cortó otra vez a las 17:00 con el motor en marcha (28,8 V, sin apagado). De ahí a las 21:00 solo ráfagas cortas sin apagar el motor (18:20, 19:10, 20:50; entre 0 y 25 % de las lecturas por tramo de 10 min), y el análisis de las 21:07 lo deja en `ninguna` (5,8 % de las últimas 500 lecturas con nivel o contador). FOTA no tuvo cambios ese día (OEM Scania mk2 desde el 28-jul; `Wave_6` desde el 01-12 2:40) y el PO no pudo reiniciarlo desde FOTA. Ese día se recuperó solo tras los otros cinco encendidos (uno tardó 12,5 min): inferido, fallo intermitente del equipo o de su conexión al bus; pendiente de operación: revisar en el camión la conexión del equipo al CAN. Al volver, el análisis horario lo corrige solo.
- **PLFL57 desde el 2026-12-03** (revisado el 2026-12-06 20:44): el último contador (IO 83) llegó el 02-12 a las 21:40. El 03-12 a las 12:19 volvió el CAN, pero recortado: llegan 81, 87, 89, 90 y 105 y faltan 82, 83, 84, 85, 102, 103, 107, 111, 114, 115, 1158, 1159 y 1396. El 03 y el 04-12 el nivel llegó en 1.579 y 2.075 lecturas y el contador en ninguna. Último nivel: 04-12 a las 22:08. Desde entonces el motor está apagado (25,2 V, encendido en 0) y el camión, detenido; las lecturas a 5–6 km/h del 06-12 son ruido del GPS (menos de 15 m). El análisis de las 20:07 lo deja en `ninguna` (nivel 3,8 %, contador 0 %) con «dejó de enviar» el 04-12 a las 22:08. Inferido: llega siempre el mismo subconjunto, lo que apunta a los parámetros que lee el equipo más que a una conexión suelta. Pendiente: mirar en FOTA si la configuración cambió entre el 02-12 a las 21:40 y el 03-12 a las 12:19; si no cambió, revisar en el camión la conexión al CAN.
- **Informe de combustible descargable** (`.specs/informe-combustible-descargable/`, #1235, aceptada por el PO el 2026-12-03 con D1 a D5): dos PDF que genera el api desde el análisis guardado, uno del período por camión y uno por desviación (cuándo, dónde, qué pasó y por qué). Tres entregas. **Entrega 1** (#1246, en prod desde `769b8afa`): análisis versión 6 (resumen, movimientos, serie del nivel y lugares), paquete `packages/fuel-report`, `GET /vehiculos/:id/informe-combustible` (PDF del período; 409 `informe_no_disponible` sin análisis vigente) y «Descargar informe» en la ficha de Booster Fleet. Una baja sin confirmar sale como «No se evalúa» (D1). Los análisis v5 cuentan como ausentes hasta la corrida siguiente del Scheduler `analisis-combustible` (cada hora): hasta entonces la ficha no muestra el estado de combustible y el informe responde 409. Los 11 análisis de prod están en versión 6 desde el 2026-12-06 18:07 (visto por consulta de solo lectura). **Sin ver**: un PDF descargado en prod. **Sin medir**: la memoria contra los 11 camiones de prod (criterio 8; solo el cálculo, 130 MB de pico con el heap en 512 MB). Las pruebas usan la serie real de un mes de un camión, anonimizada (permiso del PO del 2026-12-05). Entregas 2 y 3 **sin empezar**. La muestra hecha a mano para el cliente no está versionada.
- **JLKT54 no envía consumo de motor** (visto el 2026-12-03): manda nivel, RPM y kilometraje, pero ningún contador de combustible. En FOTA tiene la configuración `Wave_5` (el resto `Wave_6`), el firmware del chip CAN más viejo de la flota, dos tareas pendientes y está sin conexión desde el 2026-12-01. Los otros dos Mack tampoco entregan un contador útil; los que sí lo envían son International y Scania (inferido: depende de la marca). La consulta a Teltonika está redactada y la envía el PO.
- **Posición en el detalle de la asignación** (#1240, `.specs/posicion-detalle-asignacion-por-estado/`, en prod desde `769b8afa`, **sin ver**): `GET /assignments/:id` entrega `ubicacion_actual` solo con el viaje `asignado` o `en_proceso`, la misma regla del seguimiento. Sin migración.
- **Pendiente (PO o cliente)**: que TransJavier registre cargas de JLKT54 (con 760 L declarados da 60 L/100 km) y recién ahí encender el `89`; que JWTH77 registre 3 cargas para ver litros (la capacidad declarada ya no da litros); la prueba controlada de extracción; limpiar en Empresa el endpoint y las columnas de los umbrales viejos.

## Vista en vivo: motor y zoom del mapa

En prod desde el 2026-12-01 (#1199 `.specs/indicador-motor-en-vivo/`, #1200 `.specs/mapa-zoom-trayecto-corto/`, #1209 `.specs/motor-rpm-llave-apagada/`): `/app/vehiculos/:id/live` muestra «Motor» según RPM, velocidad, llave y voltaje del alternador (`ubicacion.motor` nuevo en `GET /vehiculos/:id/ubicacion`); con la llave en 0 las RPM cuentan solo si el alternador carga (FHJS10 congela 703 RPM). Los mapas de trayecto corto encuadran al menos 0,01°. **Sin ver**: «En marcha» en pantalla y el mapa de un trayecto corto.

## Rediseño, frente 7: Flota como herramienta diaria

En prod desde el 2026-12-01 (#1191, #1193, #1194; `.specs/frente7-flota-diaria/`). **Sin ver** con sesión real.

- **Subir un documento** (`/app/flota/documentos/subir?de=&id=&tipo=`): cada pendiente de Flota abre el formulario con el camión o conductor y el tipo puestos; una licencia con vencimiento posterior actualiza la ficha. E2E `subir-documento.spec.ts`.
- **Archivo del documento** (#1203/#1204, `.specs/archivo-documentos-flota/`, bucket nuevo por decisión del PO): cualquier formato hasta 15 MB, se descarga siempre como adjunto; `POST`/`GET /documentos/{vehiculo|conductor}-doc/:id/archivo`; sin migración. **Sin ver**: una subida en prod.
- **Viaje propio hasta el certificado**: E2E `viaje-propio-certificado.spec.ts` (cliente externo y generador registrado); «Descargar certificado» no se prueba (el almacén local no firma enlaces).
- **Equipo Teltonika en la ficha del camión**: «Dispositivos» salió del menú; se perdió el dato de conexiones del equipo.
- **Fuera**: camión y conductor dentro del formulario de viaje propio; «toda la fila abre su ficha».

## Rediseño, frente 6: publicar, repetir y elegir transportista

En prod desde el 2026-11-30 (#1152, `.specs/frente6-publicar-repetir/`): publicar eligiendo sucursales y direcciones usadas (`GET /trip-requests-v2/lugares-usados`), «Repetir esta carga» (`?repetir=<id>`) y `?desde=<sucursal>`. E2E `publicar-y-repetir.spec.ts`. **Sin ver** con sesión real ni con sugerencias de Google.

**Elegir transportista** (`.specs/asignacion-el-generador-elige/`, aceptada por el PO el 2026-11-30, diez decisiones en §9). Frentes 0 a 7 en prod desde el 2026-12-01:

- 0: comisión máxima 50 % (#1158). 1: `POST /admin/jobs/cerrar-plazos-asignacion` expira cargas con la ventana de retiro vencida (#1160; **sin el `apply` nadie la llama**). 2: modelo y migración 0097 (#1162).
- 3 «Elijo yo» (#1165, 0098), 5 «Directa» (#1179) y 6 «Pido ofertas» (#1187, 0101): **apagados** mientras `ASIGNACION_FORMAS_ACTIVAS` no los liste (lo enciende el PO); «Pido ofertas» exige además `PRICING_V3_ACTIVATED`. El E2E corre con `elijo_yo,directa` (`e2e-pr.yml`); `pido-ofertas.spec.ts` se salta en CI.
- 4 desistimiento (#1170 con la **migración 0100 de contrato**, #1173). 7 Mis cargas con «qué pasa ahora» (#1192).
- **Faltan** los avisos de §4.5 (frentes 3 a 6). **Fuera**: mapa y huella antes de publicar, carta de porte, lugares editables, borradores.

## Rediseño, frente 5: dos servicios, una aplicación

- **Menú por servicio y cambio de empresa** (#1146, en prod desde el 2026-11-30): `navGroupsForMe`, tarjeta «Servicios contratados», Booster Spot. E2E `dos-servicios.spec.ts`.
- **Retornos vacíos del mes** (#1183, #1184, #1186; `.specs/retornos-vacios/`, en prod desde el 2026-12-01): `resumirRetornos` y `GET /assignments/retornos-mes`; siempre «Estimado», sin dato no hay cifra. Aún sin cifras en prod (faltan entregas del mes con la ventana de 48 h cerrada). **Abierto**: `factor_matching_aplicado` se calcula solo al confirmar la entrega, así que el ahorro por retorno del certificado es cero; corregirlo toca ADR-021.
- **Fusión de pantallas** (`.specs/frente5-fusion-pantallas/`, D1–D5, en prod desde el 2026-12-01): Flota, Viajes y Empresa son una pantalla cada una; una sola ficha por camión (`/app/vehiculos/$id`); las direcciones viejas redirigen. Los E2E esperan `networkidle` entre cargas completas (dos seguidas pierden la sesión de Firebase). **Sin ver** con sesión real.

## Rediseño, frentes 1, 2, 3 y 8 (en prod)

- **Frente 1, una sola verdad** (2026-11-25, `.specs/una-sola-verdad-por-dato/`): formateador único de emisiones, umbral de anonimato de 1 camión (ADR-096), `calcularDocumental` único. E2E `una-sola-verdad.spec.ts`.
- **Frente 2, sello y cierre** (2026-11-26, `.specs/sello-huella-toda-la-web/`, `.specs/frente2-cierre/`, migraciones 0090 a 0092): toda cifra de emisiones con `CifraHuella`/`TotalHuella`; viaje propio certificable; «Pedir a Booster» (`/app/platform-admin/solicitudes`): la fuente CAN la escribe Booster al resolver, porque la impersonación no escribe en empresas reales. **Pendiente**: T10-05 (viaje real ≥ 10 km y 5 L con IO 83 y cobertura ≥ 95 %, lo coordina operación).
- **Frente 3, viaje por fases** (2026-11-30, #1136 y #1138 a #1141, migraciones 0095 y 0096): evidencia de posición de la entrega (300 m; nunca rechaza), `POST /assignments/:id/llegada`, `BloqueFase`, mensajes cortos al conductor, un solo mapa por pantalla, foto de la entrega (bucket `delivery-evidence-prod`) y datos para la guía de despacho. **Sin ver** con sesión real. Lección: el `apply` corrió durante el canary y la promoción llevó el 100 % a la revisión con la variable; lo seguro sigue siendo aplicar con el deploy terminado.
- **Frente 8, sistema visual** (2026-11-26): botón verde, «Medido» solo para `primario_verificable`, menú superior, `scripts/lint-botones.mjs` y regresión visual (12 capturas; se regeneran desde el artefacto `e2e-conductor-report` del CI Linux). Lección: un `sr-only` dentro de una fila con `overflow-x-auto` necesita un contenedor `relative`.
- **No construido**: ahorro de la ruta ecoeficiente, fuera por decisión del PO del 2026-11-30 (Routes API en Chile no da ruta de menor consumo ni litros; `fuelL` siempre nulo); carta de porte (frente 8 de `.specs/comision-dentro-del-precio/`).

**Plan del rediseño**: [`docs/design/rediseno-2026-11-25/`](../design/rediseno-2026-11-25/README.md). **No encender `PRICING_V3_ACTIVATED`** hasta cerrar los frentes 3, 4 y 5 de `.specs/comision-dentro-del-precio/` (la liquidación suma la comisión encima del precio publicado).

## Servicios por empresa y Booster Fleet

- **Solo Booster Fleet** (#1047, #1049, migración 0089, en prod desde el 2026-11-23): el platform-admin apaga las ofertas de carga por empresa (`empresas.recibe_ofertas_carga`). Para dejar operativo a un cliente: deshabilitar ofertas en «Configuración comercial», generar el código de activación y entregarlo (no se envía por correo), activar en `/activar` y configurar fuente de combustible y capacidad de estanque. El cobro no distingue los planes.
- **Booster Fleet** (en prod desde el 2026-11-17; `.specs/booster-fleet/`, rediseño `.specs/booster-fleet-rediseno/`): la interfaz dice «desviación de combustible», nunca «robo» (los nombres del contrato no cambian). Lectura de 7 días en tandas con tope de puntos y caché en Redis; muestra la lectura guardada (hasta 24 h) y pide la nueva. Lección: el heap del api es de ~500 MB; medir con `--max-old-space-size=512`. **Falta**: smoke con sesión de dueño, el mapa del evento con telemetría real.

## Certificados

- **Reemisión por distancia no plausible** (#1031, migración 0087, cerrada el 2026-11-19): cinco certificados en versión 2 firmados con KMS. Observado sin tocar: «—» en la fecha del viaje y una región equivocada en el destino de BOO-KY7G69 (vienen del dato del viaje).
- **Factores versionados** (#877, en prod desde el 2026-11-20): imprime WTW · TTW · WTT con su fuente; sin versión GLEC guardada no se certifica (`version_glec_missing`). **Falta** ver uno emitido en prod.

## Operación de prod

- **Flags**: matching `activa`, `RUTAS_API_ACTIVADA=true`, `EMAIL_FROM=Booster <contacto@boosterchile.com>`.
- **Terraform Drift Check**: un PR con bloques `moved` lo deja en rojo hasta el `apply`. Última corrida sin diferencias anotada: [45305350284](https://github.com/boosterchile/booster-ai/actions/runs/45305350284) (2026-11-24).
- **Conocido**: el ERROR del gateway SMS al arrancar (falta la configuración de Twilio); los 403 de `/webhooks/whatsapp` son el smoke del release (POST sin firma). Las conexiones inactivas a Postgres se cortan sin causa determinada; desde #1053 el proceso no se cae y queda el aviso «conexión inactiva del pool de Postgres terminó con error».
- **Sin ver con sesión real**: el panel de costos del platform-admin (#1006).
- **Export de precios a BigQuery** (`billing_export.cloud_pricing_export`, transferencia «Pricing BigQuery Transfer»): falló del 2026-11-24 al 2026-12-04 porque Google empezó a exigir `billing.accounts.getPricing` y `billing-export-sa` no tenía rol en la cuenta de facturación. El PO lo reparó el 2026-12-04: `roles/billing.viewer` (fuera de Terraform), credenciales renovadas y backfill de los 11 días, todo `SUCCEEDED`. Runbook en `.specs/acceso-gcp-sesiones-nube/spec.md` §4.1 (#1238). Nada del repo lee esa tabla; el export de costos (panel de Costos) no se vio afectado.
- **Demo retirada** (T10-03, #748, migración 0088, 2026-11-23).

## Staging

En servicio desde el 2026-11-24 ([ADR-083](../adr/083-staging-gemelo-y-extraccion-con-shadow.md), proyecto `booster-ai-stg-494222`; runbook `docs/runbooks/staging.md`; detalle en `.specs/staging-preparacion-defectos/spec.md`; USD 150 a 250 al mes). «Deploy staging» corre en cada push a `main`; el E2E apunta a staging (`.specs/e2e-staging/`) con dos empresas de prueba sembradas por `scripts/db/seed-staging-e2e.sh`.

- **Gateway de telemetría** (2026-11-30): solo TCP (sin cert-manager); probado con el simulador. Sin probar: un dispositivo real, un IMEI asociado a un vehículo y TLS.
- **Correo** por Resend como `contacto@staging.boosterchile.com`, probado el 2026-11-30.
- **Apply completo el 2026-12-01** (PO): bucket de evidencia, schedulers `analisis-combustible` y `cierre-plazos-asignacion` (reciben 200), vistas `urban_flow_metrics_*` recreadas. Un apply cruzado con un deploy hace fallar `canary-verify`: relanzar el deploy.
- **App Check**: staging con Fraud Defense; prod con reCAPTCHA clásico hasta migrar (`.specs/app-check-fraud-defense/`). Firebase y Maps de staging fuera de Terraform, como en prod.

## Score producto y TRL 10

- **P ≈ 3.2–3.5/5** tras E1; meta 5 con E2 a E8 ([oneshot](./2026-11-16-score-p5-barh2324-oneshot.md)). Pendientes del PO: E2 confirmar `/crear-cuenta` de invitados (BARH-21, cuentas sin confirmar); E3 una activación de conductor solo por canal; E4 un viaje sin intervención del PO hasta el certificado; E5–E6 un reclamo o matching real y un viaje propio; E7–E8 un viaje sin FMC150 con DQ y el ciclo de cobro.
- **TRL 10**: [`2026-11-20-plan-trl10.md`](./2026-11-20-plan-trl10.md); 11 de 30 marcados (T10-03, 06, 07, 08, 09, 10, 12, 13, 15, 17 y 18). Falta volver a medir el p95 de los tests de CI (T10-14).

## Agente y riesgos

El agente observa y anota; **no** aprueba el Environment `production` (ADR-076). Release vía `release.yml` (dispatch) o `release-on-request.yml` (archivo en `.github/release-requests/`) más aprobación humana. Riesgos: matching `activa` aún sin observación real; SMS de Twilio faltante; certificados solo secundarios.
