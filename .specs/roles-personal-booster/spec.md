# Spec — Roles del personal de Booster

**Estado:** aceptada por el PO en el chat del 2026-12-16: D1 a D6 en la opción (a) («Sí, las seis (a)»). D7, que salió de la revisión independiente, la aceptó en (a) el mismo día, en el chat de la sesión del informe de recorrido («Acepto D7 como viene, que la descarga pida el permiso»). Sin código.
**ADR:** [ADR-102](../../docs/adr/102-roles-del-personal-de-booster.md). `docs/adr/` es un archivo protegido: se escribió con el permiso del PO en el chat (D6).
**Lo pide:** `.specs/informe-recorrido-descargable`, decisión D8 del 2026-12-16 (escrita en el PR #1350 de esa spec; todavía no está en main): solo un rol del personal descarga el informe de recorrido de un camión de un cliente. Su entrega 3 espera a que este frente esté en main.
**Se apoya en:** `.specs/acceso-panel-plataforma` (regla única de acceso y «Quitar acceso»), `.specs/alta-personal-booster` y `.specs/confirmar-acceso-booster` (alta del personal), `.specs/mfa-admin-plataforma` (segundo factor en el mismo guard), ADR-028 (el «Admin Booster» es la cuenta con `es_admin_plataforma = true`) y ADR-093 (el personal entra con correo y clave).
**No cambia:** quién entra al panel, cómo se da de alta y de baja al personal, el segundo factor, «Entrar como un usuario» y lo que cada pantalla del panel muestra hoy a quien ya entra.

## Problema

1. **El panel es todo o nada.** Una cuenta entra al panel o no entra. La regla está en `apps/api/src/auth/acceso-plataforma.ts` (`tieneAccesoPlataforma`): cuenta con `es_admin_plataforma = true` y estado `activo`, o correo en la lista de respaldo `BOOSTER_PLATFORM_ADMIN_EMAILS`. La aplica `requirePlatformAdmin` (`apps/api/src/middleware/require-platform-admin.ts`), que usan 21 archivos de `apps/api/src/routes/` (`grep -rlE "requirePlatformAdmin\(" apps/api/src/routes`, sin los tests). `GET /me` la expone a la web como `is_platform_admin`.
2. **No hay cómo reservar una acción a parte del personal.** `.specs/acceso-panel-plataforma` dejó fuera de alcance los «roles de staff acotados». El PO decidió el 2026-12-16 que descargar el recorrido de un camión de un cliente sea de un solo rol, y eligió roles frente a un permiso por persona o una lista de correos.
3. **Quien gestiona al personal es cualquiera que entra.** Dar de alta, quitar el acceso y reemitir códigos en «Personal de Booster» (`apps/api/src/routes/admin-personal-booster.ts`) lo puede hacer toda cuenta con acceso al panel. Con roles, quien asigna roles tiene que ser un rol.

## Qué se construye

- **Roles.** Cada persona del personal tiene un rol (D1). El rol no decide si entra al panel: eso sigue siendo la marca y el estado, o la lista de respaldo.
- **Permisos.** Un catálogo corto de permisos con nombre. Cada rol tiene un conjunto fijo de permisos, escrito en un solo módulo del código. Una ruta pide un permiso por su nombre; nunca pregunta por un rol.
- **Pantalla.** «Personal de Booster» muestra el rol de cada persona, lo pide al dar de alta y permite cambiarlo (D2).
- **Despliegue sin pérdida.** Las cuentas que hoy son personal y los correos de la lista de respaldo reciben un rol que conserva todo lo que hoy pueden hacer (D3).

Lo que este frente entrega a la entrega 3 del informe de recorrido: el permiso `descargar_informe_recorrido`, la forma de pedirlo en una ruta y el dato en `GET /me` para que la ficha del camión decida si muestra el botón o la frase. La ruta de descarga y su bloque en «Flota» son de esa spec, no de esta.

## Decisiones del PO

El PO eligió la opción (a) en las seis el 2026-12-16. Las alternativas quedan escritas como registro de lo descartado. D7 se agregó después y el PO eligió (a) el mismo día.

### D1. Qué roles hay y qué puede cada uno

- **(a) Dos roles: Administrador y Operaciones. Elegida.**

  | Permiso | Qué permite | Administrador | Operaciones |
  |---|---|---|---|
  | (entrar al panel) | Todo lo que el panel hace hoy y no está en las filas de abajo | sí | sí |
  | `gestionar_personal` | Dar de alta, invitar, reemitir códigos, quitar el acceso y cambiar roles en «Personal de Booster» | sí | no |
  | `descargar_informe_recorrido` | Descargar el informe de recorrido de un camión de un cliente (entrega 3 del informe) | sí | no |

  Operaciones conserva el resto del panel tal como está, incluida la lista de «Personal de Booster» en solo lectura y la lista de descargas de recorrido (confirma el punto «por confirmar» de la entrega 3). Motivo: es el mínimo que cumple D8, y un permiso nuevo o un rol nuevo se agregan después con una línea en el módulo de permisos y, para un rol, un valor más en la base.
- **(b) Tres roles: Administrador, Operaciones y Consulta.** Consulta solo lee. Pide clasificar como lectura o escritura cada ruta de los 21 archivos del panel y probar cada una; es un frente varias veces mayor y nadie lo pidió.
- **(c) Dos roles, y Operaciones también descarga el recorrido.** Solo `gestionar_personal` sería exclusivo del Administrador. No cumple D8: descargaría todo el que entra al panel.

Con (a) queda una pregunta dentro de D1: **¿«Entrar como un usuario» sigue abierto a todo el personal?** Decidido con (a): sí, sin cambio en este frente; reservarlo al Administrador es un permiso más (`entrar_como_usuario`) y se puede pedir aparte.

### D2. Quién asigna y quita roles, y desde qué pantalla

- **(a) Solo el Administrador, desde «Personal de Booster». Elegida.** La lista gana la columna «Rol». El alta y la invitación piden el rol. Cada fila tiene «Cambiar rol», con confirmación. Dos reglas, iguales a las de «Quitar acceso»: el rol de un correo de la lista de respaldo no se cambia desde el panel (D3), y el panel no puede quedar sin ningún Administrador. Cada cambio deja el evento de auditoría `personal_booster.rol_cambiado` (qué admin, a quién por `user_id`, rol anterior y nuevo) y manda el correo de aviso a la lista de respaldo, como hoy el alta y la baja. Los correos de la lista cuentan como Administradores, igual que hoy cuentan para «Quitar acceso»: mientras la lista tenga un correo, el rechazo por último Administrador no llega a ocurrir.
- **(b) Solo desde Terraform**, con una lista de correos por rol. Es la «lista de correos» que el PO descartó en D8, y devuelve un `terraform apply` por persona.
- **(c) Cualquier persona del personal.** El rol no restringiría nada: quien no lo tiene se lo asigna.

### D3. Qué rol reciben las cuentas de hoy

- **(a) Toda cuenta marcada hoy queda como Administrador; un correo de la lista de respaldo es siempre Administrador. Elegida.** Nadie pierde nada al desplegar. Las cuentas marcadas de prod están todas en estado `activo` (`SELECT estado, count(*) FROM usuarios WHERE es_admin_plataforma GROUP BY 1`, solo lectura, 2026-12-16). La lista de respaldo es el acceso del primer admin: si su rol se pudiera bajar desde el panel, el respaldo dejaría de servir.
- **(b) Todas quedan como Operaciones salvo la del PO.** Obliga a nombrar una cuenta dentro de la migración.

Para las altas nuevas: **el formulario pide el rol y no trae uno elegido. Elegida con (a).** Si la petición llega sin rol (la web anterior, durante el despliegue), el api asigna Operaciones, el rol con menos permisos. Alternativa: que Operaciones venga elegido en el formulario.

### D4. Cómo se guarda

- **(a) Una columna en `usuarios`. Elegida.** `rol_personal_booster`, de un tipo enumerado nuevo `rol_personal_booster` (`administrador`, `operaciones`), que admite NULL. NULL en toda cuenta que no es del personal. `es_admin_plataforma` se conserva y sigue decidiendo quién es del personal (ADR-028). Una persona tiene un solo rol.
- **(b) Una tabla `roles_personal_booster`** (usuario, rol, quién lo asignó y cuándo). Permite varios roles por persona y guarda la historia. Con dos roles no hace falta: la historia queda en el evento de auditoría de D2.
- **(c) Un permiso por persona.** Descartada por el PO en D8.

Migración de (a), `expand`, en un solo archivo SQL escrito a mano con su entrada en `meta/_journal.json`:

1. `CREATE TYPE rol_personal_booster AS ENUM ('administrador', 'operaciones')`.
2. `ALTER TABLE usuarios ADD COLUMN rol_personal_booster rol_personal_booster` (admite NULL, sin valor por defecto).
3. `ALTER TABLE confirmaciones_acceso_booster ADD COLUMN rol rol_personal_booster` (admite NULL): el rol elegido en el alta espera ahí hasta que la persona confirma con su código.
4. `ALTER TABLE invitaciones_correo_cuenta ADD COLUMN rol rol_personal_booster` (admite NULL): el rol elegido al invitar espera ahí hasta que la persona crea su cuenta. NULL en las invitaciones que no son del personal.
5. `UPDATE usuarios SET rol_personal_booster = 'administrador' WHERE es_admin_plataforma` (D3 (a)).

El paso 5 escribe datos existentes: pide el visto del PO en el PR del código (`CLAUDE.md`, secciones 5 y 7). No se agrega una restricción que ate la marca al rol: la revisión anterior del api, viva durante el despliegue y en un rollback, marca cuentas sin escribir el rol. Por eso la regla de D5 trata «marcada sin rol» como Operaciones. Por el mismo motivo, el código nuevo escribe el rol cada vez que marca una cuenta (nunca conserva el que hubiera) y lo borra cada vez que la desmarca. Riesgo aceptado: una cuenta que la revisión anterior desmarca conserva su rol guardado, y si esa misma revisión la vuelve a marcar, recupera ese rol. La consulta de control está en la verificación en staging. La restricción sería una migración `contract` posterior, fuera de este frente.

Rollback: la revisión anterior no lee la columna; no hace falta quitarla.

### D5. Cómo lo expone el api y cómo una ruta pide un permiso

- **(a) Un módulo de permisos compartido y el guard único. Elegida.**
  - `packages/shared-schemas/src/domain/rol-personal-booster.ts` (nuevo, puro): los schemas Zod del rol y del permiso, la tabla de D1 y `rolTienePermiso(rol, permiso)`. Lo usan el api y la web, como `capacidades.ts` para los roles de empresa.
  - `apps/api/src/auth/acceso-plataforma.ts` gana `rolPersonalDe(cuenta, lista)`: correo en la lista de respaldo → `administrador`; cuenta marcada y activa → su rol, u `operaciones` si no tiene; cualquier otra → `null`. `tieneAccesoPlataforma` pasa a ser «`rolPersonalDe` no es `null`», con el mismo resultado de hoy.
  - `requirePlatformAdmin(c, { permiso })`: la opción nueva pide un permiso. Sin él responde 403 `permiso_requerido`. La respuesta correcta trae además el `rol`. Una ruta no lee el rol ni llama a `rolTienePermiso` por su cuenta: un test estructural lo impide, como hoy impide repetir la lista.
  - `GET /me` agrega `user.rol_personal_booster` (`administrador`, `operaciones` o `null`). `is_platform_admin` se conserva. La web decide qué mostrar con `rolTienePermiso`; quien manda es el api.
- **(b) `GET /me` entrega la lista de permisos** en vez del rol. La web no necesitaría la tabla, pero «Personal de Booster» igual necesita el rol para mostrarlo.
- **(c) Un guard aparte para permisos** (`requirePermisoPersonal`). Una ruta podría llamarlo sin pasar por `requirePlatformAdmin` y saltarse el segundo factor.

### D6. El ADR

- **(a) El PO autoriza en el chat el borrador de un ADR nuevo (102). Elegida.** Contenido: el personal de Booster tiene roles; quién es del personal lo sigue diciendo la marca de ADR-028; un rol es un conjunto fijo de permisos definido en el código; toda ruta pide permisos por el guard único; la lista de respaldo es siempre Administrador. Va en este mismo PR, declarado en su descripción.
- **(b) Sin ADR, solo la spec.** `CLAUDE.md` pide ADR para cambiar una regla de auth. Descartada.

### D7. Una acción reservada, dentro de «Entrar como un usuario»

La encontró la revisión independiente del 2026-12-16. D1 dejó «Entrar como un usuario» abierto a todo el personal. En esa sesión se ve lo que ve el usuario, y el cliente dueño de un camión descarga el informe de recorrido de su camión (`GET /vehiculos/:id/informe-recorrido`, entrega 1 de esa spec). Falta decidir si D8 alcanza también a esa sesión.

- **(a) En una sesión de «Entrar como un usuario», una acción reservada pide el permiso a quien entró. Elegida.** La descarga del informe en esa sesión responde 403 `permiso_requerido` si la persona del personal no tiene `descargar_informe_recorrido`. Operaciones conserva «Entrar como un usuario» para todo lo demás. El cambio toca `apps/api/src/routes/vehiculos.ts`, que es de `.specs/informe-recorrido-descargable`: se hace en su entrega 3, con la función que este frente entrega.
- **(b) «Entrar como un usuario» pasa a ser solo del Administrador** (permiso `entrar_como_usuario`). Se resuelve dentro de este frente, y Operaciones pierde la herramienta de soporte.
- **(c) Sin cambio.** D8 valdría solo para la descarga desde el panel.

## Contratos nuevos

- **`requirePlatformAdmin`**: opción `permiso`. 403 `{ error: 'permiso_requerido', code: 'permiso_requerido', permiso }` cuando la cuenta entra al panel y su rol no lo tiene. Se evalúa después de `forbidden_platform_admin` y de `mfa_requerido`; quien no es del personal recibe lo mismo que hoy.
- **`GET /me`**: `user.rol_personal_booster`. Campo nuevo; ninguno cambia ni se quita. Lo traen también las otras dos respuestas que devuelven el mismo `user` con `is_platform_admin` (la de `/me/profile` en `routes/me.ts` y la de `routes/empresas.ts`).
- **`GET /admin/personal-booster`**: cada persona trae `rol`. La lista la lee todo el personal.
- **`POST /admin/personal-booster`** y **`POST /admin/personal-booster/invitar`**: aceptan `rol`, opcional; sin él, `operaciones`. La respuesta trae el `rol` asignado. El rol se escribe solo cuando el alta otorga el acceso: sobre una cuenta que ya es del personal, el alta no toca su rol (para eso está la ruta de cambio de rol, con sus reglas). Si el alta termina en un código de confirmación, el rol se guarda con ese código y se aplica cuando la persona confirma (`POST /me/confirmar-acceso-booster`); un código sin rol otorga `operaciones`. Reemitir un código (`/:userId/codigo`) conserva el rol del código que reemplaza. La confirmación exige que quien emitió el código tenga todavía `gestionar_personal`; hoy exige que tenga acceso al panel. Si el alta termina en una invitación por correo, el rol se guarda con la invitación y la cuenta lo recibe al crearse.
- **Nueva `POST /admin/personal-booster/:userId/rol`**, cuerpo `{ rol }` → `200 { ok: true, user_id, rol }`. Rechazos, sin escrituras: 404 `personal_not_found` (no existe o no está marcada); 409 `en_lista_respaldo`; 409 `ultimo_administrador` (el panel quedaría sin un Administrador: cuentan las demás cuentas marcadas, activas y con ese rol, y los correos de la lista); 400 si el cuerpo o el `userId` no pasan Zod. La lectura bloquea las filas marcadas hasta el commit, como «Quitar acceso».
- **Piden `gestionar_personal`**: las cinco escrituras de `admin-personal-booster.ts` (alta, invitar, código, quitar acceso y rol).
- **«Quitar acceso»** borra también el rol de la cuenta, y gana el rechazo 409 `ultimo_administrador`, que se evalúa antes que el `ultimo_acceso` de hoy. El conteo de Administradores vive en una función de `auth/acceso-plataforma.ts`, que usan esta ruta y la de cambio de rol.
- **Quién escribe el rol al marcar una cuenta** (los cinco lugares que hoy ponen la marca): el alta del panel (`admin-personal-booster.ts`), la confirmación (`services/confirmacion-acceso-booster.ts`), la creación de la cuenta desde una invitación por correo (`services/invitar-correo-cuenta.ts`), la creación automática de la cuenta de un correo de la lista en `GET /me` (`routes/me.ts`) y `services/bootstrap-platform-admin.ts`. Los dos últimos escriben `administrador`.
- **Web**: «Personal de Booster» con la columna «Rol», el campo «Rol» en el alta y en la invitación, y «Cambiar rol». A quien no tiene `gestionar_personal` la pantalla le muestra la lista sin las acciones y la frase «Solo un administrador de Booster puede dar de alta, quitar el acceso o cambiar roles.». Un 403 `permiso_requerido` de cualquier llamada se traduce a «Tu rol en Booster no permite esta acción.».
- **Observabilidad**: span `personal_booster.cambiar_rol`, métrica `personal_booster_cambio_rol_total` y el evento de auditoría de D2.
- **Migración**: la de D4. Agrega un tipo y tres columnas, y escribe el rol de las cuentas marcadas.

## Criterios de aceptación

Auth es dominio crítico: cada test se escribe primero y su rojo va en la `## Evidencia` del PR del código. Los tests del api se corren con `pnpm --filter @booster-ai/api exec vitest run <ruta>`; los de la web con `pnpm --filter @booster-ai/web exec vitest run <ruta>`; los de integración con `--config vitest.integration.config.ts` y Postgres arriba.

1. **Dado** la tabla de D1, **cuando** se pregunta `rolTienePermiso` por cada rol y cada permiso, **entonces** responde lo que dice la tabla, y un rol o un permiso que no existe no pasa el schema. Test: `packages/shared-schemas/src/domain/rol-personal-booster.test.ts` (nuevo).
2. **Dado** una cuenta marcada y activa con rol, una marcada y activa sin rol, una marcada y suspendida, una sin marca y un correo de la lista de respaldo, **cuando** se llama `rolPersonalDe`, **entonces** devuelve su rol, `operaciones`, `null`, `null` y `administrador`. **Y** `tieneAccesoPlataforma` responde lo mismo que hoy para toda la tabla de marca, estado y lista. Test: `apps/api/src/auth/acceso-plataforma.test.ts`.
3. **Dado** una ruta que pide un permiso, **cuando** llama alguien de Operaciones, **entonces** recibe 403 `permiso_requerido`; un Administrador pasa; quien no es del personal recibe `forbidden_platform_admin`; sin sesión, 401; con el segundo factor exigido y sin él, `mfa_requerido` antes que `permiso_requerido`. **Y** sin la opción `permiso`, el guard responde lo mismo que hoy. Test: `apps/api/src/middleware/require-platform-admin.test.ts`.
4. **Dado** el código de `apps/api/src/routes/`, **cuando** corre el test estructural, **entonces** ningún archivo de `apps/api/src/` fuera de `auth/acceso-plataforma.ts` y `middleware/require-platform-admin.ts` importa `rolTienePermiso` ni `rolPersonalDe`, y `rolPersonalBooster` aparece solo en una lista cerrada de archivos: `db/schema.ts`, `auth/acceso-plataforma.ts`, los cinco que marcan y `routes/empresas.ts`. El rojo se muestra con una ruta de ejemplo que importa `rolTienePermiso`. Test: el estructural que hoy vigila la lista, ampliado (`apps/api/test/unit/regla-unica-acceso-plataforma.test.ts`).
5. **Dado** una sesión de Administrador, de Operaciones, de un correo de la lista y de un usuario de empresa, **cuando** piden `GET /me`, **entonces** `user.rol_personal_booster` es `administrador`, `operaciones`, `administrador` y `null`, e `is_platform_admin` no cambia. Test: `apps/api/test/unit/me-platform-admin.test.ts`.
6. **Dado** una sesión de Operaciones, **cuando** llama a cada una de las cinco escrituras de `/admin/personal-booster`, **entonces** recibe 403 `permiso_requerido` sin ninguna escritura; `GET /admin/personal-booster` responde 200 con el `rol` de cada persona. Test: `apps/api/src/routes/admin-personal-booster.test.ts`.
7. **Dado** un Administrador, **cuando** da de alta a una persona con `rol: 'operaciones'`, **entonces** la cuenta queda marcada con ese rol; sin `rol` en el cuerpo queda `operaciones`; con un rol que no existe, 400 sin escrituras. **Y dado** un alta que termina en código de confirmación, el rol queda en la confirmación y la cuenta lo recibe al confirmar. **Y dado** un alta por invitación con rol, la cuenta nace con ese rol. **Y dado** un Administrador ya dado de alta, repetir su alta con `rol: 'operaciones'` lo deja como Administrador. **Y** reemitir un código conserva su rol, un código sin rol otorga `operaciones`, y un código cuyo emisor ya no tiene `gestionar_personal` no otorga nada. Tests: `admin-personal-booster.test.ts`, `admin-personal-booster-invitar.test.ts`, el test de `services/invitar-correo-cuenta.ts` (nuevo) y, contra Postgres, `apps/api/test/integration/confirmar-acceso-booster-cadena.integration.test.ts`.
8. **Dado** un Administrador, **cuando** cambia el rol de otra persona, **entonces** 200, la fila cambia, queda el evento `personal_booster.rol_cambiado` y sale el aviso a la lista de respaldo. Rechazos sin escritura: cuenta no marcada → 404; correo de la lista → 409 `en_lista_respaldo`; bajar al último Administrador (también a sí mismo) → 409 `ultimo_administrador`; con «Entrar como un usuario» activo → el 403 del guard de escritura de hoy. Test: `admin-personal-booster.test.ts`.
9. **Dado** una cuenta con rol, **cuando** un Administrador le quita el acceso, **entonces** la cuenta queda sin marca y sin rol; quitar el acceso al último Administrador responde 409 `ultimo_administrador`, también cuando además sería el último acceso. Test: `admin-personal-booster.test.ts`.
10. **Dado** Postgres real con una cuenta marcada y una sin marca, las dos con el rol en NULL, **cuando** se ejecuta la sentencia `UPDATE` leída del archivo `.sql` de la migración, **entonces** la marcada queda con `administrador` y la otra sigue en NULL. **Y** el esquema de Drizzle coincide con Postgres. El arnés aplica todas las migraciones sobre una base vacía, así que el test prepara las dos filas y ejecuta el texto de la sentencia. Tests contra Postgres: un test de integración nuevo para la migración y `apps/api/test/integration/esquema-drizzle-igual-a-postgres.integration.test.ts`. El PR trae además el conteo de filas que el `UPDATE` tocará en prod, leído en solo lectura.
11. **Dado** Postgres real, **cuando** corre la cadena alta con rol Operaciones → activar → `GET /me` → escritura de personal 403 → un Administrador le cambia el rol → la misma escritura 200 → quitar acceso → 403 del panel, **entonces** cada paso responde eso. **Y** dos cambios de rol en paralelo no dejan el panel sin Administrador. Test: `alta-personal-booster-cadena.integration.test.ts`.
12. **Dado** una cuenta marcada por la revisión anterior del api (sin rol), **cuando** entra al panel, **entonces** entra como Operaciones y un Administrador le puede asignar un rol. Tests: el caso «marcada sin rol» de los criterios 2 y 8.
13. **Dado** «Personal de Booster» con una sesión de Administrador, **cuando** se abre, **entonces** muestra el rol de cada persona, el alta pide el rol y «Cambiar rol» confirma antes de enviar y traduce los tres rechazos. **Y dado** una sesión de Operaciones, la lista se ve sin las acciones y con la frase. Test: `apps/web/src/components/admin/PersonalBooster.test.tsx`.
14. **Dado** una llamada que responde 403 `permiso_requerido`, **cuando** la web la recibe, **entonces** muestra «Tu rol en Booster no permite esta acción.» y no redirige. Test: `apps/web/src/lib/api-client.test.ts` (el 403 `mfa_requerido` de hoy sigue redirigiendo; `apps/web/src/lib/mfa-requerido.test.ts` no cambia).
15. **Dado** una ruta de cada uno de los 21 archivos que no pide un permiso, **cuando** la llama una cuenta con rol `administrador`, una con `operaciones` y una marcada sin rol, **entonces** las tres reciben la misma respuesta que hoy. Las cinco escrituras de personal quedan fuera de este criterio: son del criterio 6 y sus tests actuales cambian. Test: parametrizado, `apps/api/test/unit/panel-sin-permiso-igual-para-todo-rol.test.ts` (nuevo). Además, `pnpm run ci` en verde.

## Entregas (un PR cada una)

1. **Regla, guard y datos.** El módulo de permisos, `rolPersonalDe`, la opción `permiso` del guard, la migración, el rol en los cinco lugares que marcan, y `GET /me`. Criterios 1 a 5, 10 y 12. Al terminar, la entrega 3 del informe de recorrido ya puede pedir su permiso.
2. **Gestión de roles.** `gestionar_personal` en las escrituras, la ruta de cambio de rol, «Quitar acceso» y la pantalla. Criterios 6 a 9, 11, 13 y 14.

## Archivos que se tocan

- `packages/shared-schemas/src/domain/rol-personal-booster.ts` y su test (nuevos); `domain/personal-booster.ts` (el `rol` en lista, alta, invitación y el cambio de rol); `domain/user.ts` si el campo de `/me` vive ahí (por confirmar al implementar); `index.ts`.
- `apps/api/src/auth/acceso-plataforma.ts` y su test.
- `apps/api/src/middleware/require-platform-admin.ts` y su test.
- `apps/api/src/db/schema.ts` y una migración nueva en `apps/api/drizzle/` (la última en main es la 0104; el número se fija al poner la rama al día).
- `apps/api/src/routes/admin-personal-booster.ts`, `apps/api/src/routes/me.ts`, `apps/api/src/routes/empresas.ts`, `apps/api/src/services/confirmacion-acceso-booster.ts`, `apps/api/src/services/invitar-correo-cuenta.ts`, `apps/api/src/services/bootstrap-platform-admin.ts` y `apps/api/src/services/notifications/aviso-acceso-panel-email.ts`, con sus tests.
- `apps/api/test/integration/alta-personal-booster-cadena.integration.test.ts` y `confirmar-acceso-booster-cadena.integration.test.ts`.
- `apps/web/src/hooks/use-me.ts`, `apps/web/src/components/admin/PersonalBooster.tsx`, `apps/web/src/lib/api-client.ts`, con sus tests.
- `docs/adr/102-roles-del-personal-de-booster.md` (protegido; escrito con el permiso de D6, en el PR de la spec; el PR de cada entrega actualiza su sección «Estado de la implementación», y esa edición vuelve a pedir el permiso del PO) y `docs/qa/runbook-bootstrap-platform-admin.md` (el primer admin es Administrador).
- `.specs/roles-personal-booster/estado.md` y la fila de `docs/handoff/CURRENT.md`.

`admin-personal-booster.ts` y `PersonalBooster.tsx` son de `.specs/alta-personal-booster` y `.specs/acceso-panel-plataforma`, que no tienen un frente activo en `docs/handoff/CURRENT.md`.

## Fuera de alcance

- La ruta de descarga del informe de recorrido, su tabla de descargas y su bloque en «Flota»: son la entrega 3 de `.specs/informe-recorrido-descargable`.
- Un rol de solo lectura y la clasificación de las rutas del panel en lectura y escritura (D1 (b)).
- Reservar «Entrar como un usuario» u otra pantalla del panel a un rol: se pide aparte, con su permiso.
- Varios roles por persona y una tabla con la historia de los roles (D4 (b)).
- La restricción en la base que ata la marca al rol (migración `contract` posterior).
- Editar la lista de respaldo desde el panel y cambiar el rol de sus correos.
- Los roles de empresa (`rol_membresia`) y `capacidades.ts`: no se tocan.
- Exigir el segundo factor según el rol.

## Verificación en staging

1. Antes del despliegue: listar en staging las cuentas marcadas (`SELECT email, estado FROM usuarios WHERE es_admin_plataforma`, con el acceso de solo lectura de staging; por confirmar cuál es).
2. Después de `release-staging` en verde: la misma consulta con `rol_personal_booster` muestra `administrador` en todas.
3. Con una sesión de Administrador: abrir «Personal de Booster», dar de alta una cuenta de prueba con rol Operaciones y activarla.
4. Con la sesión de esa cuenta: el panel abre; «Personal de Booster» muestra la lista sin acciones; `GET /me` trae `rol_personal_booster: 'operaciones'`.
5. Con la sesión de Administrador: cambiarle el rol a Administrador y comprobar que ahora ve las acciones; intentar cambiar el rol de un correo de la lista de respaldo y leer el rechazo. El rechazo por último Administrador se prueba solo en los tests: con un correo en la lista de staging no llega a ocurrir.
6. Quitar el acceso a la cuenta de prueba.
7. Consulta de control: `SELECT count(*) FROM usuarios WHERE NOT es_admin_plataforma AND rol_personal_booster IS NOT NULL` devuelve 0. La misma consulta se corre en prod después del release, en solo lectura.

En prod: el PO abre «Personal de Booster» y ve su cuenta como Administrador. Con eso se cumple el criterio con un dato real.
