# Cambio de cuenta en un mismo navegador: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** quien entra sin pasar por «Salir» no hereda la empresa activa del usuario anterior.
**Nivel:** main; desplegado en prod el 2026-12-09 (`a26c1c75`), sin ver con cuentas reales.
**Siguiente paso:** que el PO pruebe #1296 con cuentas reales.
**Te toca:** nada.

## Sin verificar

- el síntoma exacto que vio el PO, que no quedó descrito.

## Decisiones

- dos cuentas a la vez en el mismo navegador queda fuera; cambiarlo lo decide el PO.

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

#1296 en prod desde el 2026-12-09 (`a26c1c75`) (pedido del PO del 2026-12-08, `.specs/cambio-de-cuenta-mismo-navegador/`; fuera de slot). Solo web. La empresa activa se guarda una vez por navegador y no decía de quién era: quien entraba sin pasar por «Salir» (activación, «Entrar como un usuario», otra pestaña) mandaba la empresa del anterior; `/me` respondía igual y el resto del API daba 403 `empresa_forbidden`. Ahora se guarda con el `uid` de quien la eligió (`booster.activeEmpresaUid`), se borra al cambiar de usuario, `/me` la borra si no está entre las membresías activas, y las demás pestañas siguen el cambio de empresa y vuelven al Inicio. Probado en Chromium con dos pestañas (`e2e-conductor/cambio-de-cuenta.spec.ts`). **Sin comprobar**: el síntoma exacto que vio el PO, que no quedó descrito. **Fuera**: dos cuentas a la vez en el mismo navegador (la sesión de Firebase es una por perfil; cambiarlo lo decide el PO).
