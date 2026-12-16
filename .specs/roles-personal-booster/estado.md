# Roles del personal de Booster: estado

Actualizado: 2026-12-16

**Objetivo:** que el personal de Booster tenga roles, para reservar acciones del panel a un rol.
**Nivel:** spec aceptada y ADR-102 escritos, sin código. PR #1352.
**Lo espera:** la entrega 3 de `.specs/informe-recorrido-descargable` (D8).
**Siguiente paso:** entrega 1 (regla, guard, migración y `GET /me`), con TDD y rojo exhibido.
**Te toca (PO):** tu visto en el PR #1352 (trae un archivo protegido) y, después, en el de la entrega 1 (migración).

## Decisiones (PO, chat del 2026-12-16: «Sí, las seis (a)»)

- D1: roles Administrador y Operaciones. Solo el Administrador gestiona al personal y descarga el informe
  de recorrido. «Entrar como un usuario» sigue abierto a todo el personal.
- D2: asigna roles el Administrador, en «Personal de Booster». El panel no queda sin Administrador.
- D3: toda cuenta marcada queda como Administrador; la lista de respaldo es siempre Administrador.
  Un alta sin rol queda como Operaciones.
- D4: columna `usuarios.rol_personal_booster`; migración `expand` que escribe el rol de las cuentas marcadas.
- D5: opción `permiso` en `requirePlatformAdmin` (403 `permiso_requerido`); `GET /me` expone el rol.
- D6: ADR-102 en `docs/adr/` (archivo protegido), escrito con permiso del PO.
- D7 (a), aceptada en la sesión del informe de recorrido y sumada al ADR-102 (punto 11): dentro de «Entrar como un usuario», una acción
  reservada pide el permiso a quien entró. El cambio va en la entrega 3 del informe de recorrido.

## Hecho

- Spec con problema, contratos, 15 criterios con su test, entregas, archivos y verificación en staging.
- ADR-102: roles, permisos en un módulo, guard único, lista de respaldo siempre Administrador.
- Consulta de solo lectura en prod (2026-12-16): las cuentas marcadas están en estado `activo`.
- Revisión independiente (2026-12-16): 15 hallazgos; 14 corregidos en la spec y el ADR, 1 fue D7.

## Sin verificar

- Cuántos correos tiene la lista de respaldo en prod y en staging.
- Con qué acceso de solo lectura se consulta la base de staging.
- Si el campo nuevo de `GET /me` se declara en `domain/user.ts` o en el tipo de `use-me.ts`.

## Fuera de alcance

- La descarga del informe de recorrido (entrega 3 de su spec), un rol de solo lectura, reservar
  «Entrar como un usuario» a un rol y la restricción en la base que ata la marca al rol.
