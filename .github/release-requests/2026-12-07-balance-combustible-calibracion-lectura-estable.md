# Release request — balance del combustible: calibración comprobada, lectura estable más cercana y subidas que se sostienen

**Fecha**: 2026-12-07 · America/Santiago
**Pedido**: el PO, el 2026-12-07 («prepara la solicitud de release con #1269 y #1270», y después «cuando entre #1274, fusiona la solicitud con el CI en verde»).

## Qué entra

Desde el último release (`17ab6f81`, Release on request 47805463489, SUCCESS el 2026-12-07 08:42) hasta la punta de `main` al fusionar esta solicitud:

- #1269 (`b21982ea`): entrega G de `.specs/metodo-combustible-cobertura`. El balance confirma una desviación solo si los litros por punto del camión están comprobados; sin comprobar, la detención queda «por analizar» con el motivo `calibracion_sin_comprobar`. El análisis guardado pasa a la versión 7 y suma `calibracion.comprobada` y `calibracion.litros_por_punto_marcha`. «Revisión de combustible» muestra el motivo nuevo y el aviso en la fila del camión; el informe de la desviación tiene texto propio para ese motivo. El cliente sigue viendo solo lo confirmado.
- #1270 (`3b47bd7b`): entrega 1 de la misma spec. A cada lado de la detención el balance toma la lectura estable más cercana, hasta 6 horas, en vez de una franja fija. Una subida de 8 puntos o más con una referencia fuera de la franja se trata como carga no vista y deja la detención «por analizar». El análisis pasa a la versión 8 y el detalle de la desviación suma `nivel_antes_en` y `nivel_despues_en` (nulos en las guardadas antes); el informe dice la hora real de cada lectura. El PR declara que los criterios 1 y 2 de la spec mejoran sin llegar a la meta.
- #1274 (`506472e0`): entrega 2 de la misma spec. Con contador del motor y calibración, una subida de 8 a 15 puntos cuenta como carga solo si entre una y dos horas después el nivel conserva al menos la mitad; 15 puntos o más, sin lecturas una hora después o con una carga registrada a ±6 horas, sigue siendo carga. La subida que no se sostiene deja fuera las detenciones que le siguen, como tras una carga. Incluye la corrección de la guarda de calibración que pidió el PO. El análisis pasa a la versión 9; en el informe del período la subida sigue saliendo como «subida de nivel».
- #1271 (`89f72ed4`): handoff del release anterior y un límite de tiempo propio para una prueba de `packages/fuel-deviation`. No cambia lo que corre en los servicios.
- Documentación: #1272, #1273 y #1275.

**Sin migraciones, Terraform ni variables nuevas**: `git diff 17ab6f81..origin/main -- infrastructure apps/api/src/config.ts apps/api/drizzle` no devuelve nada. Las columnas nuevas viven dentro del JSON del análisis guardado.

**Memoria del trabajo `analizar-combustible`**: no se midió para esta entrega. La búsqueda de la lectura estable recorre hasta 6 horas a cada lado de cada detención y la calibración se calcula dos veces por análisis; la medición anterior (2026-12-06, con `--max-old-space-size=512`) dio 111 MB de pico con el método de franja fija.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión.
- La corrida siguiente de `analizar-combustible` (cada hora) termina sin errores ni reinicios por memoria, y deja los análisis en la versión 9.
- Ninguna desviación ya resuelta por Booster cambia de estado; las guardadas antes siguen descargando su informe, con las horas de lectura vacías.
- «Revisión de combustible» muestra el aviso de calibración sin comprobar en los camiones donde corresponde.
- El cliente no ve desviaciones nuevas que no estén confirmadas.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. A las otras sesiones activas se les pidió no fusionar nada a `main` hasta que el run termine.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076).
