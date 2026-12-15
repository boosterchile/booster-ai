# Spec — Informe de recorrido descargable

**Slug:** `informe-recorrido-descargable`
**Pedido:** PO, 2026-12-15. Un cliente necesitó saber dónde estuvo un camión en una fecha pasada y a qué hora, y no pudo sacarlo de la plataforma. El informe se hizo a mano el 2026-12-14 (resumen, tramos del día, trazado y ubicación cada 15 minutos, con enlaces al mapa). El PO pidió esta spec para que la pantalla «Recorrido» lo entregue. Frente fuera de slot por pedido del PO.
**Estado:** propuesta. Espera la aceptación del PO y sus decisiones D1 a D6.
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
| Cifras | Kilómetros recorridos, tiempo en movimiento, tiempo detenido, número de detenciones, velocidad máxima, primer movimiento, último movimiento y último reporte del equipo |
| Trazado | Croquis a escala del recorrido, con cada detención numerada (D4) |
| Tramos | Una fila por tramo, en orden: «Detenido» o «En movimiento», hora de inicio y de fin, duración, kilómetros del tramo y lugar. Cada detención lleva sus coordenadas con enlace al mapa |
| Ubicación por intervalo | Una fila cada 15 minutos: hora, estado, velocidad, coordenadas con enlace al mapa. Solo si el período pedido es de 2 días o menos (D2) |
| Sin datos | Los lapsos sin reporte del equipo de más de 30 minutos, nombrados con su hora de inicio y de fin |
| Notas de lectura | Cómo se define una detención (D3), de dónde sale la distancia, la zona horaria y qué significa «sin datos» |

Un período sin ningún punto no da error: el informe sale con el encabezado y la frase «El equipo del camión no reportó en este período».

### Reglas del documento

- **Horas.** De Chile continental, y el documento lo dice.
- **Distancia.** La misma que muestra la pantalla «Recorrido» para ese rango: sale de la misma función.
- **Lugares.** Coordenadas con enlace al mapa. Si la empresa tiene sucursales o zonas guardadas cerca de una detención, se usa ese nombre (D4). El informe no inventa nombres de lugar.
- **Lenguaje.** «El equipo del camión»; nunca «Teltonika», «IO» ni «CAN» fuera de las notas de lectura.
- **Mismos datos que la pantalla.** El informe lee la telemetría del camión en el rango pedido, con la misma consulta que la pantalla. No guarda nada.

## Cómo se calcula

1. **Lectura.** `cargarTrazaPoints` (`apps/api/src/services/obtener-traza-vehiculo.ts`) ya entrega los puntos del rango en orden, sin los que no tienen posición válida. El informe usa los puntos completos, no la traza reducida de la pantalla.
2. **Tramos.** Una función pura recibe los puntos y devuelve los tramos. Una detención es una permanencia dentro de un radio durante un mínimo de tiempo (D3). Dos detenciones separadas por una maniobra corta en el mismo lugar se unen en una. Lo que queda entre detenciones es un tramo en movimiento.
3. **Sin datos.** Un salto de más de 30 minutos entre dos puntos seguidos es un lapso sin datos. No se cuenta como detención ni como movimiento.
4. **PDF.** Con `pdf-lib`, que ya usan `packages/fuel-report` y `packages/certificate-generator`. La base común de PDF de `packages/fuel-report` se reutiliza; no se copia.

Antes de escribir la función de tramos se revisa si `packages/fuel-deviation` ya tiene una definición de detención que sirva. Al escribir esta spec no se abrió ese paquete: queda por confirmar en la entrega 1.

## Contratos nuevos (decide el PO)

- `GET /vehiculos/:id/informe-recorrido?desde=<ISO>&hasta=<ISO>` → PDF. Mismo acceso que `GET /vehiculos/:id/traza` (D5). `desde` y `hasta` con Zod; `hasta` posterior a `desde`; rango máximo según D2. Fuera de rango responde 400 con un código que la pantalla traduce a una frase.
- Pantalla «Recorrido»: botón «Descargar informe» junto a las fechas. Mientras se prepara dice «Preparando el informe…». Si el rango supera el máximo, el botón queda desactivado y una frase al lado dice por qué.
- Span `vehiculos.informe_recorrido`, métrica `informes_recorrido_descargados_total` y Zod en la entrada.
- Sin migración y sin tablas nuevas.

## Decisiones del PO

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
  - (a) Croquis a escala y coordenadas con enlace al mapa; nombre solo cuando hay una sucursal o zona guardada cerca. **Recomendada:** sin costo ni dependencia nueva. Es la misma opción aceptada en D4 de `informe-combustible-descargable`.
  - (b) Mapa real y dirección aproximada (Maps Static API y Geocoding API). Se lee mejor. Pide habilitar las dos API, una clave de servidor y Terraform, y tiene costo por informe.
