# Spec — Informe de combustible descargable

**Slug:** `informe-combustible-descargable`
**Pedido:** PO, 2026-12-03. Pidió un informe de un camión de un cliente de Booster Fleet que diga si hubo o no una desviación, para mostrarle al cliente cómo está diseñado, y que «en la eventualidad de que haya una desviación esta desviación pueda ser descargada como informe con un nivel de detalle que permita precisar el porqué se produce una desviación, cuándo y en qué lugar o lugares». Vio la muestra hecha a mano ese día y pidió esta spec. Frente fuera de slot por pedido del PO.
**Estado:** aceptada por el PO el 2026-12-03 («Sí, como vienen»): D1 a D5 con la opción recomendada.
**No cambia:** el método de `packages/fuel-deviation`, lo que cada pantalla dice hoy del combustible (`.specs/combustible-claro`), la huella y los certificados.
**Se apoya en:** `.specs/desviacion-combustible-confiable` (D1: el cliente ve solo lo confirmado) y `.specs/combustible-claro` (los litros del nivel salen solo de la calibración).

## Problema

1. **El cliente no tiene nada que guardar ni mostrar.** Booster Fleet le dice en pantalla si un camión tiene una desviación. No hay un documento que pueda descargar, imprimir o enviar a quien deba analizarla.
2. **Una desviación en pantalla trae cuatro datos:** fecha, hora, lugar y litros. No trae el porqué: qué hacía el camión antes y después, cuánto recorrió, si hubo una carga cerca, si el contacto estaba puesto. Con eso el cliente no puede precisar la causa.
3. **«Sin desviación» no tiene respaldo.** Cuando no hay nada, la pantalla no muestra qué se revisó. El cliente no sabe si se revisaron 5 detenciones o 70, ni qué parte del período quedó sin dato.
4. **Una desviación desaparece a los 30 días.** El análisis guardado (`analisis_combustible`) se recalcula cada hora sobre los últimos 30 días y se sobrescribe. Una desviación del día 31 ya no existe en ninguna parte, y su informe no se podría volver a descargar.

## Qué se construye

Dos documentos PDF, en tamaño carta o A4, que el api genera a partir de datos ya guardados.

### 1. Informe de combustible del período (por camión)

Cubre la ventana del análisis: los últimos 30 días. Se descarga desde la ficha del camión en Booster Fleet, haya o no desviación.

| Sección | Contenido |
|---|---|
| Encabezado | Camión, empresa, período y fecha de emisión |
| Resultado | Una de tres frases: «Sin desviación de combustible en el período», «N desviaciones de combustible por analizar» o «El equipo no envía combustible: no se pudo revisar» |
| Cifras | Kilómetros recorridos; días con lectura sobre días con reporte; detenciones evaluadas sobre detenciones detectadas; consumo (L/100 km con calibración o contador, puntos por 100 km sin calibración) |
| Gráfico | Nivel del estanque en el período, con las cargas marcadas y los tramos sin dato sombreados y nombrados |
| Cómo se decide | Tres pasos: detenciones, candidatas, balance del período. Con el umbral del camión |
| Balance | Bajas sobre el umbral sin recuperación, suma de variaciones en detenciones y el límite desde el que se informa una pérdida |
| Alcance | Lo que el equipo de ese camión permite ver y lo que no: sin contador no hay litros, bajo 15 % no se evalúa, cuántas cargas faltan para tener litros |
| Respaldo | Tabla de las detenciones en que el nivel cambió el umbral o más: fecha, hora, lugar, nivel antes y después, puntos, lectura y por qué. Las lecturas posibles: «Carga», «Sin desviación», «Subida de nivel», «No se evalúa» y «Desviación» |

Un camión que solo trae el contador del motor no tiene gráfico de nivel ni tabla de detenciones: su informe muestra el balance del mes (cargas registradas contra el motor) y lo dice.

### 2. Informe de desviación (por desviación)

Se descarga desde el bloque de la desviación en la ficha del camión y desde «Revisión de combustible» en el panel de Booster.

| Sección | Contenido |
|---|---|
| Encabezado | Camión, cuándo (fecha y hora de inicio y fin), variación y distancia recorrida en ese lapso |
| Estado | «Confirmada», «Por analizar» o «Explicada» (D2), con una frase que lo resume |
| Cuándo | Gráfico del nivel de ese día, cada 5 minutos, con la carga más cercana y las detenciones sombreadas |
| Dónde | El recorrido entre 3 horas antes y 3 horas después, con cada detención numerada (D4) |
| Qué pasó | Cronología paso a paso: hora, lugar, nivel y lo que registró el equipo en cada tramo. Incluye los cortes de contacto y el nivel antes y después de cada uno |
| Por qué | Las comprobaciones automáticas, una por fila, con su resultado y el dato que la sostiene (abajo) |
| Conclusión de Booster | Solo si Booster resolvió la desviación (D2): la causa, quién la resolvió y cuándo |
| Estados | Qué significa cada estado |

