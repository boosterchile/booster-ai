# Roles del personal de Booster: estado

Actualizado: 2026-12-16

**Objetivo:** que el personal de Booster tenga roles, para reservar acciones del panel a un rol.
**Nivel:** spec en borrador, sin código. PR en borrador.
**Lo espera:** la entrega 3 de `.specs/informe-recorrido-descargable` (D8).
**Siguiente paso:** con D1 a D6 decididas, borrador del ADR (si D6) y entrega 1: regla, guard, migración y `GET /me`.
**Te toca (PO):** decidir D1 a D6 de la spec. Recomendadas: (a) en las seis.

## Decisiones abiertas

- D1: qué roles hay. Recomendada: Administrador y Operaciones; solo el Administrador gestiona al personal
  y descarga el informe de recorrido.
- D2: quién asigna roles. Recomendada: el Administrador, en «Personal de Booster».
- D3: rol de las cuentas de hoy. Recomendada: Administrador a toda cuenta marcada y a la lista de respaldo.
- D4: cómo se guarda. Recomendada: columna `usuarios.rol_personal_booster`; migración `expand` que escribe
  el rol de las cuentas marcadas (pide el visto del PO en el PR del código).
- D5: cómo se pide un permiso. Recomendada: opción `permiso` en `requirePlatformAdmin`; `GET /me` expone el rol.
- D6: permiso para escribir el ADR 102 en `docs/adr/` (archivo protegido).

## Hecho

- Spec con problema, contratos, 15 criterios con su test, entregas, archivos y verificación en staging.
- Consulta de solo lectura en prod (2026-12-16): 1 cuenta marcada, en estado `activo`.

## Sin verificar

- Cuántos correos tiene la lista de respaldo en prod y en staging.
- Con qué acceso de solo lectura se consulta la base de staging.
- Si el campo nuevo de `GET /me` se declara en `domain/user.ts` o en el tipo de `use-me.ts`.

## Fuera de alcance

- La descarga del informe de recorrido (entrega 3 de su spec), un rol de solo lectura, reservar
  «Entrar como un usuario» a un rol y la restricción en la base que ata la marca al rol.
