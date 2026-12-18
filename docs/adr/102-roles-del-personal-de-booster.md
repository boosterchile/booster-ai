# ADR-102 — El personal de Booster tiene roles, y las rutas piden permisos

**Estado**: Vigente. Decisión del PO en el chat del 2026-12-16. Sin implementar (ver «Estado de la implementación»).
**Fecha**: 2026-12-16
**Decider**: Felipe Vicencio (Product Owner). En el chat del 2026-12-16, ante la pregunta «¿Aceptas D1 a D6 con la opción recomendada, incluido que escriba el borrador del ADR 102 en docs/adr/ dentro del PR 1352, o prefieres aceptar D1 a D5 y dejar el ADR para después?», respondió: «Sí, las seis (a)». El punto 11 (D7 de la spec) lo aceptó el mismo día en el chat de la sesión del informe de recorrido («Acepto D7 como viene, que la descarga pida el permiso») y autorizó sumarlo a este ADR en el chat de este frente («Sí, edita el ADR»).
**Supersede a**: ninguno. Precisa a [ADR-028](./028-rbac-auth-firebase-multi-tenant-with-consent-grants.md) en un punto: el «Admin Booster» sigue siendo la cuenta con `usuarios.es_admin_plataforma = true`, y desde este ADR esa cuenta tiene además un rol. Todo lo demás de ADR-028 sigue igual.
**Related**: [ADR-028](./028-rbac-auth-firebase-multi-tenant-with-consent-grants.md) (quién es del personal), [ADR-093](./093-auth-correo-clave-booster-stakeholder.md) (cómo entra el personal), [ADR-076](./076-gobernanza-operador-unico.md), spec [`.specs/roles-personal-booster/spec.md`](../../.specs/roles-personal-booster/spec.md) (decisiones D1 a D7, contratos y criterios de aceptación), `.specs/informe-recorrido-descargable` (decisión D8, que pide este ADR), PR #1352

---

## Contexto

El panel de Booster es todo o nada. Una cuenta entra o no entra, y la que entra puede hacer todo lo que el panel ofrece. La regla está en un solo lugar, `tieneAccesoPlataforma` (`apps/api/src/auth/acceso-plataforma.ts`): cuenta con `es_admin_plataforma = true` y estado `activo`, o correo en la lista de respaldo `BOOSTER_PLATFORM_ADMIN_EMAILS`. La aplica un solo guard, `requirePlatformAdmin` (`apps/api/src/middleware/require-platform-admin.ts`), que usan 21 archivos de `apps/api/src/routes/`.

