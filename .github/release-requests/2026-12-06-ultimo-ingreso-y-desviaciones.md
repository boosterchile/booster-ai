# Release request — último ingreso en la activación, desviaciones de combustible guardadas y textos del panel de Solicitudes

**Fecha**: 2026-12-06 · America/Santiago
**Pedido**: el PO, el 2026-12-06 («pide el release del 1243»). Un release despliega la punta de `main`, así que lleva también lo que entró desde el anterior.

## Qué entra

Desde el último release (`769b8afa`, Release on request 47577839083, SUCCESS el 2026-12-06 01:54Z) hasta la punta de `main` al fusionar esta solicitud:

- #1243 (`05ce5d32`): `POST /auth/activar` escribe `ultimo_login_en` en el mismo `UPDATE` que activa la cuenta. Sin cambio de contrato.
- #1252 (`b55733e5`): entrega 2 del informe de combustible. Tabla `desviaciones_combustible`, el trabajo `analizar-combustible` guarda cada desviación, `GET /vehiculos/:id/desviaciones` y `GET /vehiculos/:id/desviaciones/:desviacionId/informe` (PDF), y en la web «Descargar informe de la desviación» y «Desviaciones anteriores».
- #1247 (`f1b3f6da`): textos del panel de Solicitudes al día con el alta.
- Documentación: #1245, #1250, #1251, #1253, #1254, #1256.

**Una migración, solo expansión**: `0104_desviaciones_combustible.sql` crea la tabla `desviaciones_combustible` y dos índices (`CREATE ... IF NOT EXISTS`), con su `down`. No toca tablas existentes. Prod pasa de 104 a 105 migraciones.

**Sin Terraform ni variables nuevas**: `git diff 769b8afa..origin/main -- infrastructure apps/api/src/config.ts` no devuelve nada.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión. Sin `runMigrations failed`; la tabla `desviaciones_combustible` existe.
- La próxima corrida de `analizar-combustible` termina sin errores y, si hay desviaciones confirmadas o sin confirmar, deja filas en `desviaciones_combustible`.
- `GET /vehiculos/:id/desviaciones` sin sesión responde 401.
- Una activación nueva (`POST /auth/activar`) deja `ultimo_login_en` con la hora de la activación.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Antes de abrirla, les pedí a las sesiones activas que no fusionen a `main` hasta que el run termine.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076).