**Comprobaciones automáticas del «por qué».** Cada una sale de la evidencia guardada, sin intervención humana:

| Comprobación | Dato | Resultado |
|---|---|---|
| Consumo del motor | Kilómetros recorridos en el lapso contra el consumo del camión en el período; con contador, los litros que quemó el motor | «Lo explica» o «No lo explica» |
| Carga cercana | Una carga, detectada o registrada, dentro de la ventana de asentamiento | «Hay una carga N minutos antes: el sensor puede estar asentándose» o «Sin cargas cerca» |
| Recuperación | El nivel 10 a 30 minutos después de partir | «Se recupera» o «No se recupera» |
| Contacto | Cortes de contacto durante la detención y el nivel a cada lado | «El nivel cambia al dar contacto» o «El nivel baja con el contacto puesto» |
| Balance | Con contador y calibración: litros que faltan y su margen | Los litros, o «No se puede calcular: falta el contador o la calibración» |

El informe no concluye una causa por sí solo. Dice qué descartan los datos y qué no. La causa la escribe Booster al resolver (D2).

### Reglas de los dos documentos

- **Lenguaje.** Nunca «robo». «Desviación de combustible por analizar», siempre con fecha, hora y lugar. Junto a un consumo alto se dice que puede venir de la vía. Nunca «sensor», «Teltonika», «IO» ni «fuente CAN» fuera de la sección de alcance, donde se dice «el equipo del camión».
- **Litros.** Solo con contador del motor o con calibración por cargas registradas. Sin eso, todo va en puntos de nivel y el informe dice cuántas cargas faltan.
- **Horas.** De Chile continental, y el documento lo dice.
- **Lugares.** Coordenadas con enlace al mapa. Un lugar que se repite lleva nombre por repetición: «Base habitual» (donde más pernocta) y «Lugar A», «Lugar B». Si la empresa tiene sucursales o zonas guardadas a menos de 300 m, se usa ese nombre.
- **Mismos datos que la pantalla.** El informe se genera desde el análisis guardado. No vuelve a leer la telemetría en la solicitud: lo que dice el PDF es lo que dice Booster Fleet en ese momento.

## Datos que hacen falta

1. **Análisis versión 6.** El trabajo `/admin/jobs/analizar-combustible` ya tiene la serie del camión en memoria. Agrega a `resultado` lo que el informe del período necesita y hoy se descarta:
   - `resumen`: kilómetros, días con reporte, días con lectura, detenciones detectadas y evaluadas, tramos sin dato.
   - `movimientos`: las detenciones con cambio de nivel sobre el umbral, con su lectura y su motivo (clasificación pura en `packages/fuel-deviation`).
   - `serie_nivel`: mediana cada 30 minutos (hasta 1.440 valores).
   - `lugares`: los grupos de detenciones a menos de 400 m, con su nombre.

   Es `jsonb`: no hay migración. Unos 60 KB más por camión.
2. **Desviaciones guardadas (D3).** Tabla nueva `desviaciones_combustible`: una fila por desviación, creada por el trabajo la primera vez que la encuentra (única por camión e inicio). Guarda el estado, los datos de hoy y la **evidencia** del informe: nivel cada 5 minutos del día, recorrido de ±3 horas reducido, detenciones, cortes de contacto, cargas cercanas y el resultado de cada comprobación. La evidencia no se recalcula: el informe de una desviación es el mismo hoy y en un año. Migración de expansión.
3. **Resolución (D2).** En la misma tabla: `resuelta_en`, `resuelta_por`, `resolucion` (`confirmada` o `explicada`) y `causa` (texto). La escribe Booster desde «Revisión de combustible».

## Contratos nuevos (decide el PO)

- `GET /vehiculos/:id/informe-combustible` → PDF del período. Mismo acceso que `GET /vehiculos/:id`.
- `GET /vehiculos/:id/desviaciones` → lista de desviaciones guardadas del camión que el usuario puede ver (D1).
- `GET /vehiculos/:id/desviaciones/:desviacionId/informe` → PDF de la desviación.
- `POST /admin/plataforma/combustible/desviaciones/:desviacionId/resolucion` → resolver. Solo personal de Booster.
- Pantallas: botón «Descargar informe» en la ficha de Booster Fleet y en el bloque de la desviación; lista «Desviaciones anteriores» en la ficha; en «Revisión de combustible», descarga y resolución por desviación.
- Cada ruta con span, métrica (`informes_combustible_descargados_total`, por tipo) y Zod en la entrada. El PDF se genera con `pdf-lib`, que ya usa el repo, en un paquete puro.

## Decisiones del PO (2026-12-03)

Aceptadas las cinco con la opción recomendada: D1 (a), D2 sí, D3 sí, D4 (a) y D5 (a). Se conserva el detalle de cada alternativa.

