# Release request — el análisis de combustible lee un día de contexto antes de la ventana

**Fecha**: 2026-12-09 · America/Santiago
**Pedido**: el PO, el 2026-12-09 («Sí, prepárala»). Esta solicitud queda preparada; la fusiona el agente cuando el PO lo pida.

## Qué entra

Desde el último release (`529979e6`, Release on request 48409229154, SUCCESS el 2026-12-09 19:12) hasta la punta de `main` al fusionar esta solicitud:

- #1306 (`8657c77f`) y #1307 (`42e93298`): api y paquetes (`.specs/desviaciones-borde-ventana`, aceptada por el PO el 2026-12-09). El trabajo `analisis-combustible` lee la serie y las cargas registradas desde 24 h antes de la ventana de 30 días y las usa solo como contexto: no informa ni guarda ninguna detención que empiece antes de la ventana. Deja de nacer la desviación «sin confirmar / sin datos» que aparecía cuando el borde de la ventana cortaba la carga anterior a una detención. El método pasa a la versión 11.
- Documentación: la spec #1305, el handoff #1304 y, si se fusiona antes, el #1308.

**Sin migraciones, Terraform ni variables nuevas**: `git diff 529979e6..origin/main -- infrastructure apps/api/src/config.ts apps/api/drizzle` no devuelve nada.

Sin cambios de API pública ni de UI. Lo que ve el cliente sigue siendo de 30 días.

## Qué cambia al desplegar

- Los análisis guardados con la versión 10 cuentan como ausentes hasta la corrida siguiente del trabajo (minuto 7 de cada hora). Entre el despliegue y esa corrida, Booster Fleet y el panel muestran los camiones sin análisis.
- Una carga registrada antes de la ventana calibra, pero deja de listarse entre las cargas del análisis.
- La calibración y el umbral de cada camión se calculan con un día más de datos: una detención con la baja justo en el umbral puede cambiar de trato en la primera corrida.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200.
- Ningún ERROR nuevo en el api.
- La primera corrida de `analisis-combustible` sobre la revisión nueva: 200, 11 analizados, 0 fallidos, y los 11 análisis guardados con la versión 11.
- Qué marcó esa corrida en `desviaciones_combustible`: cada fila retirada o nueva se revisa una por una contra la corrida anterior.
- Siete días después (SC5 de la spec): ninguna fila nueva con motivo «sin datos», sin nivel previo y con inicio a menos de 8 h del borde de la corrida que la creó.

## Sin comprobar antes del release

- El efecto se reprodujo con la serie real de un camión (KFKW23). En LFGR63 se infiere por el motivo y las horas.
- El margen de 24 h se midió con ventanas de 14 días de ese camión, sin cargas registradas.
- El tiempo de la corrida con un día más de telemetría por camión no se midió en prod; en local el análisis de un camión pasa de 25 a 27 ms. La corrida actual tarda 14 s.

## Si hay que deshacer

No hay migraciones. Volver al release anterior (`529979e6`) repone el método de la versión 10: los análisis de la 11 contarían como ausentes hasta la corrida siguiente. Las filas que la versión 11 haya marcado o guardado en `desviaciones_combustible` quedan como estén.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Al preparar esta solicitud están abiertos #1308 (handoff, de esta sesión, en fusión automática) y #1294 (spec de otra sesión): lo que se fusione antes que esta solicitud entra en el release; lo que se fusione después y antes de la aprobación lo anula.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076).
