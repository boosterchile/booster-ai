# Rediseño, frente 6: publicar y repetir: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** publicar una carga eligiendo lugares usados y repetir una carga anterior.
**Nivel:** main; desplegado en prod el 2026-11-30, sin ver con sesión real.
**Siguiente paso:** ver la pantalla con sesión real y sugerencias de Google.
**Te toca:** nada.

## Sin verificar

- la pantalla con sesión real y con sugerencias de Google.

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

En prod desde el 2026-11-30 (#1152, `.specs/frente6-publicar-repetir/`): publicar eligiendo sucursales y direcciones usadas (`GET /trip-requests-v2/lugares-usados`), «Repetir esta carga» (`?repetir=<id>`) y `?desde=<sucursal>`. E2E `publicar-y-repetir.spec.ts`. **Sin ver** con sesión real ni con sugerencias de Google.