- **D1. Qué desviaciones puede descargar el cliente.**
  - (a) Solo las confirmadas y las que Booster resolvió. Las «por analizar» las descarga solo Booster, desde el panel. **Recomendada:** mantiene D1 de `desviacion-combustible-confiable`. Un camión sin contador (JLKT54, JWTH77) no confirma por sí solo, así que su cliente recibe un informe de desviación solo después de que Booster la resuelve.
  - (b) También las «por analizar», marcadas como tales. El cliente ve más, y también ve las que resultan ser lectura del equipo: en JLKT54, el detector sin filtro dio 28 avisos en 17 días.
- **D2. Resolución por Booster.** Que Booster pueda cerrar una desviación como «Confirmada» o «Explicada» con una causa escrita, y que esa conclusión salga en el informe. **Recomendada: sí.** Sin esto el informe de un camión sin contador nunca pasa de «Por analizar», y el caso del 28 de octubre de JLKT54 (boleta de 100 L, lectura alta tras cargar) no tendría dónde quedar escrito.
- **D3. Guardar las desviaciones.** Tabla nueva con la evidencia, para que el informe siga disponible después de 30 días y no cambie. **Recomendada: sí.** La alternativa es que el informe exista solo mientras la desviación esté en la ventana.
- **D4. El «dónde».**
  - (a) Croquis a escala dibujado por el api, más coordenadas con enlace al mapa. Sin costo ni dependencia. **Recomendada para la primera entrega.**
  - (b) Imagen de mapa real (Maps Static API) y dirección aproximada (Geocoding API). Se lee mejor. Pide habilitar las dos API, una clave de servidor en Secret Manager y Terraform, y tiene costo por informe.
- **D5. Período del informe.**
  - (a) Los últimos 30 días, que es lo que el análisis guarda. **Recomendada.**
  - (b) Mes calendario cerrado. Pide guardar un análisis por camión y mes, que hoy no existe. Puede ir después, sobre la misma base.

## Entregas (un PR cada una)

1. **Informe del período.** Análisis versión 6 (`resumen`, `movimientos`, `serie_nivel`, `lugares`), clasificación de movimientos en `packages/fuel-deviation`, paquete puro del PDF, `GET /vehiculos/:id/informe-combustible` y el botón en la ficha. Sin migración.
2. **Desviaciones guardadas e informe de desviación.** Migración de expansión, evidencia escrita por el trabajo, comprobaciones del «por qué», los dos `GET` de desviaciones, el PDF, el botón en el bloque de la desviación y «Desviaciones anteriores». Con D3 aceptada, el informe sale de la desviación guardada.
3. **Resolución.** La ruta de resolución, su formulario en «Revisión de combustible» y la sección «Conclusión de Booster» en el informe.

## Criterios de éxito

1. Con la serie de JLKT54 del 3 de noviembre al 3 de diciembre de 2026 como fixture, el informe del período dice «Sin desviación de combustible en el período», 74 detenciones evaluadas de 106 y 13 movimientos de 5 puntos o más: 2 «Carga», 6 «Subida de nivel», 4 «No se evalúa» y 1 «Sin desviación». Son las cifras de la muestra del 2026-12-03.
2. Ese mismo informe no contiene ninguna cifra en litros: el camión no trae contador ni tiene cargas registradas. Lo prueba un test sobre el texto del PDF.
3. Con una serie con contador y una baja confirmada, el informe del período dice «1 desviación de combustible por analizar» y el de la desviación trae fecha, hora de inicio y fin, coordenadas, litros con su margen y las cinco comprobaciones con su resultado.
4. El texto de los dos PDF no contiene «robo», «Teltonika», «IO 8» ni «fuente CAN». Lo prueba un test.
5. El informe de una desviación guardada es idéntico byte a byte, salvo la fecha de emisión, antes y después de que la desviación salga de la ventana de 30 días.
6. Un usuario de otra empresa recibe 404 en las tres rutas `GET`. Un usuario de la empresa recibe 404 en el informe de una desviación «por analizar» sin resolver.
7. Generar un informe no lee `telemetria_puntos`. Lo prueba un test que falla si la ruta consulta esa tabla.
8. El trabajo con el análisis versión 6 corre sobre los 11 camiones de prod sin superar el tope de memoria del api: medido en local con `--max-old-space-size=512` antes de desplegar.
9. `pnpm run ci` en verde en cada entrega.

## Fuera de alcance

- Enviar el informe por correo o WhatsApp, o programarlo. Primero se descarga.
- Un informe de toda la flota en un solo documento.
- Cambiar los umbrales o el método de detección.
- Nombres de calles y mapa real (D4).
- Mes calendario (D5).
- La muestra del 2026-12-03 no se versiona: tiene datos de un cliente y el repo es público.