- **D5. Quién puede descargarlo.**
  - (a) Quien puede abrir la pantalla «Recorrido» del camión. **Recomendada.**
  - (b) Solo el dueño y el admin de la empresa.
- **D6. Alcance en el tiempo.** El informe cubre las mismas fechas que la pantalla «Recorrido» permite consultar para ese camión. **Recomendada:** que el informe no difiera de la pantalla. Cualquier cambio a qué fechas puede consultar una empresa se trata en una spec aparte, para la pantalla y el informe a la vez.

## Entregas (un PR cada una)

1. **Modelo y PDF.** Función pura de tramos con sus tests, armado del PDF, la ruta `GET /vehiculos/:id/informe-recorrido` con su span y su métrica.
2. **Botón en «Recorrido».** El botón, sus estados y sus mensajes de error.

## Criterios de aceptación

El fixture de los criterios 1 y 2 es el día 2026-09-09 (hora de Chile) del camión del informe hecho a mano. Las cifras de referencia son las de ese informe, calculadas fuera del repo con la regla (a) de D3. El fixture se exporta de prod en solo lectura y sus puntos se guardan sin patente ni empresa.

1. **Dado** el fixture, **cuando** se calculan los tramos, **entonces** salen 11 tramos (6 detenciones y 5 en movimiento), la segunda detención va de 07:15 a 08:18 y el último reporte es a las 17:07. Test: `pnpm --filter <paquete> exec vitest run src/tramos-recorrido.test.ts`.
2. **Dado** el fixture, **cuando** se arma el modelo del informe, **entonces** la distancia es 216,3 km (± 0,5) y coincide con la que devuelve `construirResumen` para los mismos puntos. Mismo archivo de test.
3. **Dado** una serie con un salto de 2 horas entre dos puntos a 40 km, **cuando** se calculan los tramos, **entonces** ese lapso aparece en «Sin datos» y no como detención ni como movimiento. Mismo archivo de test.
4. **Dado** un rango sin puntos, **cuando** se pide el informe, **entonces** responde 200 con un PDF que dice «El equipo del camión no reportó en este período». Test de la ruta en `apps/api/test/unit/vehiculos-informe-recorrido.test.ts` (nuevo, junto a `vehiculos-informe-combustible.test.ts`).
5. **Dado** un rango mayor al máximo de D2, **cuando** se pide el informe, **entonces** responde 400 y no lee la telemetría. Mismo test de ruta.
6. **Dado** un usuario sin acceso al camión, **cuando** pide el informe, **entonces** recibe la misma respuesta que en `GET /vehiculos/:id/traza`. Mismo test de ruta.
7. **Dado** el PDF del fixture, **cuando** se extrae su texto, **entonces** no contiene «Teltonika», «IO » ni «CAN» fuera de las notas, y cada detención trae un enlace al mapa con sus coordenadas. Test sobre el texto del PDF.
8. **Dado** la pantalla «Recorrido» con un rango válido, **cuando** se pulsa «Descargar informe», **entonces** se pide la ruta con ese rango y el navegador recibe el archivo; con un rango sobre el máximo el botón está desactivado y la frase lo explica. Test: `pnpm --filter @booster-ai/web exec vitest run src/routes/vehiculo-historial.test.tsx`.

## Archivos que se tocan

- `apps/api/src/routes/vehiculos.ts` y `apps/api/test/unit/vehiculos-informe-recorrido.test.ts` (nuevo): la ruta.
- `apps/api/src/services/obtener-traza-vehiculo.ts`: solo si hace falta exportar algo que hoy es interno.
- Un módulo puro para los tramos y otro para el PDF. En qué paquete viven se decide en la entrega 1, con la condición de no duplicar la base de PDF de `packages/fuel-report`.
- `apps/web/src/routes/vehiculo-historial.tsx` y su test: el botón.
- `.specs/informe-recorrido-descargable/estado.md` y la fila de `docs/handoff/CURRENT.md`.

## Fuera de alcance

- Agregar fechas a «Ver trayectos».
- Cambiar qué fechas puede consultar una empresa en «Recorrido».
- Informes de toda la flota, programados o enviados por correo.
- Mapa real o direcciones, salvo que el PO elija D4 (b).
- Hacer más visible el botón «Recorrido» en la ficha del camión.

## Verificación en staging

Con un camión de staging que tenga telemetría en el rango: abrir «Recorrido», elegir un día, descargar el informe y comparar la distancia del PDF con la de la pantalla. Si staging no tiene telemetría (por confirmar), se siembra un día de puntos del fixture antes de la prueba.