El 2026-12-16 el PO decidió (D8 de `.specs/informe-recorrido-descargable`, escrita en el PR #1350 de esa spec) que descargar el informe de recorrido de un camión de un cliente sea de una parte del personal, no de todo el que entra al panel. Para lograrlo eligió roles, frente a un permiso por persona y a una lista de correos. `.specs/acceso-panel-plataforma` había dejado los roles del personal fuera de su alcance.

Cambiar quién puede hacer qué en el panel es una regla de auth, y por eso va en un ADR.

## Decisión

**1. Quién es del personal no cambia.** Lo decide la marca de ADR-028 con el estado `activo`, o la lista de respaldo. El rol no da ni quita la entrada al panel: dice qué puede hacer dentro quien ya entra.

**2. Cada persona del personal tiene un solo rol, de una lista cerrada.** Hoy son dos: `administrador` y `operaciones`. Agregar un rol exige cambiar la spec vigente del frente y una migración; no exige un ADR nuevo mientras se cumplan los puntos de este.

**3. Un rol es un conjunto fijo de permisos con nombre, escrito en un solo módulo del código.** El módulo es puro y lo comparten el api y la web (`packages/shared-schemas/src/domain/rol-personal-booster.ts`). No hay permisos por persona, ni permisos guardados en la base, ni listas de correos por permiso. El catálogo inicial:

| Permiso | Qué permite | `administrador` | `operaciones` |
|---|---|---|---|
| (entrar al panel) | Todo lo que el panel hace y no está en las filas de abajo | sí | sí |
| `gestionar_personal` | Dar de alta, invitar, reemitir códigos, quitar el acceso y cambiar roles | sí | no |
| `descargar_informe_recorrido` | Descargar el informe de recorrido de un camión de un cliente | sí | no |

**4. Una ruta pide un permiso por su nombre y solo a través del guard único.** `requirePlatformAdmin` recibe el permiso como opción y responde 403 `permiso_requerido` cuando la cuenta entra al panel y su rol no lo tiene. El permiso se evalúa después de la sesión, de la pertenencia al personal y del segundo factor. Ninguna ruta lee el rol para decidir ni consulta la tabla de permisos por su cuenta, y no existe un segundo guard para permisos: un test estructural lo vigila, como hoy vigila que la regla de acceso no se repita.

**5. El rol se resuelve en una sola función, junto a la regla de acceso.** Un correo de la lista de respaldo es siempre `administrador`. Una cuenta marcada y activa tiene el rol guardado; si no tiene ninguno, es `operaciones`. Cualquier otra cuenta no tiene rol. «Entra al panel» pasa a significar «tiene rol», con el mismo resultado que la regla de hoy.

**6. La lista de respaldo es siempre `administrador` y su rol no se cambia desde el panel.** Es el acceso del primer admin: se edita donde se edita la lista.

**7. Solo quien tiene `gestionar_personal` asigna y quita roles, y el panel no puede quedar sin un `administrador`.** Bajar de rol o quitar el acceso al último se rechaza. Cada cambio de rol deja un evento de auditoría con quién lo hizo, a quién, el rol anterior y el nuevo.

**8. Al adoptar los roles nadie pierde lo que hoy puede hacer.** Toda cuenta marcada al momento de la migración queda como `administrador`. Un alta nueva lleva el rol que elige quien la hace; si la petición llega sin rol, queda como `operaciones`, el rol con menos permisos. El código escribe el rol cada vez que marca una cuenta y lo borra cada vez que la desmarca; el alta de una cuenta que ya es del personal no cambia su rol.

**9. El rol se guarda en una columna de `usuarios`** (`rol_personal_booster`, tipo enumerado del mismo nombre, admite NULL). La marca `es_admin_plataforma` se conserva. La base no ata la marca al rol en esta etapa; el punto 5 cubre a la cuenta marcada sin rol.

**10. La web recibe el rol en `GET /me` (`user.rol_personal_booster`) y lo usa solo para decidir qué mostrar.** Quien autoriza es el api.

**11. Dentro de una sesión de «Entrar como un usuario», una acción reservada pide el permiso a la persona del personal que entró.** «Entrar como un usuario» sigue abierto a todo el personal; lo que no hereda esa sesión son las acciones reservadas a un rol. La primera es la descarga del informe de recorrido que hace el cliente dueño del camión: en esa sesión responde 403 `permiso_requerido` si quien entró no tiene `descargar_informe_recorrido`. Ese cambio lo hace la entrega 3 de `.specs/informe-recorrido-descargable`, con la función que entrega este frente.

## Alternativas descartadas

- **Un permiso por persona o una lista de correos por permiso.** Las descartó el PO en D8: cada permiso nuevo sería una pantalla o un `terraform apply` por persona.
- **Tres roles, con uno de solo lectura.** Pide clasificar como lectura o escritura cada ruta del panel y probarla. Nadie lo pidió.
- **Una tabla de roles con varios por persona y su historia.** Con dos roles no hace falta: la historia queda en la auditoría.
- **Un guard aparte para permisos.** Una ruta podría llamarlo sin pasar por el guard único y saltarse sus otras comprobaciones.

## Contrato verificable

Los criterios de aceptación 1 a 15 de la spec, cada uno con su test. Los que sostienen este ADR:

1. La tabla del punto 3 se prueba celda por celda (`rol-personal-booster.test.ts`).
2. La resolución del rol del punto 5 se prueba para cada combinación de marca, estado, rol y lista, y `tieneAccesoPlataforma` responde lo mismo que antes (`acceso-plataforma.test.ts`).
3. El orden de las respuestas del guard del punto 4 (`require-platform-admin.test.ts`).
4. El test estructural del punto 4 (`apps/api/test/unit/regla-unica-acceso-plataforma.test.ts`).
5. Los rechazos del punto 7, también con dos cambios en paralelo contra Postgres real (`alta-personal-booster-cadena.integration.test.ts`).

## Estado de la implementación

Entrega 1 de dos en el código al 2026-12-18 (PR #1360); sin desplegar a esa fecha. Existen el módulo de permisos (`packages/shared-schemas/src/domain/rol-personal-booster.ts`), la resolución del rol (`rolPersonalDe` en `apps/api/src/auth/acceso-plataforma.ts`), la opción `permiso` de `requirePlatformAdmin`, la migración `0105_rol_personal_booster.sql` (el tipo, la columna `usuarios.rol_personal_booster`, el rol en las confirmaciones y en las invitaciones, y `administrador` para las cuentas ya marcadas) y `rol_personal_booster` en `GET /me`. El rol se escribe al marcar una cuenta y se borra al quitarle el acceso. Ninguna ruta pide todavía un permiso: el panel responde igual que antes para todo el personal, y el panel no tiene cómo asignar ni cambiar un rol. Falta la entrega 2: `gestionar_personal` en las escrituras de «Personal de Booster», el rol en el alta, el cambio de rol y la regla del último administrador (puntos 6 a 9). El punto 11 llega con la entrega 3 de `.specs/informe-recorrido-descargable`. El PR de cada entrega actualiza esta sección.

## Consecuencias

**Positivas.** Una acción del panel se puede reservar a parte del personal con una línea en una ruta. Un permiso nuevo es una línea en un módulo, con su test. La regla de quién entra al panel no cambia, así que las rutas que no piden un permiso responden igual que hoy.

**Negativas y riesgos aceptados.** Quien hoy gestiona al personal y deje de ser `administrador` pierde esa pantalla en modo escritura: es el cambio buscado. La migración escribe el rol de las cuentas marcadas y por eso pide el visto del PO en su PR. Durante un despliegue o un rollback, la revisión anterior del api puede marcar una cuenta sin escribirle rol; esa cuenta entra como `operaciones` hasta que un `administrador` le asigne uno; y una cuenta que esa revisión desmarca conserva el rol guardado, que recupera si la misma revisión la vuelve a marcar. Una consulta de control posterior a cada release lo detecta. La tabla de permisos vive en el código: cambiar lo que puede un rol exige un despliegue.

**Fuera de alcance.** Un rol de solo lectura; reservar «Entrar como un usuario» u otra pantalla a un rol; varios roles por persona; la restricción en la base que ata la marca al rol; exigir el segundo factor según el rol; los roles de empresa (`rol_membresia`) y sus capacidades.
