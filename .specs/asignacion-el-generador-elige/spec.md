# Asignación en Booster Spot: el generador elige

**Estado**: aceptada. El PO la aprobó en el chat del 2026-11-30 («De acuerdo») con las opciones recomendadas de §9.
**Decisión que implementa**: [ADR-095](../../docs/adr/095-asignacion-el-generador-elige.md) (vigente, 2026-11-25). Esta spec no decide nada que el ADR no haya decidido: lo baja a datos, rutas, pantallas y criterios comprobables, y deja como preguntas lo que el ADR no cierra.
**Dominio crítico** (matching y dinero): cada frente se construye con la prueba primero y el rojo exhibido en el PR.
**Se apoya en**: [ADR-090](../../docs/adr/090-matching-desde-la-carga-vehiculo-al-despachar.md) (elegibilidad y vehículo al despachar, sin cambio), [ADR-094](../../docs/adr/094-comision-dentro-del-precio-del-generador.md) y `.specs/comision-dentro-del-precio/` (la oferta ya nace con lo que recibe el transportista, frente 3, #1145), `.specs/frente6-publicar-repetir/` (el formulario de publicar).

## 1. Objetivo

Que el generador decida cómo se asigna cada carga al publicarla: automática (como hoy), eligiendo entre quienes aceptaron su precio, eligiendo entre ofertas de precio, o invitando a un transportista conocido. Y que un transportista asignado pueda desistir antes del retiro, con reglas conocidas por las dos partes.

## 2. Cómo está hoy (leído en `main`, `4384928a`, el 2026-11-30)

- `runMatching` (`apps/api/src/services/matching.ts`) crea ofertas para las 5 primeras empresas del orden (`MATCHING_CONFIG.MAX_OFFERS_PER_REQUEST`), que vencen a los 60 minutos (`OFFER_TTL_MINUTES`); las dos son constantes de `packages/matching-algorithm/src/index.ts`.
- `acceptOffer` (`offer-actions.ts`) crea la asignación en la misma transacción y deja las demás ofertas en `reemplazada`. `reclamarViaje` (`reclamar-viaje.ts`) también asigna de inmediato.
- Estados del viaje (`packages/trip-state-machine/src/transiciones.ts`): de `ofertas_enviadas` se sale a `asignado`, `cancelado`, `expirado` o `esperando_match`; de `asignado` no hay vuelta a buscar transportista. Estados de la oferta: `pendiente`, `aceptada`, `rechazada`, `expirada`, `reemplazada`.
- **Cargas que nadie toma**: una carga solo pasa a `expirado` cuando el matching no encuentra candidatos (`finalizeNoCandidates`). Si hubo ofertas y todas vencen o se rechazan, la carga queda en `ofertas_enviadas` para siempre: el proceso que el comentario de `rejectOffer` anuncia no existe en `apps/api/src/jobs` ni en los servicios.
- La comisión acepta hasta 100 % (`packages/shared-schemas/src/configuracion-comercial.ts`). La versión por defecto trae 20 % y 10 %.
- La tasa solo se congela en la carga con `PRICING_V3_ACTIVATED` encendido, y está apagado. Sin tasa congelada no se puede calcular el precio del viaje desde lo que pide el transportista.
- La carta de porte por viaje no existe todavía (frente 8 de `.specs/comision-dentro-del-precio/`).
- «Carga inmediata» y «programada» por plazo tampoco existen: hoy la modalidad (`spot` o `programada`) la elige el generador con contrato habilitado (frente 7 de esa misma spec, sin construir).

## 3. Entradas

- Al publicar: `forma_asignacion` (`automatica`, `elijo_yo`, `pido_ofertas`, `directa`), plazo para elegir, cuántos invitar (un número o todos los que cumplen), precio máximo (solo `pido_ofertas`) y transportista invitado (solo `directa`).
- Del transportista: postular a una carga (con su precio en `pido_ofertas`), retirar su postulación, desistir de un viaje asignado con o sin causa.
- Del generador: elegir a un postulante.
- Del reloj: vencimiento del plazo para elegir y de las invitaciones.

## 4. Salidas

### 4.1 Datos (migración solo de expansión; nombres en español)

- `viajes`: `forma_asignacion` (texto con restricción, por defecto `automatica`), `plazo_eleccion_hasta`, `invitados_max` (nulo = todos los que cumplen), `precio_maximo_clp`, `transportista_invitado_empresa_id`, `forma_si_no_acepta` (solo `directa`).
- `estado_viaje` gana `esperando_eleccion`. `estado_oferta` gana `postulada`, `elegida` y `retirada`.
- `ofertas.precio_propuesto_clp` pasa a aceptar nulo: una invitación de `pido_ofertas` no tiene precio hasta que el transportista postula. Sigue significando «lo que recibe el transportista». **Va en la migración del frente 6**, que es el que lo necesita: hacerlo antes obliga a tocar cada lector del campo sin que nada lo use.
- Una sola postulación viva por viaje y empresa. **Hecho en el frente 3** (migración 0098) con la columna `ofertas.postulacion_viva` y un índice único sobre ella. No se pudo escribir el índice con los estados `postulada` y `elegida`: el migrador aplica todas las migraciones pendientes en una transacción y Postgres no deja usar un valor de enum en la transacción que lo crea, así que fallaría en cualquier base nueva. La migración 0098 agrega además `ofertas.retorno_con_carga` y los eventos `postulacion_recibida`, `postulacion_retirada`, `transportista_elegido` y `plazo_eleccion_vencido`.
- Tabla nueva `desistimientos_transportista`: asignación, viaje, empresa, momento, si fue tardío, si fue no presentación, causa declarada, evidencia y su resolución. `empresas.spot_suspendida_hasta` para la suspensión.
- Las cargas existentes quedan en `automatica`: nada cambia para ellas.
- **Hecho en el frente 2** (migración 0097): todo lo anterior salvo las dos líneas marcadas.

### 4.2 Reglas puras (paquete, sin base de datos)

- **Transiciones** (`packages/trip-state-machine`): `ofertas_enviadas → esperando_eleccion` (llega la primera postulación en `elijo_yo` o `pido_ofertas`), `esperando_eleccion → asignado | esperando_match | expirado | cancelado`, y `asignado → esperando_match` (desistimiento).
- **Precio desde la oferta del transportista** (ADR-095 §3): `P = redondear(R / (1 − tasa))`, comisión `P − R`, con la tasa congelada en la carga. Con 5 % y `R = 95.000`: `P = 100.000` y comisión `5.000`. Una oferta cuyo `P` supera `precio_maximo_clp` se rechaza. `precioViajeDesdeNeto` (`packages/pricing-engine`): con tasas de hasta 50 %, la liquidación de `P` devuelve exactamente `R` (comprobado sobre más de dos millones de combinaciones); la función lo vuelve a comprobar en cada llamada.
- **Plazo para elegir**: por defecto 30 minutos en la carga inmediata y 24 horas en la programada; nunca pasa de 2 horas antes del inicio de la ventana de retiro. El ADR fija ese tope para la inmediata; `plazoEleccion` (`packages/matching-algorithm`) lo aplica también a la programada, porque es el límite del desistimiento sin cargo de quien resulte elegido.
- **Forma por defecto**: `automatica` en la inmediata y `elijo_yo` en la programada; las demás quedan disponibles.
- **Desistimiento**: es tardío si faltan menos de 2 horas para el inicio de la ventana o el camión ya salió. Consecuencia según los tardíos de los últimos 90 días (una no presentación cuenta dos): primero, aviso; segundo, 7 días sin recibir cargas de Booster Spot; tercero, 30 días y revisión de la cuenta. Con causa acreditada no cuenta.
- **Comisión máxima 50 %** en las dos tasas (ADR-095 §3).

### 4.3 API

Del generador (`/trip-requests-v2`):

- `POST /` acepta los campos de §3. Sin ellos la carga es `automatica`, como hoy.
- `GET /:id/postulantes`: empresa, viajes hechos en Booster, desistimientos tardíos, si es un retorno con carga, huella esperada con su sello y, en `pido_ofertas`, el precio del viaje `P` (nunca `R`). En el orden del matching, con el motivo del orden en palabras.
- `POST /:id/elegir` con la oferta: asigna en una transacción (oferta `elegida`, las demás `reemplazada`, viaje `asignado`). En `pido_ofertas` fija ahí el precio del viaje.
- `GET /transportistas-conocidos`: empresas con las que el generador ya tuvo un viaje entregado (para `directa`).

Del transportista:

- `POST /offers/:id/accept` conserva su ruta. En `automatica` y `directa` asigna, como hoy. En `elijo_yo` deja la oferta en `postulada`. En `pido_ofertas` exige `precio_neto_clp`.
- `POST /offers/:id/retirar`: retira una postulación que no ha sido elegida.
- Reclamar una carga abierta (`POST /marketplace/viajes/:viajeId/reclamar`) en una carga que no es `automatica` crea una postulación en vez de una asignación.
- `POST /assignments/:id/desistir`, con causa opcional y evidencia dentro de 24 horas. Solo dueño, administrador o despachador (ADR-095 §5); el conductor no.

Del sistema:

- Trabajo `/admin/jobs/cerrar-plazos-asignacion`, cada 5 minutos (Cloud Scheduler; el `terraform apply` es del PO): pasa a `expirado` las cargas en `ofertas_enviadas` cuya ventana de retiro terminó sin transportista (§9, decisión 10); al vencer el plazo para elegir, asigna al primero del orden en la carga inmediata y reabre y avisa al generador en la programada; en `directa`, pasa a `forma_si_no_acepta` si el invitado no respondió.

### 4.4 Pantallas

- **Publicar** (`/app/cargas/nueva`): un paso «Cómo se asigna» con las cuatro formas, el plazo, cuántos invitar y, según la forma, el precio máximo o el transportista invitado.
- **Elegir transportista** (maqueta `GeneradorElegir`, en `/app/cargas/$id`): la lista de postulantes con lo de §4.3 y el botón «Elegir». El plazo a la vista.
- **Mis cargas**: «qué pasa ahora» por carga y, destacada, la que espera una elección (lo que el frente 6 dejó fuera).
- **Ofertas del transportista**: «Postular» en vez de «Aceptar» cuando la carga no asigna de inmediato; en `pido_ofertas`, el campo «Lo que quieres recibir»; el estado «Postulaste, esperando al generador» y «Retirar».
- **Viaje asignado del transportista**: «Desistir de este viaje», con lo que implica antes de confirmar.
- **Panel de administración**: desistimientos tardíos con su causa, para acreditar o rechazar, y las suspensiones vigentes.

### 4.5 Avisos

Al generador: primera postulación, plazo por vencer, plazo vencido, desistimiento del transportista y reemplazo encontrado. Al transportista: fue elegido, no fue elegido, la invitación directa, aviso o suspensión por desistimiento tardío. Por los canales que ya existen (aviso en la aplicación y WhatsApp donde hay plantilla aprobada; una plantilla nueva pasa por la revisión de Meta).

### 4.6 Observabilidad

Span de negocio y contador en cada ruta nueva: `asignacion_postulaciones_total`, `asignacion_elecciones_total` (por forma y por si fue el generador o el vencimiento del plazo), `asignacion_desistimientos_total` (tardío, con causa) y `cargas_expiradas_total`.

## 5. Frentes (un PR por frente, en este orden)

| # | Frente | Depende de | Toca |
|---|---|---|---|
| 0 | Comisión máxima 50 % | — | `shared-schemas`, panel de configuración comercial |
| 1 | Cargas que nadie toma pasan a `expirado` al terminar su ventana de retiro (el trabajo de cierre) | — | trabajo nuevo, Terraform del Scheduler |
| 2 | Modelo: migración, estados, transiciones y reglas puras | — | `apps/api/drizzle`, `trip-state-machine`, paquete de reglas |
| 3 | «Elijo yo» de punta a punta: publicar, postular, postulantes, elegir, plazo | 2 | API, web del generador y del transportista |
| 4 | Desistimiento del transportista y sus consecuencias | 2 | API, web, panel, orden del matching |
| 5 | «Directa» | 3 | API, publicar |
| 6 | «Pido ofertas» | 3 y `PRICING_V3_ACTIVATED` encendido (frentes 4 y 5 de `comision-dentro-del-precio`) | API, web |
| 7 | Mis cargas con «qué pasa ahora» | 3 | web |

Los frentes 0 y 1 no cambian el modelo de asignación: corrigen dos cosas que ADR-095 encontró y se pueden construir apenas se apruebe esta spec. La anulación de la carta de porte al desistir entra cuando la carta de porte exista (frente 8 de `comision-dentro-del-precio`); hasta entonces el desistimiento registra el evento y no hay documento que anular.

### Frente 4, desistimiento: la asignación del viaje

ADR-095 §4 pide que, cuando el transportista desiste, la carga vuelva a buscar transportista con las mismas condiciones. Eso deja dos filas en `asignaciones` para un viaje, y la tabla tenía `viaje_id` como único. **Decisión del PO (2026-11-30)**: un viaje puede tener varias asignaciones y una sola vigente; la restricción se cambia con una migración de contrato. Se descartó que desistir cancelara la carga (otro código y otro enlace de seguimiento) y reutilizar la fila (el reemplazo heredaría el chat y los eventos del anterior).

**Parte 1, hecha** (sin cambio de comportamiento; ninguna fila queda sustituida todavía):

- Migración 0099 (expansión): `asignaciones.sustituida_en` e índice único parcial `uq_asignaciones_viaje_vigente` sobre `viaje_id` donde `sustituida_en IS NULL`. La asignación del viaje es la que no fue sustituida: vigente, entregada o cancelada por el generador.
- `apps/api/src/db/asignacion-del-viaje.ts` es el único lugar que compara `asignaciones.viaje_id`. `asignacionDelViaje` va del viaje a su asignación, o lista asignaciones con datos de su viaje, y deja fuera las sustituidas (39 consultas). `viajeDeLaAsignacion` va de una asignación ya identificada por su id, su ruta, su enlace de seguimiento o su liquidación a su viaje, sin filtrar (26 consultas).
- Guardián `apps/api/test/unit/asignacion-del-viaje.guardian.test.ts`: falla si un archivo vuelve a comparar `viaje_id` a mano. Integración `asignacion-del-viaje.integration.test.ts`: con dos asignaciones en un viaje, la del viaje es la del reemplazo.

**Parte 2, hecha** (API):

- Migración 0100 (**contrato**, aprobada por el PO el 2026-11-30): quita el `UNIQUE` de `asignaciones.viaje_id`; queda el índice parcial de la 0099. Agrega los eventos `transportista_desistio`, `no_presentacion_declarada` y `desistimiento_resuelto`.
- `POST /assignments/:id/desistir` `{ causa?, causa_detalle? }`: quien gestiona la transportista (dueño, administrador o despachador; el conductor recibe 403) desiste de un viaje `asignado`. La asignación queda `cancelado` y sustituida, se registra el desistimiento, la carga vuelve a `esperando_match` con las mismas condiciones y el matching corre de inmediato. Es **tardío** si faltan menos de 2 horas para el inicio de la ventana o si el conductor ya reportó posición para ese viaje («el camión ya salió»). Una carga con plazo para elegir parte un plazo nuevo; si ya no cabe, vuelve como automática.
- `POST /trip-requests-v2/:id/no-presentacion`: el generador la declara con la ventana de retiro terminada y el viaje todavía `asignado`. Cuenta como dos tardíos.
- **Consecuencia**: `suspensionPorHistorial` (`packages/matching-algorithm`) calcula con todo el historial hasta cuándo queda suspendida la empresa (segundo punto en 90 días, 7 días; tercero, 30 y revisión), y se guarda en `empresas.spot_suspendida_hasta`. Se calcula de nuevo con cada desistimiento y cada resolución: no se acumula a mano. Un desistimiento con causa declarada no cuenta mientras esté pendiente ni si se acredita; rechazada, cuenta.
- **Matching**: no invita a una empresa suspendida ni a quien desistió de esa carga; ninguna de las dos puede reclamarla ni la ve entre las cargas abiertas. Cada punto de desistimiento resta 100 al puntaje con que la oferta queda guardada (el orden que ve el generador); no cambia a quién se invita.
- **Causa y respaldo**: `GET /assignments/desistimientos` (los de la empresa en 90 días y su suspensión) y `POST /assignments/desistimientos/:id/evidencia` (JPEG o PNG, hasta 24 horas después de desistir). Panel: `GET /admin/plataforma/desistimientos`, `POST /admin/plataforma/desistimientos/:id/resolver` `{ resolucion: acreditada | rechazada }` (también revierte una no presentación, acreditándola) y `GET /admin/plataforma/desistimientos/:id/evidencia`.
- **El destinatario conserva su enlace**: la asignación del reemplazo hereda el enlace de seguimiento público de la sustituida.
- **Una asignación sustituida no se lee por su id**: el detalle, el chat, la traza y el seguimiento responden 404 al transportista que desistió. Lo suyo queda en `GET /assignments/desistimientos`.
- Contador `asignacion_desistimientos_total` (tipo, tardío, con causa) y span en cada ruta.

**Parte 3, hecha** (web):

- **Viaje asignado del transportista** (`/app/asignaciones/:id`): «Desistir de este viaje», para quien gestiona la empresa y mientras el viaje esté asignado. Antes de confirmar dice lo que implica según la hora (a más de 2 horas del retiro, sin consecuencia; después, tardío y qué pasa con el segundo y el tercero) y permite declarar una causa de las cuatro de ADR-095. Después muestra la consecuencia real que devolvió el api.
- **Viajes del transportista** (`/app/viajes`, vista «Hoy»): «Desistimientos de los últimos 90 días», con la suspensión vigente y su fecha, el estado de cada uno en una frase y la subida del respaldo mientras el plazo esté abierto. No aparece si no hay desistimientos ni suspensión.
- **Carga del generador** (`/app/cargas/:id`): con la ventana de retiro terminada y el viaje todavía asignado, «El transportista no se presentó», con confirmación.
- **Panel** (`/app/platform-admin/desistimientos`): empresas suspendidas y la lista de desistimientos tardíos y causas, con «Acreditar», «Rechazar», «Revertir» (no presentación) y «Ver respaldo».
- **Prueba E2E** `apps/web/e2e-conductor/desistir.spec.ts` (criterio 9): un transportista acepta, desiste a tiempo, no vuelve a ver la carga, y otro la toma con el mismo código.

**Falta del frente 4**: los avisos de §4.5 (al generador, que su transportista desistió y que hay reemplazo; al transportista, el aviso o la suspensión), junto con los del frente 3. La anulación de la carta de porte entra cuando la carta de porte exista.

### Frente 5, «Directa»: lo construido

Interruptor: `directa` en `ASIGNACION_FORMAS_ACTIVAS`. Apagada, publicar con la forma responde 422 y nada cambia.

- **A quién se puede invitar** (`GET /trip-requests-v2/transportistas-conocidos`): empresas con un viaje entregado para el generador (criterio 8) que hoy pueden recibir cargas: activas, con el servicio de ofertas y sin suspensión. Las más frecuentes primero.
- **Publicar**: el bloque `asignacion` acepta `forma: 'directa'`, `transportista_empresa_id`, `si_no_acepta` (`automatica` o `elijo_yo`) y `plazo_minutos`. Sin invitado, con uno que no es conocido o con uno que hoy no puede recibir cargas, responde 422 y no guarda nada. `si_no_acepta` por defecto es la forma que corresponde al tipo de carga; «Elijo yo» solo si está encendida y queda tiempo para elegir.
- **Plazo de la invitación** (`plazoInvitacionDirecta`): el mismo que el plazo para elegir (decisión 6). Con el retiro a menos de 2 h 30, donde ese plazo no existe y «Directa» igual se ofrece (decisión 3), la invitación dura la mitad del tiempo que queda hasta el retiro.
- **Matching**: la carga se le ofrece solo al invitado, tenga o no zona en la región. Nadie más la ve entre las cargas abiertas ni puede reclamarla. Aceptar asigna, como en la automática.
- **Si no acepta**: la carga pasa a la forma siguiente y se oferta como cualquiera. Ocurre de inmediato si el invitado rechaza; al vencer el plazo, por el trabajo `/admin/jobs/cerrar-plazos-asignacion`; y en el mismo matching si el invitado ya no puede recibir cargas o desistió de esa carga. «Elijo yo» como forma siguiente parte un plazo nuevo; si ya no cabe, queda automática. Queda el evento `plazo_eleccion_vencido` con `forma: 'directa'` y el motivo. A quien rechazó la invitación no se le vuelve a ofrecer esa carga.
- **Pantallas**: en «Cómo se asigna», la opción «Directa» con «A quién invitas», «Plazo para responder» y «Si no acepta, la carga pasa a»; deshabilitada, con el motivo, si el generador no tiene transportistas conocidos. En la carga del generador, «Invitaste a …» con el plazo y la forma siguiente. En la oferta del transportista, el aviso de que el generador lo invitó directamente.
- **Pruebas**: reglas en `packages/matching-algorithm`; `asignacion-directa.integration.test.ts`; y el E2E `e2e-conductor/directa.spec.ts`, que corre en CI desde que el api del E2E tiene `directa` encendida (#1181, con permiso del PO del 2026-12-01).

**Falta del frente 5**: el aviso al transportista de la invitación directa (§4.5).

### Frente 6, «Pido ofertas»: lo construido

**Dos interruptores.** La forma existe solo con `pido_ofertas` en `ASIGNACION_FORMAS_ACTIVAS` **y** `PRICING_V3_ACTIVATED` encendido (§7, «Dinero»): sin tasa congelada en la carga no hay cómo pasar de lo que pide el transportista a lo que paga el generador. Con el segundo apagado, publicar con la forma responde 422 `precios_nuevos_no_activos` y `GET /formas-asignacion` no la ofrece. `PRICING_V3_ACTIVATED` sigue apagado en producción hasta cerrar los frentes 4 y 5 de `.specs/comision-dentro-del-precio/` (la liquidación y el cobro todavía suman la comisión encima): este frente deja la forma construida y probada, no encendida.

Todo lo que sigue está hecho, salvo lo que dice «Falta» al final.

**Entradas**

- Al publicar, en `asignacion`: `forma: 'pido_ofertas'`, `plazo_minutos`, `invitados` y `precio_maximo_clp` opcional (entero mayor que 0; es precio del viaje, lo que el generador está dispuesto a pagar sin IVA). La carga se publica sin precio: `proposed_price_clp` con valor responde 422.
- Del transportista, al postular (`POST /offers/:id/accept` y el reclamo de una carga abierta): `precio_neto_clp`, entero mayor que 0, lo que quiere recibir.

**Salidas**

- **Regla pura** (`packages/pricing-engine`, `precioDeOfertaDeTransportista`): de lo que pide el transportista `R` y la tasa congelada sale el precio del viaje `P` (`precioViajeDesdeNeto`). Con máximo, la oferta vale si `R` no supera lo que el transportista recibiría con el máximo (`maximoNetoTransportista`, el número que él ve); si por el redondeo `P` queda un peso sobre el máximo, el precio del viaje es el máximo, que liquida exactamente `R`.
- **Migración 0101** (expansión): `ofertas.precio_propuesto_clp` acepta nulo. La invitación de «Pido ofertas» nace sin precio; al postular guarda `R`.
- **Matching**: invita como en «Elijo yo» (los que pidió el generador, plazo de la carga) con la oferta sin precio.
- **Postular**: sin `precio_neto_clp`, 422 `falta_precio`; sobre el máximo, 422 `oferta_sobre_el_maximo`; la oferta queda `postulada` con `R` y el viaje en `esperando_eleccion`. Para cambiar el precio, el transportista retira y vuelve a postular desde las cargas abiertas.
- **Lo que ve cada parte** (criterio 7): el transportista ve `maximo_a_recibir_clp` y su propia oferta, nunca el precio del viaje ni el máximo del generador ni las ofertas de otros (`precio_maximo_clp` entra a `CLAVES_PRIVADAS_GENERADOR`). El generador ve en `GET /:id/postulantes` el `precio_viaje_clp` de cada postulante, nunca `R`.
- **Elegir** (`POST /:id/elegir` y el vencimiento del plazo en la carga inmediata): en la misma transacción fija `viajes.precio_propuesto_clp = P` y la asignación acuerda `R`. Desde ahí la carga se lee como cualquier carga con precio (desglose, IVA y total del generador).
- **Orden** (decisión 4): el del matching; el precio no entra a la fórmula. La pantalla deja ordenar por precio. El vencimiento del plazo asigna al primero del orden del matching, no al más barato.
- **Desistimiento**: la carga vuelve a pedir ofertas sin precio. Si ya no cabe un plazo, vuelve como automática con el precio que el generador había aceptado.
- **Después de asignar** (`precio-para-generador.ts`): en el detalle de su carga el generador recibía el precio acordado con el transportista y el evento `asignacion_creada` con ese mismo monto. En una carga con tasa congelada ahora recibe el precio del viaje, y el evento sale sin el monto. **Decisión de implementación, a la vista del PO**: vale para toda carga con tasa congelada, no solo «Pido ofertas», porque ADR-095 §3 dice que el generador nunca ve lo que recibe el transportista; sin tasa congelada los dos montos son el mismo y nada cambia. La propuesta de cambio de una carga asignada sigue como está (frente 4 de `comision-dentro-del-precio`).
- **Editar la carga**: no cambia la forma ni el máximo, y la carga sigue sin precio aunque el cuerpo traiga uno.
- **Aviso por WhatsApp de la invitación**: no sale. La plantilla aprobada lleva el precio y esta invitación no lo tiene; el transportista la ve en la aplicación.
- **Pantallas**: en «Cómo se asigna», la opción «Pido ofertas» con plazo, invitados y «Precio máximo (opcional)», y el campo de precio del formulario fuera. En la oferta del transportista, «Lo que quieres recibir» con el máximo a la vista y «Postular». En la carga del generador, el precio de cada postulante y «Ordenar por precio».
- **Observabilidad**: `asignacion_postulaciones_total` y `asignacion_elecciones_total` llevan la forma.

**Criterios** (además del 7)

- Con tasa de 5 %, una oferta de 95.000 deja 100.000 para el generador y 95.000 acordados en la asignación; con máximo de 100.000 el transportista ve 95.000 como tope y una oferta de 95.001 se rechaza.
- Para todo máximo y toda tasa de la grilla de prueba, cualquier `R` hasta el tope que ve el transportista se acepta y su `P` no supera el máximo.
- Con `PRICING_V3_ACTIVATED` apagado no se puede publicar con la forma aunque esté en `ASIGNACION_FORMAS_ACTIVAS`.
- Las formas automática, «Elijo yo» y «Directa» no cambian: sus pruebas pasan sin tocar.
- E2E `e2e-conductor/pido-ofertas.spec.ts`: el generador publica con máximo, dos transportistas ofertan precios distintos, el generador ve los dos precios del viaje y elige. Se salta donde el api no ofrece la forma (el api del E2E de CI no tiene `PRICING_V3_ACTIVATED`).

**Pruebas**: `packages/pricing-engine/src/oferta-de-precio.test.ts` (la regla, con más de 100.000 combinaciones de máximo, tasa y oferta), `precio-postulacion.test.ts`, `precio-para-generador.test.ts`, `asignacion-al-publicar.test.ts`, las rutas (`trip-requests-v2-asignacion`, `offers`, `marketplace-reclamar-precio`), `test/integration/pido-ofertas.integration.test.ts` (7, contra Postgres) y las de pantalla (`OfferCard`, `ElegirTransportista`, `cargas-como-se-asigna`, `postulacion`).

**Falta del frente 6**: los avisos de §4.5, incluido el de la invitación; y correr el E2E en CI, que necesita `PRICING_V3_ACTIVATED` en el api del E2E (`e2e-pr.yml`, archivo protegido) y revisar antes qué cambia en las demás pruebas con ese interruptor encendido. En local pasa con los dos interruptores.

### Frente 7, Mis cargas con «qué pasa ahora»: lo construido

Maqueta `GeneradorMisCargas` (`docs/design/rediseno-2026-11-25`). Hoy la lista muestra el estado de cada carga y nada más: el generador tiene que abrir cada una para saber si le toca hacer algo.

**Entradas**: el listado de cargas del generador (`GET /trip-requests-v2`), que gana cuatro campos por carga, sin quitar ninguno: `forma_asignacion`, `plazo_eleccion_hasta`, `postulantes` (postulaciones vigentes) y `retirado_en` (cuándo se registró el retiro).

**Salidas**

- **Regla pura** `quePasaAhora` (`apps/web/src/lib/que-pasa-ahora.ts`): de una carga activa y la hora sale la etiqueta, una frase, lo que va en «Transportista» y la acción. Todo lo que dice sale de datos que existen:

| Situación | Etiqueta | Frase | Acción |
|---|---|---|---|
| Hay postulantes y falta elegir | **Te toca a ti** | cuántos postularon (u ofrecieron, en «Pido ofertas») y hasta cuándo se puede elegir | Elegir transportista |
| Buscando, automática | Buscando transportista | hace cuánto se publicó y cuántos la evalúan; si las invitaciones vencieron, que sigue abierta hasta el retiro | Ver |
| Buscando, «Elijo yo» o «Pido ofertas» sin postulantes | Esperando postulantes | que todavía nadie postuló y hasta cuándo dura el plazo | Ver |
| Buscando, «Directa» | Esperando respuesta | que el invitado tiene hasta el plazo para aceptar | Ver |
| Asignada | Asignada | cuándo es el retiro; si la ventana ya terminó, que el retiro no se ha registrado | Ver |
| En camino | En camino | a qué hora se retiró | Ver en el mapa |
| Borrador | Borrador | que no está publicada | Ver |

- **Mis cargas** (`/app/cargas`): la tabla de cargas activas pasa a Carga, Estado, Qué pasa ahora, Transportista y Acción. Las que esperan una elección van primero y destacadas. El título resume: cuántas cargas activas hay y cuántas esperan que el generador elija. En el teléfono, la misma información en tarjetas.
- El historial no cambia.

**Fuera** (la maqueta lo muestra y este frente no lo construye): las pestañas Entregadas y Borradores, el buscador, la tarjeta «Última entrega» y la hora estimada de llegada, que hoy no es un dato del listado. Tampoco promete avisos («te avisamos»): los de §4.5 no existen todavía.

**Criterios**

- Una carga en `esperando_eleccion` sale primera, con «Te toca a ti», el número de postulantes y un enlace «Elegir transportista» a su detalle.
- Ninguna carga activa queda sin frase: una prueba recorre todos los estados activos y todas las formas.
- Con el api anterior (sin los campos nuevos) la pantalla no falla: cae a la frase del estado.
- El E2E de «Elijo yo» comprueba en Mis cargas que la carga con dos postulantes dice «Te toca a ti».

### Frente 3, «Elijo yo»: lo construido y lo que falta

**API, hecho** (interruptor `ASIGNACION_FORMAS_ACTIVAS`, vacío por defecto: con él apagado publicar con «Elijo yo» responde 422 y nada cambia):

- Publicar acepta el bloque `asignacion` (`forma`, `plazo_minutos`, `invitados`); `GET /trip-requests-v2/formas-asignacion` dice qué se puede elegir para una carga.
- El matching invita a los que pidió el generador (o a todos, con tope de 50) y la invitación dura lo que el plazo.
- `POST /offers/:id/accept` y el reclamo dejan la oferta `postulada` en una carga «Elijo yo». `POST /offers/:id/retirar` la retira.
- `GET /trip-requests-v2/:id/postulantes` y `POST /trip-requests-v2/:id/elegir`. La asignación sale por el mismo camino que una aceptación (`asignarOfertaEnTx`).
- `/admin/jobs/cerrar-plazos-asignacion` cierra además los plazos de elección.

**Decisiones de implementación** (a la vista del PO):

- Plazo vencido en una carga programada: las postulaciones vencen y la carga vuelve a ofertarse con un plazo nuevo (el por defecto). ADR-095 dice «vuelve a quedar abierta»; no dice qué pasa con las postulaciones.
- Plazo vencido sin postulantes: `expirado` (criterio 5), aunque la ventana de retiro siga abierta. La decisión 10 vale para la forma automática.
- Al generador no se le muestra el puntaje del matching: ve el orden y los datos de la decisión 4.
- El retorno con carga solo se conoce cuando el matching corre con la fórmula v2; si no, sale «sin dato».

**Pantallas, hecho**:

- Publicar: el bloque «Cómo se asigna», con el plazo y los invitados, solo cuando el api ofrece más de una forma. Nace marcada la automática aunque se sugiera «Elijo yo».
- La carga del generador: el panel «Elegir transportista» con los postulantes en orden y la confirmación antes de asignar. El estado se lee «Esperando tu elección».
- Ofertas del transportista: «Postular» en vez de «Aceptar oferta», la sección «Tus postulaciones» con «Retirar postulación», y el aviso de las que el generador no eligió.

**Prueba E2E** (criterio 12): `apps/web/e2e-conductor/elijo-yo.spec.ts`, con `seed:elijo-yo-e2e` (las tres empresas, sin carga). El api del E2E corre con `ASIGNACION_FORMAS_ACTIVAS=elijo_yo` (`e2e-pr.yml`, con permiso del PO del 2026-11-30): el generador publica con la forma desde el formulario y el matching invita a los dos transportistas.

**Falta en el frente 3**: los avisos de §4.5 (al generador cuando alguien postula o vence el plazo; al transportista cuando lo eligen o no). Hoy cada parte lo ve al abrir su pantalla, que se refresca cada 30 segundos. Y encender la forma en el api del E2E para que la prueba también publique: es una variable en `.github/workflows/e2e-pr.yml`, archivo de quality gates que necesita el permiso del PO.

## 6. Criterios de éxito

1. Una carga publicada sin `forma_asignacion` se comporta exactamente como hoy: las pruebas actuales de `matching`, `offer-actions` y `reclamar-viaje` pasan sin cambios.
2. En `elijo_yo`, la aceptación de un transportista no crea asignación: la oferta queda `postulada` y el viaje `esperando_eleccion`. Dos transportistas pueden postular a la misma carga.
3. `POST /:id/elegir` crea una sola asignación aunque lleguen dos elecciones a la vez, deja la oferta elegida en `elegida` y las demás en `reemplazada`. Probado con concurrencia contra Postgres real.
4. Un transportista retira su postulación mientras no ha sido elegida; después, la ruta responde 409.
5. Vencido el plazo: la carga inmediata queda asignada al primer postulante del orden; la programada vuelve a quedar abierta y el generador recibe el aviso; sin postulantes, la carga pasa a `expirado`.
6. Una carga en `ofertas_enviadas` cuya ventana de retiro terminó sin transportista pasa a `expirado` en la corrida siguiente del trabajo, con sus ofertas pendientes en `expirada`. Antes del fin de la ventana sigue reclamable aunque sus ofertas hayan vencido.
7. En `pido_ofertas`, con tasa de 5 % y una oferta de 95.000, el generador ve 100.000 y el transportista recibe 95.000; el generador nunca recibe `R` en ninguna respuesta y el transportista nunca recibe `P` (la guardia de visibilidad de ADR-094 cubre las rutas nuevas). Una oferta sobre el máximo se rechaza. Cada transportista ve solo su oferta.
8. `directa` solo acepta como invitado a una empresa con un viaje entregado para ese generador.
9. Un transportista asignado desiste antes del retiro y la carga vuelve a buscar transportista con las mismas condiciones. El desistimiento a menos de 2 horas queda registrado como tardío; el segundo tardío en 90 días deja a la empresa fuera del matching por 7 días y el tercero por 30.
10. Un conductor no puede postular, elegir ni desistir (403).
11. La configuración comercial rechaza una tasa mayor que 50 %.
12. Una prueba E2E recorre «Elijo yo» con un generador y dos transportistas: el generador publica con la forma, los dos postulan, el generador elige a uno, el otro ve que no fue elegido y el viaje sigue hasta la entrega.

## 7. Riesgos

- **Estados nuevos en enums que leen muchas pantallas**: `esperando_eleccion` y `postulada` aparecen en listas, filtros y textos. El frente 2 incluye un inventario de cada `switch` y cada mapa de estados, con una prueba que falla si un estado queda sin texto.
- **Carreras**: elegir, retirar, cancelar y el vencimiento del plazo compiten por la misma carga. Todas toman el bloqueo de la fila del viaje, como hoy `acceptOffer` y la cancelación.
- **Migración**: solo expansión, sin tocar datos. Aceptar nulo en `ofertas.precio_propuesto_clp` obliga a revisar cada lector de ese campo.
- **Dinero**: `pido_ofertas` no se enciende mientras `PRICING_V3_ACTIVATED` esté apagado; la ruta lo rechaza con un error propio.

## 8. Fuera de alcance

- Cambiar la elegibilidad o el momento en que se fija el vehículo (ADR-090).
- Cobrar o retener dinero por un desistimiento (ADR-095 §4: se reclama entre las partes).
- La carta de porte (frente 8 de `comision-dentro-del-precio`).
- Calificaciones entre generador y transportista.

## 9. Decisiones del PO (2026-11-30)

El PO respondió «De acuerdo» a las nueve preguntas, tomando la opción recomendada en cada una. La décima se decidió después, al empezar el frente 1.

1. **Activación.** Un interruptor por forma, apagado al desplegar, que enciende el PO: primero «Elijo yo», después «Directa», y «Pido ofertas» junto con el modelo de precios nuevo.
2. **Carga inmediata y programada mientras no exista la modalidad por plazo** (frente 7 de `comision-dentro-del-precio`). Se usa el umbral de 24 horas entre la publicación y el retiro, solo para la forma por defecto y el plazo, sin tocar la tasa.
3. **Carga con el retiro a menos de 2 horas y media.** Solo se ofrecen «Automática» y «Directa»: el plazo de la inmediata no puede pasar de 2 horas antes del retiro y no queda tiempo para elegir.
4. **El precio en el orden de los postulantes.** El orden sigue siendo el del matching y el generador puede ordenar la lista por precio; el precio no entra a la fórmula.
5. **El máximo en «Pido ofertas».** El transportista ve el máximo que puede pedir, ya convertido a lo que recibe.
6. **«Directa», si el invitado no acepta.** El generador elige al publicar a qué forma pasa la carga (por defecto, la que corresponde a su tipo), y la invitación dura lo mismo que el plazo para elegir.
7. **Causa justificada.** El transportista sube el respaldo dentro de 24 horas y alguien de Booster lo acepta o rechaza en el panel; mientras no se resuelve, el desistimiento no cuenta.
8. **No presentarse.** Lo marca el generador desde la carga cuando terminó la ventana de retiro sin recogida, y Booster puede revertirlo en el panel.
9. **Comisión máxima 50 %.** Antes de bajar el máximo se lee en solo lectura la versión publicada en producción: si una tasa guardada supera 50, la configuración dejaría de validar. Es el primer paso del frente 0 y se le informa al PO si aparece algo.
10. **Cuándo expira una carga que nadie toma** (decisión del 2026-11-30, al empezar el frente 1). Al terminar su ventana de retiro sin transportista, no al vencer las ofertas. Las ofertas siguen venciendo a los 60 minutos, pero la carga queda en `ofertas_enviadas` y se puede reclamar (BARH-23, `POST /marketplace/viajes/:viajeId/reclamar`) hasta el fin de la ventana. Cerrarla al vencer las ofertas habría limitado el reclamo abierto a la primera hora.

