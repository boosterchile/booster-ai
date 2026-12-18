# Spec — Informe de recorrido descargable

**Slug:** `informe-recorrido-descargable`
**Pedido:** PO, 2026-12-15. Un cliente necesitó saber dónde estuvo un camión en una fecha pasada y a qué hora, y no pudo sacarlo de la plataforma. El informe se hizo a mano el 2026-12-14 (resumen, tramos del día, trazado y ubicación cada 15 minutos, con enlaces al mapa). El PO pidió esta spec para que la pantalla «Recorrido» lo entregue. Frente fuera de slot por pedido del PO.
**Estado:** aceptada por el PO el 2026-12-15 («Sí, como vienen»): D1 a D6 con la opción recomendada. Entregas 3 y 4 agregadas el 2026-12-16: D7 a D10 decididas por el PO ese día, y D11 («Entrar como un usuario») aceptada también ese día. Los roles del personal (D8) están en main desde el 2026-12-18 (PR #1360, ADR-102); la entrega 3 está implementada en el PR #1350.
**No cambia:** lo que la pantalla «Recorrido» muestra hoy (mapa y resumen), «Ver trayectos», el análisis de combustible y sus informes, la huella y los certificados.
**Se apoya en:** `.specs/vehiculo-traza-historial` (la ruta `GET /vehiculos/:id/traza` y su lectura de la telemetría) e `.specs/informe-combustible-descargable` (cómo el api genera y entrega un PDF).

## Problema

1. **La pantalla con fechas no dice horarios.** «Recorrido» (`/app/vehiculos/:id/historial`) acepta «Desde» y «Hasta», y muestra un mapa con cuatro cifras: distancia, tiempo en movimiento, combustible y kilómetros. No dice a qué hora salió el camión, dónde se detuvo ni cuánto tiempo.
2. **No hay nada que descargar.** Lo que se ve en «Recorrido» no se puede guardar, imprimir ni enviar.
3. **«Ver trayectos» no llega a fechas pasadas.** Está fija en los últimos 30 días y no tiene selector de fechas.
4. **Hoy el informe se hace a mano.** El del 2026-12-14 salió de una consulta directa a la base y de un script fuera del repo.

## Qué se construye

Un documento PDF, en tamaño carta, que el api genera para un camión y un rango de fechas. Se descarga desde la pantalla «Recorrido», con el rango que la pantalla tiene elegido.

| Sección | Contenido |
|---|---|
| Encabezado | Camión, empresa, período pedido y fecha de emisión |
| Cifras | Kilómetros recorridos, tiempo en movimiento, tiempo detenido, número de detenciones, velocidad máxima, primer movimiento, último movimiento y último reporte del equipo. El primer y el último movimiento son el inicio del primer tramo en movimiento y el fin del último |
| Trazado | Croquis a escala del recorrido, con cada detención numerada (D4) |
| Tramos | Una fila por tramo, en orden: «Detenido» o «En movimiento», hora de inicio y de fin, duración, kilómetros del tramo y lugar. Cada detención lleva sus coordenadas con enlace al mapa |
| Ubicación por intervalo | Una fila cada 15 minutos: hora, estado, velocidad máxima, coordenadas con enlace al mapa. Los intervalos seguidos en que el camión no se movió, o en que no hubo datos, van en una sola fila. Solo si el período pedido es de 2 días o menos (D2) |
| Sin datos | Los lapsos de más de 30 minutos sin reporte tras los cuales el camión apareció en otro lugar, y el tiempo sin reportes al inicio o al final del período, con su hora de inicio y de fin |
| Notas de lectura | Cómo se define una detención (D3), de dónde sale la distancia, la zona horaria y qué significa «sin datos» |

Un período sin ningún punto no da error: el informe sale con el encabezado y la frase «El equipo del camión no reportó en este período».

### Reglas del documento

- **Horas.** De Chile continental, y el documento lo dice.
- **Distancia.** Los kilómetros recorridos y el tiempo en movimiento son los que muestra la pantalla «Recorrido» para ese rango: salen de la misma función (`construirResumen`). Los kilómetros de cada tramo en movimiento se suman aparte; su total puede ser menor, porque la cifra de la pantalla incluye las variaciones de posición con el camión detenido. El informe lo explica en sus notas.
- **Lugares.** Coordenadas con enlace al mapa (D4). El informe no inventa nombres de lugar. Los nombres por sucursal quedaron fuera: ver «Cambios al implementar».
- **Lenguaje.** «El equipo del camión»; nunca «Teltonika», «IO» ni «CAN» fuera de las notas de lectura.
- **Mismos datos que la pantalla.** El informe lee la telemetría del camión en el rango pedido, con la misma consulta que la pantalla. No guarda nada.

## Cómo se calcula

1. **Lectura.** `cargarTrazaPoints` (`apps/api/src/services/obtener-traza-vehiculo.ts`) ya entrega los puntos del rango en orden, sin los que no tienen posición válida. El informe usa los puntos completos, no la traza reducida de la pantalla.
2. **Tramos.** Una función pura recibe los puntos y devuelve los tramos. Una detención es una permanencia dentro de un radio durante un mínimo de tiempo (D3). Dos detenciones separadas por una maniobra corta en el mismo lugar se unen en una. Lo que queda entre detenciones es un tramo en movimiento.
3. **Sin datos.** Un salto de más de 30 minutos entre dos puntos seguidos, con el camión a más de 150 m de donde estaba, es un lapso sin datos. No se cuenta como detención ni como movimiento. Un salto largo con el camión en el mismo lugar sigue siendo detención: detenido, el equipo reporta una vez por hora.
4. **PDF.** Con `pdf-lib`. El código vive en `packages/fuel-report`, junto a los informes de combustible, y reutiliza su lienzo, su tabla y su croquis; no se copian.

`packages/fuel-deviation` (`stops.ts`) define la detención con los mismos 150 m y 5 minutos, pero atada a los puntos de combustible y a la velocidad. El informe de recorrido tiene su propia función, con la regla de D3.

## Contratos nuevos (decide el PO)

- `GET /vehiculos/:id/informe-recorrido?desde=<ISO>&hasta=<ISO>` → PDF. Mismo acceso que `GET /vehiculos/:id/traza` (D5). `desde` y `hasta` con Zod; `hasta` posterior a `desde`; rango máximo de 7 días (D2). Fuera de rango responde 400 con un código que la pantalla traduce a una frase.
- Pantalla «Recorrido»: botón «Descargar informe» junto a las fechas. Mientras se prepara dice «Preparando el informe…». Si el rango supera el máximo, el botón queda desactivado y una frase al lado dice por qué.
- Span `vehiculos.informe_recorrido`, métrica `informes_recorrido_descargados_total` y Zod en la entrada.
- Sin migración y sin tablas nuevas.

## Decisiones del PO (2026-12-15)

Aceptadas las seis con la opción recomendada: D1 (a), D2 (a), D3 (a), D4 (a), D5 (a) y D6. Se conserva el detalle de cada alternativa.

- **D1. Formato.**
  - (a) Solo PDF. **Recomendada:** es lo que el cliente pidió y lo que ya entrega el informe de combustible.
  - (b) PDF y planilla (CSV) con la ubicación por intervalo. Sirve a quien quiera cruzar los datos; es una ruta más.
- **D2. Período máximo por informe.**
  - (a) Hasta 7 días, y la tabla cada 15 minutos solo con 2 días o menos. **Recomendada:** un día de un camión son cerca de 2.800 puntos y 96 filas de intervalo; con 7 días el informe sigue siendo legible y la lectura queda acotada.
  - (b) Hasta 31 días, como la pantalla. El informe de un mes tendría cientos de tramos y la lectura de telemetría sería unas 12 veces mayor por solicitud.
- **D3. Qué es una detención.**
  - (a) 5 minutos o más dentro de un radio de 150 m; dos detenciones a menos de 500 m se unen. **Recomendada:** es la regla del informe hecho a mano, que el cliente ya vio.
  - (b) Otro mínimo de tiempo (por ejemplo 10 minutos), para no listar esperas cortas.
- **D4. El «dónde».**
  - (a) Croquis a escala y coordenadas con enlace al mapa. **Recomendada:** sin costo ni dependencia nueva. Es la misma opción aceptada en D4 de `informe-combustible-descargable`.
  - (b) Mapa real y dirección aproximada (Maps Static API y Geocoding API). Se lee mejor. Pide habilitar las dos API, una clave de servidor y Terraform, y tiene costo por informe.
- **D5. Quién puede descargarlo.**
  - (a) Quien puede abrir la pantalla «Recorrido» del camión. **Recomendada.**
  - (b) Solo el dueño y el admin de la empresa.
- **D6. Alcance en el tiempo.** El informe cubre las mismas fechas que la pantalla «Recorrido» permite consultar para ese camión. **Recomendada:** que el informe no difiera de la pantalla. Cualquier cambio a qué fechas puede consultar una empresa se trata en una spec aparte, para la pantalla y el informe a la vez.

## Entregas (un PR cada una)

1. **Modelo y PDF.** Función pura de tramos con sus tests, armado del PDF, la ruta `GET /vehiculos/:id/informe-recorrido` con su span y su métrica. Hecha en el PR #1338.
2. **Botón en «Recorrido».** El botón, sus estados y sus mensajes de error. Hecha en el PR #1340.
3. **Descarga desde el panel de Booster.** La ruta, el bloque «Recorrido» de la ficha, la tabla de descargas y la lista de las últimas descargas del camión. Ver «Entrega 3». En el PR #1350.
4. **Página «Descargas de recorrido».** Todas las descargas de todos los camiones, en una página del panel. Ver «Entrega 3», D9. Sin código.

## Criterios de aceptación

El fixture es el día 2026-09-09 (hora de Chile) del camión del informe hecho a mano: `packages/fuel-report/test/recorrido-un-dia.json`, 2.819 puntos exportados de prod en solo lectura, sin patente ni empresa y con la longitud corrida 2 grados (las distancias no cambian; los lugares no son los reales). Las cifras de referencia se calcularon fuera del repo, con el script del informe hecho a mano.

Los tests del paquete se corren con `pnpm --filter @booster-ai/fuel-report exec vitest run test/<archivo>` y el de la ruta con `pnpm --filter @booster-ai/api exec vitest run test/unit/vehiculos-informe-recorrido.test.ts`.

1. **Dado** el fixture, **cuando** se calculan los tramos, **entonces** salen 11 tramos (6 detenciones y 5 en movimiento), la segunda detención va de 07:15 a 08:18 y el último reporte es a las 17:07. Test: `tramos-recorrido.test.ts`.
2. **Dado** el fixture, **cuando** se calculan los tramos, **entonces** los tramos en movimiento suman 216,3 km (± 0,5). **Y cuando** se pide el informe por la ruta, **entonces** los kilómetros recorridos son los que devuelve `GET /vehiculos/:id/traza` para el mismo rango: 218,4 km. Tests: `tramos-recorrido.test.ts` y el de la ruta.
3. **Dado** una serie con un salto de 2 horas entre dos puntos a 40 km, **cuando** se calculan los tramos, **entonces** ese lapso aparece en «Sin datos» y no como detención ni como movimiento. **Y dado** el fixture, la noche con un reporte por hora es una detención. Test: `tramos-recorrido.test.ts`.
4. **Dado** un rango sin puntos, **cuando** se pide el informe, **entonces** responde 200 con un PDF, y ese PDF dice «El equipo del camión no reportó en este período». Tests: el de la ruta (200 y serie vacía) e `informe-recorrido.test.ts` (el texto).
5. **Dado** un rango mayor a 7 días, **cuando** se pide el informe, **entonces** responde 400 y no lee ninguna tabla. Test de la ruta.
6. **Dado** un usuario sin acceso al camión, **cuando** pide el informe, **entonces** recibe la misma respuesta que en `GET /vehiculos/:id/traza`, sin leer la telemetría. Test de la ruta.
7. **Dado** el PDF del fixture, **cuando** se extrae su texto, **entonces** no contiene «Teltonika», «IO », «CAN», «sensor» ni «robo», y cada detención trae un enlace al mapa con sus coordenadas. Test: `informe-recorrido.test.ts`.
8. **Dado** la pantalla «Recorrido» con un rango válido, **cuando** se pulsa «Descargar informe», **entonces** se pide la ruta con ese rango y el navegador recibe el archivo; con un rango sobre el máximo el botón está desactivado y la frase lo explica. Test: `pnpm --filter @booster-ai/web exec vitest run src/routes/vehiculo-historial.test.tsx`. Entrega 2.

## Archivos que se tocan

- `packages/fuel-report/src/`: `tramos-recorrido.ts`, `modelo-informe-recorrido.ts` y `pdf-informe-recorrido.ts` (nuevos); `index.ts`; `pdf-informe-desviacion.ts` exporta su tabla y su croquis, y la tabla acepta un enlace por celda.
- `packages/fuel-report/test/`: el fixture (`recorrido-un-dia.json` y `recorrido-un-dia.ts`) y los dos tests. `packages/fuel-report/package.json` exporta el fixture para el test de la ruta.
- `apps/api/src/routes/vehiculos.ts` y `apps/api/test/unit/vehiculos-informe-recorrido.test.ts` (nuevo): la ruta.
- `apps/web/src/routes/vehiculo-historial.tsx` y su test: el botón (entrega 2).
- `.specs/informe-recorrido-descargable/estado.md` y la fila de `docs/handoff/CURRENT.md`.

## Cambios al implementar (2026-12-15)

Cuatro puntos de la spec aceptada no servían tal como estaban escritos. Se corrigieron aquí y se le avisó al PO.

1. **«Sin datos».** La spec decía que todo salto de más de 30 minutos era un lapso sin datos. En el fixture el equipo reporta una vez por hora con el camión detenido: con esa regla, la noche entera habría salido «sin datos». Ahora un salto solo es lapso sin datos si el camión apareció en otro lugar.
2. **Distancia.** La spec pedía 216,3 km y, a la vez, la cifra de la pantalla. Son dos cifras: la pantalla da 218,4 km para ese día y los tramos en movimiento suman 216,3 km. El informe muestra la de la pantalla como total y la explica en las notas.
3. **Nombres por sucursal.** D4 (a) decía que una detención cerca de una sucursal guardada llevaría su nombre. Las sucursales de la base (`sucursales_empresa`) son de generadores de carga; un transportista no tiene. No se implementó: el informe trae solo coordenadas con enlace.
4. **Tabla por intervalo.** Los intervalos seguidos sin movimiento en el mismo lugar, o sin datos, van en una sola fila. Con una fila por intervalo, la noche del fixture ocupaba 23 filas iguales.
5. **Día de 25 horas.** Los máximos de 7 días (ruta) y de 2 días (tabla por intervalo) admiten una hora más, para que el rango de días calendario que trae el cambio de hora de abril no quede fuera.

### Revisión independiente (2026-12-15)

Un subagente que no escribió el código revisó la entrega 1. Corregido: la tabla por intervalo decidía «Detenido» con el camión en marcha si los puntos no traían velocidad; sus horas salían de los bordes de un rango que no calza con los cuartos de hora, y su último intervalo decía «Sin datos» con el último reporte a pocos minutos; el día de 25 horas; una tabla de tramos vacía con un solo reporte; y el test de la ruta, que ahora comprueba que el vehículo se busca por su id y por la empresa de la sesión.

Respondido sin cambio:

- La lectura de telemetría de 7 días no está medida contra Postgres. Es la misma consulta de `GET /vehiculos/:id/traza`, que ya admite 31 días. Con 120.960 puntos, el cálculo y el PDF tomaron unos 2 segundos en una máquina cargada.
- Un bloque de menos de 5 minutos con el camión quieto sale como «En movimiento · 0,0 km».
- La noche del cambio de hora las horas locales se repiten en la tabla.
- Un camión detenido con reporte horario puede mostrar hasta una hora de «Sin datos» al inicio o al final del período. Es lo que pide la sección «Sin datos».
- Con un id que no es UUID la ruta responde 404 sin consultar; `GET /vehiculos/:id/traza` pasa ese id a la consulta.


## Entregas 3 y 4 — Descarga desde el panel de Booster (2026-12-16)

### Problema

Las entregas 1 y 2 están en prod desde el 2026-12-16 (`0a57db13`), pero solo la empresa dueña del camión puede descargar el informe. El personal de Booster no tiene por dónde:

- `GET /vehiculos/:id/informe-recorrido` busca el camión dentro de la empresa de la sesión. Con una sesión de personal de Booster, `GET /vehiculos/:id/traza` respondió 403 en prod.
- Ninguna ruta de `apps/api/src/routes/admin-*.ts` entrega el recorrido de un camión.
- «Entrar como un usuario» solo ofrece usuarios de empresas de prueba, que en prod no tienen camiones.

Por eso el PO no pudo comprobar el informe en prod, y Booster tampoco podría entregarlo a un cliente que lo pida, que es el caso que originó esta spec. El panel ya tiene un precedente: descarga el informe de una desviación de combustible de cualquier empresa (`GET /admin/plataforma/combustible/desviaciones/:desviacionId/informe`).

### Qué se construye

- En el panel, en «Flota», la ficha de un camión gana un bloque «Recorrido» con «Desde», «Hasta» y el botón «Descargar informe». Entrega el mismo PDF que recibe la empresa, con el mismo tope de 7 días y las mismas frases del botón de la entrega 2.
- Solo descarga el personal de Booster con el rol que lo permite (D8). A quien no lo tiene, el bloque le muestra una frase y no el botón.
- Lo mismo vale dentro de «Entrar como un usuario» (D11): en esa sesión, el botón de la pantalla «Recorrido» de la empresa solo entrega el informe si la persona del personal que entró tiene el permiso.
- Cada descarga queda guardada: quién, cuándo, de qué camión y empresa, y qué rango (D9). El bloque «Recorrido» lista las últimas descargas de ese camión (entrega 3) y una página del panel, «Descargas de recorrido», las lista todas (entrega 4).
- No se agrega al panel la pantalla «Recorrido» con mapa (D7).

### De qué depende

D8 pide roles para el personal de Booster. Hoy no existen: el acceso al panel es una sola marca por cuenta (`es_admin_plataforma`, regla única en `apps/api/src/auth/acceso-plataforma.ts`, ADR-028). Crear roles cambia la regla de acceso al panel, que es auth: pide un ADR nuevo, una spec propia y un frente aparte de este. Esa spec decide qué roles hay, quién los asigna y cuál descarga recorridos. La entrega 3 no empieza hasta que ese frente esté en main.

### Contratos nuevos

- `GET /admin/plataforma/flota/:id/informe-recorrido?desde=<ISO>&hasta=<ISO>` → PDF. Acceso: personal de Booster (`requirePlatformAdmin`) con el rol que permite descargar recorridos (D8); sin ese permiso responde 403 `permiso_requerido`, sin leer el camión. La ruta lo pide con `requirePlatformAdmin(c, { permiso: 'descargar_informe_recorrido' })`. Mismas validaciones y mismos códigos de error que la ruta de la empresa (`rango_invalido`, `rango_muy_amplio`); camión inexistente responde 404 `vehiculo_not_found`, como la ficha.
- El PDF lleva la razón social de la empresa dueña del camión, no la de quien lo descarga.
- `GET /vehiculos/:id/informe-recorrido` (la ruta de la empresa), dentro de una sesión de «Entrar como un usuario»: responde 403 `permiso_requerido` si la persona del personal que entró no tiene el permiso `descargar_informe_recorrido`, sin leer el camión (D11). Fuera de esa sesión no cambia. En esa sesión la pantalla «Recorrido» traduce el 403 a una frase. El permiso se le pide a la cuenta de quien entró con `cuentaTienePermiso` (`apps/api/src/auth/acceso-plataforma.ts`, ADR-102, punto 11).
- Tabla nueva `descargas_informe_recorrido` (migración `expand`, solo agrega): `id`, `usuario_id` (quién, con `onDelete: restrict`), `vehiculo_id`, `empresa_id`, `desde`, `hasta`, `puntos` y `creado_en`. Solo se insertan filas; ninguna ruta las cambia ni las borra. La fila se escribe antes de entregar el PDF: si no se puede guardar, no hay descarga.
- `GET /admin/plataforma/flota/:id/descargas-recorrido` → las últimas descargas de ese camión (entrega 3).
- `GET /admin/plataforma/descargas-recorrido` → todas, de la más reciente a la más antigua, paginadas (entrega 4). Página `/app/platform-admin/descargas-recorrido` con su entrada en el panel.
- Leer las descargas lo puede todo el personal de Booster que entra al panel; descargar un informe, solo quien tiene el permiso. La spec de roles no reserva la lectura.
- Cada descarga deja además en el log del api el correo de quien la pidió, el camión y el rango, con el mensaje «panel de plataforma: informe de recorrido generado».
- Span `flota_plataforma.informe_recorrido`. La métrica `informes_recorrido_descargados_total` gana la etiqueta `origen` (`empresa` o `plataforma`) en las dos rutas.
- Una migración que agrega la tabla (`0106_descargas_informe_recorrido`). No toca datos existentes.

### Decisiones del PO

- **D7. Alcance en el panel.** Aceptada el 2026-12-16 («Sí, prepárala»): (a).
  - (a) Solo la descarga del informe desde la ficha del camión en «Flota».
  - (b) Además, la pantalla «Recorrido» con mapa dentro del panel.
- **D8. Quién de Booster puede descargarlo.** Decidida el 2026-12-16: (b), con roles del personal.
  - (a) Todo el personal de Booster que entra al panel, igual que «Flota». Era la recomendada.
  - (b) Solo un rol del personal. El PO eligió crear roles para el personal de Booster, frente a un permiso por persona o una lista de correos en la configuración. Qué roles hay y cuál descarga lo decide la spec de ese frente.
- **D9. Qué queda registrado de cada descarga.** Decidida el 2026-12-16: (b), consultable en los dos lugares.
  - (a) Solo una línea en el log del api. Era la recomendada.
  - (b) Además, una fila en una tabla consultable desde el panel. El PO eligió verla en la ficha del camión y en una página propia con todas las descargas.
- **D10. Rango con que abre el bloque.** Sin cambio pedido por el PO el 2026-12-16: (a).
  - (a) Los últimos 7 días, como la pantalla «Recorrido» de la empresa.
  - (b) El día de ayer completo, en hora de Chile.
- **D11. La descarga dentro de «Entrar como un usuario».** Aceptada el 2026-12-16 («Acepto D7 como viene, que la descarga pida el permiso»): (a). Es la D7 de `.specs/roles-personal-booster` y el punto 11 del ADR-102; aquí lleva otro número porque D7 ya existe en esta spec.
  - (a) En esa sesión, la descarga pide el permiso a la persona del personal que entró. «Entrar como un usuario» sigue abierto a todo el personal para lo demás. Era la recomendada.
  - (b) «Entrar como un usuario» pasa a ser solo del rol que descarga.
  - (c) Sin cambio: el permiso valdría solo para la descarga desde el panel.

### Criterios de aceptación

9. **Dado** personal de Booster con el rol que permite descargar y un camión de cualquier empresa con puntos en el rango, **cuando** pide la ruta nueva, **entonces** responde 200 con un PDF cuyo nombre es `informe-recorrido-<patente>-<día>.pdf` y cuyo texto trae la razón social de la empresa dueña; el log lleva el correo de quien lo pidió. Test: `pnpm --filter @booster-ai/api exec vitest run src/routes/admin-flota-plataforma.test.ts`.
10. **Dado** un usuario que no es personal de Booster, **cuando** pide la ruta nueva, **entonces** recibe la misma respuesta que en `GET /admin/plataforma/flota/:id`, sin leer ninguna tabla. **Y dado** personal de Booster sin el rol, recibe 403 `permiso_requerido`, sin leer el camión y sin guardar una descarga. Mismo test.
11. **Dado** un rango mayor a 7 días o con «hasta» no posterior a «desde», **cuando** se pide la ruta nueva, **entonces** responde 400 con el mismo código que la ruta de la empresa y no lee ninguna tabla; con un camión inexistente responde 404 `vehiculo_not_found`. Mismo test.
12. **Dado** un camión de una empresa y un punto de telemetría en Postgres, **cuando** la ruta nueva lee el camión y sus puntos, **entonces** los encuentra sin sesión de esa empresa y queda una fila en `descargas_informe_recorrido` con el usuario, el camión, la empresa y el rango. **Y dado** un rango rechazado o un camión inexistente, no queda ninguna fila. Test contra Postgres: `apps/api/test/integration/flota-plataforma.integration.test.ts` (con `--config vitest.integration.config.ts`).
13. **Dado** la ficha de un camión en «Flota» con un rango válido, **cuando** se pulsa «Descargar informe», **entonces** se pide la ruta nueva con ese rango y el navegador recibe el archivo; con un rango sobre el máximo el botón está desactivado y la frase lo explica; sin el rol, el bloque muestra la frase y no el botón; las últimas descargas del camión aparecen con quién y cuándo. Test: `pnpm --filter @booster-ai/web exec vitest run src/components/admin/FlotaPlataforma.test.tsx` (archivo nuevo).
14. **Dado** la ruta de la empresa, **cuando** corren sus tests de las entregas 1 y 2, **entonces** siguen en verde sin cambiar sus expectativas, salvo la etiqueta `origen` de la métrica. Tests: `vehiculos-informe-recorrido.test.ts` y `vehiculo-historial.test.tsx`.
15. **Dado** dos descargas de camiones de empresas distintas, **cuando** personal de Booster abre «Descargas de recorrido», **entonces** ve las dos, la más reciente primero, con quién, cuándo, patente, empresa y rango; quien no es personal de Booster recibe la respuesta del resto del panel. Tests de la ruta y de la página, con sus archivos nuevos. Entrega 4.
16. **Dado** una sesión de «Entrar como un usuario» en una empresa con un camión, **cuando** quien entró no tiene el permiso y pide `GET /vehiculos/:id/informe-recorrido`, **entonces** recibe 403 `permiso_requerido` sin que se lea el camión ni la telemetría; **y cuando** quien entró sí lo tiene, recibe el PDF. **Y dado** una sesión normal de la empresa, la respuesta es la de las entregas 1 y 2. Test: `pnpm --filter @booster-ai/api exec vitest run test/unit/vehiculos-informe-recorrido.test.ts`. Entrega 3.

### Archivos que se tocan

- `apps/api/src/services/informe-recorrido-de-vehiculo.ts` (nuevo): la validación del rango, la lectura de puntos y el armado de la respuesta PDF, que hoy están dentro de la ruta de la empresa. Las dos rutas lo usan.
- `apps/api/src/routes/vehiculos.ts`: la ruta de la empresa pasa a usar el servicio y, dentro de «Entrar como un usuario», pide el permiso con la función que entrega el frente de roles (D11).
- `apps/web/src/routes/vehiculo-historial.tsx` y su test: la frase para el 403 de D11.
- `apps/api/src/routes/admin-flota-plataforma.ts` y su test: la ruta nueva.
- `apps/api/test/integration/flota-plataforma.integration.test.ts`: el caso contra Postgres.
- `apps/api/src/jobs/merge-duplicate-users.ts`: la tabla nueva en su lista de referencias a `usuarios`.
- `apps/api/src/db/schema.ts` y una migración nueva en `apps/api/drizzle/` (SQL a mano y su entrada en `meta/_journal.json`; el número se fija al poner la rama al día).
- Entrega 4: una ruta `admin-descargas-recorrido.ts` y una página `platform-admin-descargas-recorrido.tsx`, con sus tests, su registro en `server.ts` y `router.tsx` y su entrada en el panel. Nombres por confirmar al implementar.
- `apps/web/src/lib/informe-recorrido.ts` (nuevo): el tope de 7 días, sus frases y la descarga, que hoy están en `vehiculo-historial.tsx`.
- `apps/web/src/routes/vehiculo-historial.tsx`: pasa a usar ese módulo.
- `apps/web/src/components/admin/FlotaPlataforma.tsx` y `FlotaPlataforma.test.tsx` (nuevo): el bloque «Recorrido» de la ficha.
- `.specs/informe-recorrido-descargable/estado.md` y la fila de `docs/handoff/CURRENT.md`.

`FlotaPlataforma.tsx` y `admin-flota-plataforma.ts` son de `.specs/flota-plataforma`, que no tiene un frente activo en `docs/handoff/CURRENT.md`.

### Cambios al implementar la entrega 3 (2026-12-18)

1. **Orden de la fila y el PDF.** El api arma el PDF, guarda la fila y recién entonces responde. Si la fila no se puede guardar, responde 500 y no entrega el PDF. Así una falla al armar el PDF no deja una descarga que no ocurrió.
2. **Dentro de «Entrar como un usuario» no queda fila.** La tabla guarda solo las descargas del panel (ver «Fuera de alcance»). La descarga hecha en esa sesión queda en el log del api, con el id de quien entró.
3. **Frase sin permiso.** «Tu rol no permite descargar el informe de recorrido.», en el bloque de la ficha y en la pantalla «Recorrido» dentro de «Entrar como un usuario». Propuesta por el agente; por confirmar con el PO.
4. **La web decide el botón por el rol.** El bloque muestra el botón si `GET /me` trae `rol_personal_booster: 'administrador'`, que es el único rol con el permiso. El api es quien decide: si la tabla de permisos cambia, la web se ajusta con ella.
5. **Lista de la ficha.** Las 10 descargas más recientes del camión, con el nombre de quien descargó, la fecha y el rango.

### Revisión independiente de la entrega 3 (2026-12-18)

Un subagente que no escribió el código la revisó contra esta spec. Sin hallazgos bloqueantes.

Corregido:

- La lista de descargas de un camión no tenía span, métrica ni línea de log. Ahora los tiene, con el correo de quien consulta.
- En la ruta del panel, la query se validaba antes que el acceso: con las fechas mal escritas, quien no tenía el permiso recibía 400 y no su 401 o 403. Ahora el acceso se decide primero.
- La web comparaba el rol con su nombre. Ahora usa la tabla de permisos de `@booster-ai/shared-schemas`, la misma del api. Mientras no se sabe el rol, el bloque no muestra ni el botón ni la frase.
- Faltaba comprobar la etiqueta `origen` de la métrica en la ruta de la empresa y el resultado `permiso_requerido`.
- `apps/api/src/jobs/merge-duplicate-users.ts` no conocía la tabla nueva: fusionar una cuenta con descargas habría fallado al borrarla.

Respondido sin cambio:

- La ruta de la empresa sigue validando la query antes de mirar la sesión, como desde la entrega 1.
- Dentro de «Entrar como un usuario», la pantalla «Recorrido» sigue mostrando el mapa del camión a todo el personal. D11 reserva la descarga, no la pantalla.
- `vehiculo_id` y `empresa_id` también llevan `ON DELETE RESTRICT`: el registro no se pierde al borrar un camión o una empresa.
- Un punto anterior a esta entrega, sobre a qué cuentas se puede entrar como un usuario, se informó al PO fuera del repo.

### Verificación en staging y en prod

- Staging: con una sesión de personal de Booster, abrir «Flota», elegir un camión, descargar el informe de un día y leer en el log la línea con el correo. Si staging no tiene telemetría (por confirmar), se siembra un día de puntos del fixture antes de la prueba.
- Prod: el PO descarga desde «Flota» el informe de JWTH77 del 2026-12-15 (6.371 puntos ese día según consulta de solo lectura). Se comprueba que el PDF trae la empresa dueña, que el log tiene la línea con su correo y que los puntos del span son los de la consulta. Con eso se cierran también los puntos de la solicitud de release del 2026-12-15 que quedaron sin comprobar.

## Fuera de alcance

- Agregar fechas a «Ver trayectos».
- Cambiar qué fechas puede consultar una empresa en «Recorrido».
- Informes de toda la flota, programados o enviados por correo.
- Mapa real o direcciones (D4 (b), no elegida).
- Nombres de lugar para las detenciones.
- Hacer más visible el botón «Recorrido» en la ficha del camión.
- La pantalla «Recorrido» con mapa dentro del panel de Booster (D7 (b), no elegida).
- Los roles del personal de Booster: van en su propio frente, con su ADR y su spec.
- Registrar las descargas que hace la empresa desde «Recorrido»: la tabla guarda solo las del panel.
- Ampliar «Entrar como un usuario» a empresas que no son de prueba.

### Revisión independiente de la entrega 2 (2026-12-15)

Un subagente que no escribió el código revisó el botón. Corregido: el archivo salía sin patente si se pulsaba mientras cargaba un rango nuevo; el mapa volvía a encuadrarse al pulsar; con «Desde» igual a «Hasta» el botón quedaba activo y el api lo rechazaba; el error de una descarga seguía en pantalla al cambiar el rango; el día del nombre del archivo ahora es el de «Desde» en hora de Chile, como en el api. Se agregaron tests del borde del máximo.

Respondido sin cambio: el aviso del máximo no está enlazado al botón con `aria-describedby`.

Prueba local en el navegador (api y web de la rama, Postgres desechable con el fixture como telemetría del camión del seed): el api respondió 200 y el navegador recibió `informe-recorrido-E2EF01-2026-09-09.pdf`. Con la llave de Google Maps de ejemplo el mapa falla al redibujarse; no se pudo comprobar el mapa con una llave real.

## Verificación en staging

Con un camión de staging que tenga telemetría en el rango: abrir «Recorrido», elegir un día, descargar el informe y comparar la distancia del PDF con la de la pantalla. Si staging no tiene telemetría (por confirmar), se siembra un día de puntos del fixture antes de la prueba.
