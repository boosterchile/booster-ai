# Estado actual del proyecto — Booster AI

**Última actualización**: 2026-11-30 · America/Santiago (fusión de pantallas del frente 5 y frentes 0 a 3 de la asignación en prod, `399766f3`; ver «Rediseño, frente 5»).
**Prod**: `399766f3` (Release on request [46551881255](https://github.com/boosterchile/booster-ai/actions/runs/46551881255) SUCCESS, terminó el 2026-12-01 a las 02:02Z (2026-11-30 23:02 en Santiago), aprobado por el PO; lleva la fusión de pantallas (#1157, #1163, #1164, #1169) y la asignación (#1158, #1160, #1162, #1165, #1168) con las migraciones 0097, 0098 y 0099; los 8 servicios en esa imagen al 100 % y en su última revisión, api `booster-ai-api-00518-52s` y web `booster-ai-web-00458-6xn`; `Drizzle migrate() complete` a las 01:31Z y las tres migraciones comprobadas en la base en solo lectura; sin 5xx, y la única entrada ERROR es la conocida del gateway SMS al arrancar). Antes: `0351cc44` (frente 6, [46502426777](https://github.com/boosterchile/booster-ai/actions/runs/46502426777), 21:22Z) y `951048b4` (frente 5, [46473586264](https://github.com/boosterchile/booster-ai/actions/runs/46473586264), 18:48Z).  
**`main`**: adelante de prod (`399766f3`) en el desistimiento del transportista (#1170, con la migración 0100), el E2E de «Elijo yo» (#1167) y documentación. **Terraform con un `apply` pendiente**: el Scheduler `cierre-plazos-asignacion` de #1160 (una alta, sin IAM). Lo anterior está aplicado: el PO aplicó `infrastructure/` el 2026-11-30 a las 15:23Z desde un worktree limpio de `91eeca41` (2 altas, 1 cambio, 0 bajas: el bucket `delivery-evidence`, su permiso para la cuenta de ejecución y `DELIVERY_EVIDENCE_BUCKET` en el api; plan revisado antes y compuerta de secretos en verde).
**Contrato**: `CLAUDE.md`. Frentes: `docs/frentes-vivos.md`.

## Rediseño, frente 6: publicar desde lugares guardados y repetir

**En prod desde el 2026-11-30** (`0351cc44`, Release on request [46502426777](https://github.com/boosterchile/booster-ai/actions/runs/46502426777) SUCCESS a las 21:22Z, aprobado por el PO; los 8 servicios de Cloud Run en esa imagen al 100 %, api `00517-56b`, web `00457-lm6`; no se revisaron los registros) (#1152, spec `.specs/frente6-publicar-repetir/`, goal del PO del 2026-11-30). Sin migración ni Terraform; el matching no se toca. **Sin ver** con sesión real, ni el selector con sugerencias de Google (el E2E no tiene clave de Maps).

- **Publicar** (`/app/cargas/nueva`, tres pasos): retiro y entrega se eligen entre las sucursales y las direcciones de cargas anteriores (`GET /trip-requests-v2/lugares-usados`, función pura `lugaresUsados`); «Otra dirección» abre el selector de siempre y sin lugares guardados queda como antes. Resumen «Antes de publicar»; el botón dice «Publicar carga». **Repetir**: `?repetir=<id>` copia todo salvo la referencia y propone el retiro para mañana a las mismas horas (el detalle trae las coordenadas); «Repetir esta carga» en la entregada, bloque en el Inicio del generador (no en el de la empresa mixta) y `?desde=<sucursal>` desde Sucursales. **Prueba**: `e2e-conductor/publicar-y-repetir.spec.ts` (`seed:frente6-e2e`): publica sin que exista un campo de dirección en pantalla (lo tecleado: peso y fechas) y repite cambiando solo la fecha. La revisión de teclado (`a11y.ts`) cuenta un grupo de opciones nativo como una sola parada de Tab.
- **Elegir transportista**: spec `.specs/asignacion-el-generador-elige/` **aceptada por el PO el 2026-11-30** (#1153, #1156), con sus diez decisiones en §9. Los frentes 0 a 3 y la primera parte del 4 (#1168) están en prod desde el 2026-12-01 (`399766f3`), con «Elijo yo» apagado; la configuración comercial vigente cumple el tope (20 %, 10 % y 12 %, leído en solo lectura): frente 0, comisión máxima 50 % (#1158); frente 1, `POST /admin/jobs/cerrar-plazos-asignacion` pasa a `expirado` las cargas en `ofertas_enviadas` cuya ventana de retiro terminó (#1160; **falta el `terraform apply` del PO** para el Scheduler `cierre-plazos-asignacion`, sin él nadie llama a la ruta); frente 2, el modelo (#1162: migración 0097 de expansión, `esperando_eleccion` y sus transiciones, `precioViajeDesdeNeto`, reglas de plazo y desistimiento; ningún flujo lo usa). Frente 3, «Elijo yo» (#1165, migración 0098): publicar con forma, plazo e invitados, postular, retirar, postulantes y elegir, con sus pantallas y la prueba `e2e-conductor/elijo-yo.spec.ts`; **apagado** mientras `ASIGNACION_FORMAS_ACTIVAS` esté vacío (lo enciende el PO). El E2E publica con la forma: su api corre con `ASIGNACION_FORMAS_ACTIVAS=elijo_yo` (`e2e-pr.yml`, permiso del PO del 2026-11-30). Frente 4, desistimiento, en `main` y **sin desplegar**: el API (#1170, **migración 0100 de contrato**, quita el `UNIQUE` de `asignaciones.viaje_id`; decisión y visto del PO del 2026-11-30) y las pantallas con el E2E `desistir.spec.ts` (#1173). Frente 5, «Directa» (invitar a un transportista con un viaje entregado; si no acepta, la carga pasa a otra forma), en PR; se enciende con `directa` en `ASIGNACION_FORMAS_ACTIVAS`. Faltan los avisos de §4.5 (frentes 3 a 5). Siguen los frentes 6 y 7. **Fuera** del frente: mapa y huella esperada antes de publicar, carta de porte, Mis cargas con «qué pasa ahora» (va con ADR-095), lugares de entrega editables, borradores y el enlace de seguimiento desde el Inicio.

## Rediseño, frente 5: dos servicios, una aplicación

**En prod desde el 2026-11-30** (`951048b4`, run [46473586264](https://github.com/boosterchile/booster-ai/actions/runs/46473586264), 18:48Z; #1146) (spec `.specs/frente5-dos-servicios/`, goal del PO del 2026-11-30). Solo web; sin API, migración ni Terraform. Tras el deploy, `app.boosterchile.com` responde 200 y sirve los chunks con «Ofertas de Booster Spot» y «Servicios contratados»; `api.boosterchile.com/health` responde ok. **Sin ver con sesión real**: el cambio de empresa y la tarjeta de Empresa (cubiertos por el E2E con datos sembrados).

- Menú por servicio contratado (`navGroupsForMe`), cambio de empresa que vuelve siempre al Inicio (`useSwitchCompany` deja activa la membresía nueva antes de confirmar con `/me`), tarjeta «Servicios contratados» en Empresa y Booster Spot como nombre del servicio de carga. Prueba `e2e-conductor/dos-servicios.spec.ts` (`seed:dos-servicios-e2e`). Fuera: Cobra hoy, el dato de retornos vacíos y los Términos.
- **Fusión de pantallas, en prod desde el 2026-12-01** (`399766f3`, run [46551881255](https://github.com/boosterchile/booster-ai/actions/runs/46551881255); spec aceptada `.specs/frente5-fusion-pantallas/`, decisiones D1 a D5 del PO). Flota (`/app/flota`: Combustible, Documentos, Mantenciones y Mapa), Viajes (`/app/viajes`: Hoy, Próximos, Entregados y Pagos) y Empresa (Zonas y Equipo dentro) son una pantalla cada una, sin fila de pestañas; cada camión tiene una sola ficha (`/app/vehiculos/$id`), con vivo, recorrido y trayectos como subpáginas, y se retiró la lista de trayectos de toda la flota. Las direcciones anteriores redirigen; `/app/booster-fleet` sigue siendo el Inicio de Booster Fleet solo. `navSectionsForMe` conserva las pantallas de antes (son los accesos del Inicio); el menú las agrupa en `navGroupsForMe`. API, solo lectura: `GET /assignments?estado=entregados` y los campos `trip.origen_alta`, `delivered_at` y `huella`. Pruebas `e2e-conductor/{empresa,viajes,flota}-una-pantalla.spec.ts` y `ficha-unica-camion.spec.ts`; esperan `networkidle` antes de cada carga completa, porque dos seguidas dejan a la segunda sin sesión de Firebase. Tras el deploy la web sirve los chunks nuevos de Viajes, Flota y trayectos por camión. **Sin ver con sesión real**: las cuatro pantallas, y la vista Entregados con datos (en el E2E corre vacía).

## Desviación de combustible confiable: entregas 1 a 3d (nov-2026)

**Todo en prod desde el 2026-11-30** (spec `.specs/desviacion-combustible-confiable/` con D1–D4 del PO, y `plan.md` con la validación de cada entrega): #1129 (paquete puro `packages/fuel-deviation`), #1130 (registro de cargas, migración 0093, `/vehiculos/:id/cargas-combustible`), #1131 (migración 0094 `analisis_combustible`, trabajo `/admin/jobs/analizar-combustible` con su Scheduler cada hora y `GET /admin/plataforma/combustible`), #1132 (balance del mes en Booster Fleet y «Revisión de combustible» en `/app/platform-admin/combustible`), #1133 (consumo por nivel entre cargas, versión 2 del método) y #1134 (`33951d07`, litros por punto desde las cargas registradas). Booster Fleet muestra solo lo confirmado por balance; la regla de golpe y hormiga ya no avisa al cliente.

**Estado en prod:** el `89` NO está encendido en ningún camión. Configuración corregida por SQL el 2026-11-27 (pedido del PO): KFKW23 `83` + 560 L, PLFL57 `83`, LFGR63 200→560 L, KZXB64 600→500 L; JLKT54 y JWTH77 siguen en `sin_sensor`. Corrida del 2026-11-30: 4 camiones analizados, 0 fallidos, 0 confirmadas; el consumo por nivel quedó a +1 % (KFKW23), +2 % (KZXB64) y +5 % (LFGR63) del contador, y PLFL57 sigue sin calibración. No hay cargas registradas, así que ningún camión usa el origen `cargas`. En Empresa quedan el endpoint y las columnas de los umbrales viejos, para una limpieza posterior.

**Pendiente (depende del PO o del cliente):** que TransJavier registre cargas de JLKT54 (con 760 L declarados da 60 L/100 km; su única boleta sugiere ~6,0 L/pt) y recién ahí encender el `89`; JWTH77 necesita su capacidad de estanque; y la prueba controlada de extracción.

## Rediseño, frente 2: el sello de huella y el cierre

**En prod desde el 2026-11-26** (sello: `5bcf36d2`, #1109, spec `.specs/sello-huella-toda-la-web/`; cierre: `ef8ec6af`, #1119 a #1123 con las migraciones 0090 y 0091, spec `.specs/frente2-cierre/`, decisiones D1 a D4 del PO; #1125 y #1126 con la migración 0092 en `33b0a786`).

- **Sello**: toda cifra de emisiones de la web sale con `CifraHuella` o `TotalHuella` (un bloque por presentación, sin mezclar clases); el API calcula la presentación con `presentacionDesdeMetricas`. El guardián `sin-cifras-de-emisiones-sueltas.test.ts` y `e2e-conductor/sello-huella.spec.ts` fallan con una cifra sin sello. El observatorio separa por presentación desde #1115.
- **Cierre**: `medicionHuella` y la huella del mes del transportista (#1119); las altas nacen con la medición encendida (#1120) y la 0092 la encendió en las transportistas activas (reversa en `drizzle/down/`); el viaje propio se certifica y, sin generador, la titular es la transportista (#1121, #1122); «Pedir a Booster» con el panel `/app/platform-admin/solicitudes` (#1123): la fuente CAN solo la escribe Booster al resolver, porque la impersonación no escribe en empresas reales. Elegir transportista queda para ADR-095.
- **Pendiente**: T10-05 (un viaje real de ≥ 10 km y 5 L con un camión que envía el IO 83 y cobertura Teltonika ≥ 95 %; lo coordina operación). Sin ver con sesión real en prod: Certificados y el Inicio del panel.

## Rediseño, frente 3: el viaje por fases

**En prod desde el 2026-11-30** (`6282d154`, Release on request [46426631802](https://github.com/boosterchile/booster-ai/actions/runs/46426631802) SUCCESS a las 14:00Z, aprobado por el PO; los 8 servicios de Cloud Run en esa imagen al 100 %, api `booster-ai-api-00513-6m2`, web `booster-ai-web-00454-g5j`; `Drizzle migrate() complete` a las 13:29Z con la 0095; sin ERROR ni 5xx en la revisión nueva; la tabla no se consultó) (#1136, spec `.specs/viaje-por-fases/`, goal del PO del 2026-11-30).

- **Evidencia de posición de la entrega**: al confirmar, el api compara la última posición del camión con el destino (`resolver-evidencia-entrega.ts`, radio `GEOFENCE_ENTREGA_RADIUS_M` = 300 m) y guarda `en_destino`, `lejos`, `sin_posicion` o `sin_destino` en `asignaciones` (migración 0095). Solo `en_destino` es evidencia; el certificado declara «Entrega confirmada sin evidencia de posición.» cuando no la hay. La entrega nunca se rechaza por esto.
- **La entrega se activa al llegar**: `POST /assignments/:id/llegada`; el teléfono manda su última posición en el cuerpo porque el reporte al servidor se espacia entre 10 y 25 s. Queda la salida «Entregar sin estar en el destino».
- **Bloque por fase** (`BloqueFase`, `lib/fase-viaje.ts`): próximo, en camino y entregado en `/app/conductor`, `/app/asignaciones/$id`, `/app/cargas/$id` y `/tracking/$token`.
- **Prueba**: `apps/web/e2e-conductor/viaje-por-fases.spec.ts` (cuatro usuarios, tres fases, y una entrega a unos 26 km del destino sin evidencia de posición).

**Segunda entrega, en prod desde el 2026-11-30** (`91eeca41`, run [46439069692](https://github.com/boosterchile/booster-ai/actions/runs/46439069692), 15:44Z; pedido del PO, «resolver lo que no se construyó»):

- **Mensajes cortos hacia quien conduce** (#1139, spec `.specs/mensajes-cortos-conductor/`, migración 0096 `mensajes_cortos_viaje`): catálogo cerrado de cuatro frases, de una vía, desde el enlace público y desde el detalle de la carga; el teléfono del conductor las lee por audio. El chat de texto libre se mantiene (decisión del PO). `.specs/chat-destinatario-conductor/` queda como no perseguida.
- **Un solo mapa por pantalla** (#1140, spec `.specs/mapa-unico-viaje/`): la ruta se dibuja desde la posición del camión; el conductor conserva solo el mapa de «Cómo llegar» y el transportista ve la ruta sugerida o el recorrido real, nunca los dos.
- **Foto de la entrega** (#1138, spec `.specs/foto-entrega/`, visto del PO en el PR): `POST /assignments/:id/evidencia-entrega/foto`; la imagen la entrega el api a transportista y generador. Activa en prod: el bucket `booster-ai-494222-delivery-evidence-prod` existe (privado, versionado) y la revisión `00515-st8`, que sirve el 100 %, tiene `DELIVERY_EVIDENCE_BUCKET`.
- **Datos para la guía de despacho** (#1141, spec `.specs/datos-guia-despacho/`): el generador ve, con el viaje asignado, RUT del transportista, nombre y cédula de quien conduce, patente, origen, destino y fecha de salida, para copiar (Resolución Exenta SII N.º 144 de 2026). El PO pidió adelantarlo sin esperar la carta de porte.

**Cómo se cruzaron el deploy y el `apply`**: el `apply` corrió durante el canary. El deploy había creado `00514-bsb` (sin la variable del bucket) y el `apply` creó `00515-st8` (con ella). La promoción llevó el 100 % a la más nueva, `00515-st8`, así que no hizo falta mover tráfico a mano. No está comprobado que eso ocurra siempre: lo seguro sigue siendo aplicar Terraform con el deploy terminado.

**Sin ver**: nada de las dos entregas con sesión real (ni una foto subida, ni un mensaje corto leído en un teléfono, ni la guía, ni un mapa real: el entorno de pruebas no tiene clave de Maps, ni un camión con Teltonika en movimiento). Las tablas de las migraciones 0095 y 0096 no se consultaron (el permiso de la consulta de solo lectura fue denegado en la sesión); que corrieron sale del registro del api.

**No construido, con su motivo:**

- **Ahorro de la ruta ecoeficiente: fuera, por decisión del PO del 2026-11-30.** Probado ese día contra Routes API con seis pares chilenos (Santiago–Valparaíso, Santiago–Rancagua, Coquimbo–La Serena, Maipú–Colina, Concepción–Los Ángeles, Santiago–Temuco): la ruta de menor consumo responde 400 («not supported in the requested origin country») y el consumo estimado no viene en ninguna ruta, con diésel, gasolina ni híbrido; los controles de EE. UU. y México sí lo devuelven. Solo llegan rutas alternativas con distancia y tiempo. Por eso `fuelL` de `routes-api.ts` es siempre nulo en Chile, y la «ruta eco-eficiente sugerida» es la ruta por defecto de Google. Un modelo propio por distancia podría dar un ahorro con el signo equivocado (la ruta más corta suele ser más lenta); se retoma cuando haya consumo medido por ruta con los camiones que envían CAN.
- **Carta de porte**: es el frente 8 de `.specs/comision-dentro-del-precio/`, que depende del frente 3 de esa spec (la oferta todavía no descuenta la comisión) y de que el texto legal esté en `docs/legal/`.

## Rediseño, frente 8: un solo sistema visual

**En prod desde el 2026-11-26** (`14e885dc`; specs `.specs/d18-boton-verde-y-sello/`, `.specs/frente8-menu-superior/`, `.specs/frente8-lint-botones/` y `.specs/frente8-regresion-visual/`): botón principal verde y `FootprintSeal` con «Medido» solo para `primario_verificable` (#1083); menú superior por grupos (`navGroupsForMe`), barra inferior bajo 640 px y `MenuCuenta` (#1103); `scripts/lint-botones.mjs` en `pnpm lint` (#1104); y regresión visual con 12 capturas (#1105). **Sin ver con sesión** de dueño ni de generador.

- **Regenerar referencias** tras un cambio visual deliberado: tomar las capturas reales del artefacto `e2e-conductor-report` del job que falla (se generan en el runner Linux del CI).
- **Lección**: un `sr-only` es `position: absolute`; dentro de una fila con `overflow-x-auto` sin contenedor posicionado ensancha la página. La fila de pestañas lleva `relative`.
- **Pendiente, fuera del goal**: componente de mapa común, cabecera única del panel de administración, el glosario y el apartado «Estado actual» de `DESIGN.md`.

## Rediseño, frente 1: una sola verdad por dato

**En prod desde el 2026-11-25** (`505fbf06`, spec `.specs/una-sola-verdad-por-dato/`): formateador único de emisiones con test guardián (#1095); umbral de anonimato único de 1 camión, ADR-096 (#1096; aplicado en el observatorio el 2026-11-26); un solo cálculo de documentos pendientes (`calcularDocumental`), vocabulario «reportando / sin lectura / sin equipo» e indicadores en el Inicio del panel (#1097); fechas de documentos como `date` (#1099). La prueba `e2e-conductor/una-sola-verdad.spec.ts` falla si dos pantallas difieren.

- **WhatsApp, sin falla**: los 403 de `/webhooks/whatsapp` son el smoke de `cloudbuild.production.yaml` (POST sin firma, uno por release). El último webhook real de Twilio anotado fue el 2026-11-24 a las 03:30Z, con 200.

## Rediseño: plan y lo que no se enciende

Las 56 maquetas, el plan en diez frentes y el mapa verificado contra el código están en [`docs/design/rediseno-2026-11-25/`](../design/rediseno-2026-11-25/README.md), con las decisiones del PO del 2026-11-25 (menú superior, «Medido» solo con huella medida, cada pantalla sale a todos al liberarse). La maqueta se aplica como diferencia sobre las specs aceptadas. Implementa una sola sesión, en este repositorio.

**No encender `PRICING_V3_ACTIVATED`** hasta cerrar los frentes 3, 4 y 5 de `.specs/comision-dentro-del-precio/spec.md`: la oferta copia el precio publicado y la liquidación suma la comisión encima. Los frentes 1 y 2 de ADR-094 (#1084, #1085) están en prod con la bandera apagada.

## Servicios por empresa (primer cliente solo con Booster Fleet)

**En prod desde el 2026-11-23** ([#1047](https://github.com/boosterchile/booster-ai/pull/1047), spec `.specs/servicios-por-empresa/`, migración 0089): el platform-admin apaga por empresa las ofertas de carga (`empresas.recibe_ofertas_carga`); la empresa sale del matching y conserva Booster Fleet, la flota y sus viajes propios. Booster Fleet no se puede apagar por empresa. Con [#1049](https://github.com/boosterchile/booster-ai/pull/1049) (spec `.specs/booster-fleet-interfaz/`) esa empresa ve el producto Booster Fleet: marca, panel de flota como Inicio y menú propio. El cobro todavía no distingue los dos planes.

**Para dejar operativo a un cliente solo con Booster Fleet:** (1) en el panel, «Configuración comercial» → «Ofertas de carga», deshabilitar a la empresa; (2) en «Activar empresa», generar un código para el dueño y entregárselo (el panel no lo envía por correo); (3) el dueño activa en `/activar` y crea sus conductores; (4) configurar la fuente de combustible y la capacidad de estanque de sus camiones, porque sin eso Booster Fleet no muestra combustible. Visto en prod en solo lectura el 2026-11-23: el cliente tenía 2 vehículos con Teltonika enviando, 0 conductores y el dueño sin activar.

**Sin ver:** la web con la bandera apagada en un navegador y el panel con sesión (cubiertos por tests de componente), y el viaje propio y la activación de un conductor nuevo de punta a punta en prod.

## Score producto (P)

**P ≈ 3.2–3.5/5** tras E1 (BARH-23/24 en prod); meta 5 con E2 a E8. C (comercial/legal) va aparte. Oneshot: [`2026-11-16-score-p5-barh2324-oneshot.md`](./2026-11-16-score-p5-barh2324-oneshot.md). **Pendientes del PO**, según lo último anotado aquí:

1. E2: confirmar `/crear-cuenta` de invitados. BARH-21: invitaciones enviadas, cuentas sin confirmar (`gerencia@`, `sandoval.felipe@`).
2. E3: una activación de conductor solo por canal.
3. E4: un viaje E2E sin intervención del PO hasta el certificado.
4. E5 y E6: un reclamo o matching real, y un viaje propio (`origen_alta=propio_transportista`).
5. E7 y E8: un viaje sin FMC150 con DQ; luego el ciclo de cobro técnico.

## Operación de prod: lo que sigue vigente

- **Flags conservados:** matching `activa`, `RUTAS_API_ACTIVADA=true`, `EMAIL_FROM=Booster <contacto@boosterchile.com>`.
- **Terraform Drift Check:** un PR con bloques `moved` lo deja en rojo hasta el `apply` (pasó con #1050). Última corrida sin diferencias anotada aquí: [45305350284](https://github.com/boosterchile/booster-ai/actions/runs/45305350284) sobre `dce8de7e`, el 2026-11-24.
- **Sin ver con sesión real:** el panel de costos del platform-admin (arreglo de #1006) y un certificado emitido con la plantilla nueva (#877).
- **Error conocido al arrancar:** la entrada ERROR del gateway SMS (falta la configuración de Twilio).

## Staging

**En servicio desde el 2026-11-24** ([ADR-083](../adr/083-staging-gemelo-y-extraccion-con-shadow.md), proyecto `booster-ai-stg-494222`, state en `booster-ai-tfstate-stg-494222`): los 8 servicios de Cloud Run sirven, y `api.staging.boosterchile.com` y `app.staging.boosterchile.com` respondieron 200 ese día. «Deploy staging» corre en cada push a `main`; `STAGING_URL` existe y el E2E apunta a staging (`.specs/e2e-staging/`): el humo público y el rate limit corren siempre, y las pruebas con sesión usan dos empresas de prueba (transportista y generador) que siembra `scripts/db/seed-staging-e2e.sh` (#1079). El PO la sembró el 2026-11-30 y la corrida [46493036175](https://github.com/boosterchile/booster-ai/actions/runs/46493036175) sobre `da58cee4` terminó en verde (31 pasadas, 21 saltadas); las de sesión abren sesión solo en Chromium de escritorio (#1150). Detalle y hallazgos: `.specs/staging-preparacion-defectos/spec.md`; runbook: `docs/runbooks/staging.md`. Costo: USD 150 a 250 al mes (`monthly_budget_usd = 250`).

- **Gateway de telemetría instalado el 2026-11-30** (runbook §7): una réplica lista en el clúster de staging, solo por TCP porque staging no tiene cert-manager (`TLS_CERT_PATH` y `TLS_KEY_PATH` vacíos; el puerto 5027 acepta conexiones desde fuera). Con eso, «Deploy staging» [46512901199](https://github.com/boosterchile/booster-ai/actions/runs/46512901199) sobre `0351cc44` terminó en verde completo, el primero: antes fallaba en `gke-deploy` por el namespace que no existía. El permiso de Workload Identity del gateway quedó fuera de Terraform, como en prod. Probado el 2026-11-30 con el simulador (`scripts/load-test/telemetry-gateway.ts`, un dispositivo, 20 s): handshake aceptado, 4 paquetes confirmados sin errores y el procesador los recibió por Pub/Sub; los descartó porque el IMEI de prueba no es de ningún vehículo, y ese IMEI se borró después de la bandeja de pendientes. Sin probar: un dispositivo real, un IMEI asociado a un vehículo (el camino que guarda telemetría) y TLS.
- **Correo funcionando desde el 2026-11-30** (runbook §3): dominio `staging.boosterchile.com` verificado en Resend, clave propia de staging cargada en `resend-api-key` y el api envía como `contacto@staging.boosterchile.com`. Probado con un alta de equipo en la empresa transportista de prueba hacia la dirección de pruebas de Resend: el api registró «correo enviado» y Resend lo marcó entregado. La persona de prueba de esa alta se quitó de la base de staging el mismo día. **Apply completo de staging el 2026-12-01** (lo corrió el PO, con `resend_api_key_ready` en verdadero en su tfvars): bucket de evidencia de entrega con su permiso para el api, schedulers `analisis-combustible` y `cierre-plazos-asignacion`, las cuatro vistas `urban_flow_metrics_*` recreadas ([ADR-096](../adr/096-umbral-de-anonimato-unico.md)) y el api con `DELIVERY_EVIDENCE_BUCKET` y `OBSERVATORIO_PRESENTACION_ACTIVADA`. Ese apply se cruzó con un «Deploy staging» en curso, que falló en `canary-verify`; relanzado, [46571117805](https://github.com/boosterchile/booster-ai/actions/runs/46571117805) sobre `ac5de6ad` terminó en verde y `/health` responde 200 (runbook §2). Sin probar tras el apply: un envío de correo, el resultado de los schedulers nuevos y subir evidencia al bucket.
- **App Check:** staging usa Fraud Defense; prod sigue con reCAPTCHA clásico hasta migrar (`.specs/app-check-fraud-defense/`).
- **Sin probar:** el Terraform en un proyecto vacío. El `terraform untaint` de `google_bigquery_table.crash_events` queda como paso del runbook, sin causa registrada. Firebase y Maps de staging se configuraron fuera de Terraform, como en prod.

## Booster Fleet

**En prod desde el 2026-11-17** (spec `.specs/booster-fleet/spec.md`, #1002; migración 0086 `mantenciones_vehiculo`), con el rediseño de triage por severidad y el detalle del vehículo desde el 2026-11-18 (`.specs/booster-fleet-rediseno/`, #1011 a #1013 y #1015). El combustible ya no sale de la regla de golpe y hormiga: ver «Desviación de combustible confiable». El cobro sigue en la bandera de gestión de flota. Queda el smoke con sesión de dueño o admin transportista (criterio de término en `frentes-vivos.md`).

- **Lenguaje** (decisión del PO, 2026-11-17, #1008): la interfaz no dice «robo»; dice «desviación de combustible». Los nombres del contrato (`posible_robo`, `umbral_robo_hormiga_l`) no cambian. No se revisaron notificaciones ni plantillas de WhatsApp.
- **Lectura de 7 días** (`.specs/booster-fleet-ventana-completa/`, #1018 a #1020 y #1023): por vehículo, en tandas de 5.000 filas, con tope de 40.000 puntos por vehículo y presupuesto de 400.000 (`BOOSTER_FLEET_PRESUPUESTO_PUNTOS`); caché en Redis.
- **Lectura sin espera** (`.specs/booster-fleet-lectura-sin-espera/`, #1027 y #1028): la pantalla muestra la lectura guardada (hasta 24 horas) y pide la nueva. Medido en prod el 2026-11-18: 0,75 s con lectura guardada; la primera apertura del día tardó 9,2 s. Leer por adelantado con una tarea programada es decisión del PO (spec §7.3).
- **Lección del incidente del 2026-11-18** (abrir el panel de la flota más grande agotaba la memoria del API): el heap de Node es de unos 500 MB; las mediciones de lectura se corren con `--max-old-space-size=512`.
- **Falta ver:** el mapa del evento y el rediseño con telemetría de producción. El nombre del lugar en palabras (C3 de la spec) no entra.

## Certificados: reemisión y factores versionados

- **Reemisión por distancia no plausible** ([#1031](https://github.com/boosterchile/booster-ai/pull/1031), spec `.specs/reemision-distancia-no-plausible/`, migración 0087): serie cerrada el 2026-11-19. Los cinco certificados (BOO-4FF3XA, BOO-VZYIN2, BOO-BKAXIK, BOO-KY7G69 y BOO-YWKZWR) quedaron en versión 2, firmados con KMS, con la versión 1 en `reemplazado`. Observado y sin tocar: los certificados imprimen «—» en la fecha del viaje, y el destino de BOO-KY7G69 trae una región que no corresponde a la dirección; ambos vienen del dato del viaje.
- **Factores versionados** ([#877](https://github.com/boosterchile/booster-ai/pull/877), en prod desde el 2026-11-20): el certificado imprime «Factores: WTW · TTW · WTT» con su fuente cuando está en la tabla versionada (`carbon-calculator/src/factores/factores-certificado.ts`), y «Factor: WTW X kg CO₂e/L» cuando no (decisión del PO: el factor se imprime siempre). Un viaje sin versión GLEC guardada no se certifica ni se reemite (`version_glec_missing`). **Falta:** ver un certificado emitido en prod con la plantilla nueva.

## Retiro de la superficie demo (T10-03)

**Cerrado el 2026-11-23** ([#748](https://github.com/boosterchile/booster-ai/pull/748), spec `.specs/retiro-superficie-demo-t10-03/`): la migración 0088 borró `cuentas_demo`, el enum `persona_demo` y `empresas.es_demo` (visto en el registro del api, no con una consulta a la base); el PO corrió el `terraform apply` (ya no existen el certificado con demo ni el DNS de `demo.boosterchile.com`) y se borró `infrastructure/removed-demo.tf` con su permiso. T10-03 marcado y Slot 2 cerrado por el PO.

## Cortes de conexión a Postgres

[#1053](https://github.com/boosterchile/booster-ai/pull/1053), spec `.specs/errores-conexion-postgres/`, en prod desde el 2026-11-23: el proceso ya no se cae cuando se corta una conexión inactiva, y el log conserva la causa sin escribir los valores de la consulta. **Sin determinar:** por qué se cortan las conexiones; cada corte queda registrado con el aviso «conexión inactiva del pool de Postgres terminó con error».

## Programa TRL 10

Línea base re-verificada el 2026-11-20 (repo, GitHub Actions y GCP en solo lectura; sin acceso a la BD): [`2026-11-20-plan-trl10.md`](./2026-11-20-plan-trl10.md), con el estado de los 30 criterios y el plan de trabajo. Marcados 11 de 30: T10-06; por decisión del PO del 2026-11-20, T10-07, 08, 09, 10, 13, 15, 17 y 18; y del 2026-11-23, T10-12 y T10-03. T10-03 quedó marcado el 2026-11-23 (0088 aplicada, `terraform apply` corrido y grep en 0). El job de tests de CI corre en tres runners desde #1039 (T10-14): falta volver a medir el p95. Plazos: decisión del mandato el 2026-11-30 y Ley 21.719 el 2026-12-01.

## Agente

Observar/anotar E2–E8; **no** aprueba Environment `production` (ADR-076). `cursor-agent` tiene `run.developer`; no tiene `actions:write`. Release a prod vía `release.yml` (dispatch) o `release-on-request.yml` (archivo en `.github/release-requests/`) + Approve humano.

## Riesgos

Staging recibe deploys, con E2E con sesión y gateway de telemetría solo por TCP. Matching `activa` aún sin observación real. SMS Twilio faltante. Certs solo secundarios.
