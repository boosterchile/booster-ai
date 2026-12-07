# Release request — informe de combustible: desviaciones guardadas y resolución por Booster; último ingreso en la activación

**Fecha**: 2026-12-06 · America/Santiago
**Pedido**: el PO, el 2026-12-06 («prepara la solicitud de release con las entregas 2 y 3» y «fusiona la solicitud de release cuando esté lista»). Es la única solicitud: la #1257, que no llevaba la entrega 3, se cerró sin fusionar por decisión del PO.

## Qué entra

Desde el último release (`769b8afa`, Release on request 47577839083, SUCCESS el 2026-12-06 01:54Z) hasta la punta de `main` al fusionar esta solicitud:

- #1252 (`b55733e5`): entrega 2 del informe de combustible. Tabla `desviaciones_combustible`; el trabajo `analizar-combustible` guarda cada desviación con la evidencia de su día; `GET /vehiculos/:id/desviaciones` y `GET /vehiculos/:id/desviaciones/:desviacionId/informe` (PDF); en la web, «Descargar informe de la desviación» y «Desviaciones anteriores».
- #1255 (`dc0d76a1`): entrega 3. `POST /admin/plataforma/combustible/desviaciones/:desviacionId/resolucion`, `GET /admin/plataforma/combustible/desviaciones` y `GET /admin/plataforma/combustible/desviaciones/:desviacionId/informe` (solo personal de Booster); sección «Conclusión de Booster» en el PDF; «Desviaciones guardadas» con descarga y resolución en «Revisión de combustible».
- #1243 (`05ce5d32`): `POST /auth/activar` escribe `ultimo_login_en` en el mismo `UPDATE` que activa la cuenta. Sin cambio de contrato.
- #1247 (`f1b3f6da`): textos del panel de Solicitudes al día con el alta.
- Documentación: #1245, #1250, #1251, #1253, #1254, #1256 y la nota de handoff de este PR.

**Una migración, solo expansión**: `0104_desviaciones_combustible.sql` crea la tabla `desviaciones_combustible` y sus índices, con su `down`. No toca tablas existentes. Prod pasa de 104 a 105 migraciones.

**Sin Terraform ni variables nuevas**: `git diff 769b8afa..origin/main -- infrastructure apps/api/src/config.ts` no devuelve nada.

**Memoria del trabajo** (criterio 8 de `.specs/informe-combustible-descargable`): medido en local el 2026-12-06 con `--max-old-space-size=512`, leyendo prod en solo lectura y sin escribir. Los 11 camiones sin fallos, 111 MB de pico de heap.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión. Sin `runMigrations failed`; la tabla `desviaciones_combustible` existe.
- La corrida siguiente de `analizar-combustible` (cada hora) termina sin errores y deja filas en `desviaciones_combustible`. La medición local encontró 10 desviaciones para guardar.
- `GET /vehiculos/:id/desviaciones` sin sesión responde 401. `GET /admin/plataforma/combustible/desviaciones` sin sesión de personal de Booster responde 401 o 403.
- «Revisión de combustible» muestra «Desviaciones guardadas» en el detalle de un camión, y un informe se descarga.
- Una activación nueva (`POST /auth/activar`) deja `ultimo_login_en` con la hora de la activación.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. La otra sesión activa confirmó que no fusiona nada a `main` hasta que el run termine.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076).
