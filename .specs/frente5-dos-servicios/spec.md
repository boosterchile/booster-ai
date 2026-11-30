# Frente 5 — Dos servicios, una aplicación

**Estado**: aceptada (goal del PO del 2026-11-30; frente 5 de `docs/design/rediseno-2026-11-25/FRENTES.md`).
**Se apoya en**: `.specs/servicios-por-empresa/` (bandera `recibe_ofertas_carga`), `.specs/booster-fleet-interfaz/` (producto Booster Fleet) y `.specs/frente8-menu-superior/` (menú por grupos). Ninguna se reemplaza.
**Nombre del servicio**: ADR-094 §5 y `.specs/comision-dentro-del-precio/spec.md` §9.

## Objetivo

Que la misma aplicación muestre solo lo contratado: una empresa con Booster Fleet solo no ve nada de Booster Spot en su menú, una con servicio completo ve las cinco entradas, y cambiar de empresa nunca deja al usuario en una pantalla que la empresa nueva no tiene. El servicio de carga se llama Booster Spot en toda la aplicación.

## Entradas

- `me`: empresa activa con `is_transportista`, `is_generador_carga` y `recibe_ofertas_carga`; las membresías activas del usuario.
- El menú por grupos de `navGroupsForMe` (frente 8).

## Salidas

1. **Menú por servicio contratado** (`components/nav-items.ts`). Sin cambio de permisos:
   - Transportista con servicio completo: Inicio · Flota · Viajes · Ofertas · Empresa.
   - Booster Fleet solo: Inicio · Flota · Viajes propios · Empresa. Ninguna pantalla de Booster Spot (Ofertas, Cobra hoy, Liquidaciones, Zonas de matching) aparece en el menú ni en sus pestañas.
2. **Cambio de empresa** (`components/MenuCuenta.tsx`): al elegir otra empresa la aplicación va primero al Inicio (`/app`) y después cambia la empresa activa. El Inicio resuelve la pantalla que corresponde a la empresa nueva. Ninguna pantalla queda mostrando «Sin permisos» ni el aviso de servicio no activo por haber cambiado de empresa.
3. **Empresa muestra los servicios contratados** (`routes/empresa.tsx`): una tarjeta «Servicios contratados» con Booster Fleet y Booster Spot. Lo no contratado aparece ahí como invitación («Escríbenos»), no en el menú. Una empresa solo generadora ve Booster Spot como contratado y no ve Booster Fleet.
4. **Booster Spot como nombre**: los textos de la aplicación que nombran el servicio de carga pasan a «Booster Spot»: el aviso de servicio no activo, la pantalla Ofertas («Ofertas de Booster Spot»), Zonas, y la sección del panel que lo habilita por empresa. El panel ya lista qué empresa tiene cada servicio (Configuración comercial).

Los nombres del contrato no cambian: `recibe_ofertas_carga`, las rutas `/admin/configuracion-comercial/ofertas-carga`, `/app/ofertas` y `/marketplace/*`, ni el enum `modalidad_carga` (`spot` ahí es la modalidad de la carga, no el servicio).

## Criterios de éxito

1. Con sesión de dueño en una empresa con Booster Fleet solo, el menú superior tiene exactamente Inicio, Flota, Viajes propios y Empresa; ni el menú ni las pestañas de sus grupos enlazan a `/app/ofertas`, `/app/cobra-hoy`, `/app/liquidaciones` ni `/app/zonas`, y no contienen el texto «Booster Spot».
2. Con sesión de dueño en una transportista con servicio completo, el menú superior tiene exactamente Inicio, Flota, Viajes, Ofertas y Empresa.
3. Desde cada pantalla que otra empresa del usuario no tiene (Ofertas, Liquidaciones, Zonas, Mis cargas, Sucursales, Certificados), cambiar de empresa termina en el Inicio de la empresa nueva, sin «Sin permisos» ni el aviso de servicio no activo en pantalla.
4. Una prueba E2E (`apps/web/e2e-conductor/dos-servicios.spec.ts`) comprueba 1, 2 y 3 con un usuario que es dueño de tres empresas sembradas: Booster Fleet solo, servicio completo y generadora.
5. `grep -ri "match de carga" apps packages` no devuelve nada, y ningún texto visible llama «servicio de ofertas de carga» al servicio.

## Fuera de alcance

- **Cobra hoy**: no se construye (decisión comercial; FRENTES.md, «En espera»). Sigue donde está, como pestaña de Viajes.
- **Retornos vacíos del mes y kilómetros vacíos evitados** («Nuevo» en el frente): no existe el dato ni su definición. La invitación a Booster Spot sale sin dato propio de la empresa.
- **Términos y condiciones**: no nombran «Match de Carga» y su texto es versionado con consentimiento; no se tocan.
- Cobro por plan, y apagar Booster Fleet por empresa (fuera desde `servicios-por-empresa`).
