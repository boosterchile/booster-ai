# Cambio de cuenta en un mismo navegador

**Estado**: aceptada · **Fecha**: 2026-12-08 · **Pedido**: PO (Felipe Vicencio), en la sesión del 2026-12-08: «hay problemas cuando se entra desde el mismo browser a cuentas distintas o usuarios distintos».

## 1. El problema

La web guarda la empresa activa una vez por navegador (`localStorage`, clave `booster.activeEmpresaId`) y la manda en cada pedido como `X-Empresa-Id`. Hoy ese valor no dice de quién es, y solo se borra al pulsar «Salir».

Leído en el código de `main` (`5d52722a`), sin reproducir en prod:

1. **Otro usuario hereda la empresa del anterior.** Quien entra sin pasar por «Salir» (enlace de activación, activación del conductor, «Entrar como un usuario», o una sesión iniciada en otra pestaña) manda la empresa del usuario anterior. `GET /me` responde igual, con su primera membresía, así que ve su menú. El resto del API rechaza esa empresa con 403 `empresa_forbidden`, como corresponde, y ninguna pantalla carga datos.
2. **Lo mismo le pasa a quien pierde una membresía.** Si la empresa guardada deja de ser suya, queda en ese 403 hasta que sale y vuelve a entrar.
3. **Las pestañas no se avisan.** Al cambiar de empresa en una pestaña, las demás siguen dibujando la empresa anterior, pero sus pedidos sin empresa explícita ya salen con la nueva.

El API no cambia: ya niega la empresa ajena. Esta spec corrige lo que hace la web con su propio estado.

## 2. Entradas y salidas

- **Entradas**: el usuario de la sesión de Firebase (`uid`), el valor guardado de empresa activa, el evento `storage` del navegador y la respuesta de `GET /me`.
- **Salidas**: el header `X-Empresa-Id` de cada pedido, las claves de caché de la empresa activa y la pantalla a la que queda la pestaña.

## 3. Criterios de éxito

- [x] **SC1 — La empresa activa tiene dueño.** Al guardarla se guarda también el `uid` de la sesión (`booster.activeEmpresaUid`). Si el `uid` de la sesión es otro, `getActiveEmpresaId()` devuelve `null` y el pedido sale sin `X-Empresa-Id`.
- [x] **SC2 — Se borra al cambiar de usuario.** Cada vez que Firebase informa la sesión, también la primera vez en una pestaña, si la empresa guardada es de otro `uid` se borra y se avisa a quienes la leen. Sin sesión no se toca: quien vuelve a entrar con el mismo usuario conserva su empresa.
- [x] **SC3 — Un valor guardado antes de este cambio no se pierde.** Si hay empresa y no hay dueño guardado, el usuario de la sesión queda como dueño.
- [x] **SC4 — `/me` corrige lo guardado.** Cuando `GET /me` responde, si la empresa guardada no está entre las membresías activas de la respuesta (como empresa o como organización stakeholder), se borra. Los pedidos siguientes salen sin `X-Empresa-Id` y el API usa la membresía que `/me` acaba de devolver. Con `needs_onboarding` no se toca.
- [x] **SC5 — Las pestañas siguen el cambio de empresa.** Cuando la empresa activa cambia en otra pestaña, esta cancela los pedidos en vuelo, pasa sus claves a la empresa nueva, borra la caché salvo `me`, vuelve a pedir `me`, y si estaba bajo `/app` vuelve a `/app` (lo mismo que ya hace la pestaña donde se eligió la empresa). Un cambio de otra clave de `localStorage` no hace nada.

## 4. Lo que no entra

- **Dos cuentas abiertas a la vez en el mismo navegador.** La sesión de Firebase es una por perfil de navegador y todas las pestañas la comparten: la última que entra es la de todas. Cambiar eso (sesión por pestaña) cambia cómo se entra a Booster y lo decide el PO. Con esta spec las pestañas quedan coherentes con la última sesión; para dos cuentas a la vez, dos perfiles o una ventana privada.
- **Un aviso «la sesión cambió en otra pestaña»** y llevar la pestaña al Inicio cuando cambia el usuario. Las rutas protegidas ya redirigen según el rol.
- **El texto de error crudo del panel** para quien no es de Booster, y los demás defectos anotados en el recorrido del 2026-12-08.

## 5. Pruebas

Dominio de autenticación: prueba primero, rojo exhibido en el PR.

- `apps/web/src/lib/api-client.test.ts` — SC1.
- `apps/web/src/hooks/use-auth.test.tsx` — SC2, SC3.
- `apps/web/src/hooks/use-me.test.tsx` — SC4.
- `apps/web/src/lib/empresa-entre-pestanas.test.ts` — SC5.
- `apps/web/e2e-conductor/cambio-de-cuenta.spec.ts` — SC1, SC2 y SC5 en Chromium, con dos pestañas del mismo contexto.
