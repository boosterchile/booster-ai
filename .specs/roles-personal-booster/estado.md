# Roles del personal de Booster: estado

Actualizado: 2026-12-17

**Objetivo:** que el personal de Booster tenga roles, para reservar acciones del panel a un rol.
**Nivel:** entrega 1 en PR (código): módulo de permisos, `rolPersonalDe`, opción `permiso` del guard,
migración 0105, rol en los cinco lugares que marcan y `GET /me`. Spec y ADR-102 en main (#1352).
**Lo espera:** la entrega 3 de `.specs/informe-recorrido-descargable` (D8).
**Siguiente paso:** entrega 2 (gestión de roles: `gestionar_personal`, cambio de rol y pantalla).
**Te toca (PO):** tu visto en el PR de la entrega 1: la migración 0105 escribe `administrador` en las
cuentas marcadas. Y el permiso para actualizar «Estado de la implementación» del ADR-102.

## Decisiones (PO, chat del 2026-12-16: «Sí, las seis (a)»)

- D1: roles Administrador y Operaciones. Solo el Administrador gestiona al personal y descarga el informe.
- D2: asigna roles el Administrador, en «Personal de Booster». El panel no queda sin Administrador.
- D3: cuenta marcada y lista de respaldo, Administrador. Un alta sin rol queda como Operaciones.
- D4: columna `usuarios.rol_personal_booster`; migración `expand` que escribe el rol de las cuentas marcadas.
- D5: opción `permiso` en `requirePlatformAdmin` (403 `permiso_requerido`); `GET /me` expone el rol.
- D6: ADR-102 en `docs/adr/` (archivo protegido), escrito con permiso del PO.
- D7 (a), ADR-102 punto 11: en «Entrar como un usuario», una acción reservada pide el permiso a quien
  entró. El cambio va en la entrega 3 del informe de recorrido.

## Hecho

- Spec con problema, contratos, 15 criterios con su test, entregas, archivos y verificación en staging.
- ADR-102: roles, permisos en un módulo, guard único, lista de respaldo siempre Administrador.
- Revisión independiente (2026-12-16): 15 hallazgos; 14 corregidos en la spec y el ADR, 1 fue D7.
- Entrega 1: `cuentaTienePermiso` (para D7), el campo `rol_personal_booster` en las tres respuestas
  con `user`, y «Quitar acceso» ya borra el rol (adelantado de la entrega 2 para no dejar roles sueltos).

## Sin verificar

- Cuántos correos tiene la lista de respaldo en prod y staging; el acceso de lectura a la base de staging.
- Entre la entrega 1 y la 2 un alta queda como Operaciones y el panel no cambia roles todavía.

## Fuera de alcance

- La descarga del informe de recorrido (entrega 3 de su spec), un rol de solo lectura, reservar
  «Entrar como un usuario» a un rol y la restricción en la base que ata la marca al rol.
