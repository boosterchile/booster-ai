# Release request — rediseño, frente 5: dos servicios, una aplicación

**Fecha**: 2026-11-30 · America/Santiago  
**Motivo**: llevar a producción lo fusionado en `main` desde el último release (`91eeca41`, run 46439069692), hasta la punta de `main` al fusionar esta solicitud.  
**Pedido**: del PO — cerrar el frente 5 de `docs/design/rediseno-2026-11-25/FRENTES.md` con una solicitud de release a producción fusionada.

## Qué entra

- **Frente 5** (#1146, solo web; spec `.specs/frente5-dos-servicios/`):
  - Cambiar de empresa desde el menú de cuenta vuelve siempre al Inicio de la empresa nueva. Antes la aplicación se quedaba en la pantalla abierta, que la empresa nueva podía no tener («Sin permisos» o el aviso de servicio no activo).
  - Empresa muestra «Servicios contratados» (Booster Fleet y Booster Spot); lo no contratado aparece ahí como invitación, con un enlace de correo a ventas.
  - El servicio de carga se llama Booster Spot: «Ofertas de Booster Spot», el aviso de servicio no contratado, el texto de Zonas y la sección «Booster Spot» de Configuración comercial en el panel.
  - Prueba E2E `dos-servicios.spec.ts`: menú de Booster Fleet solo sin entradas de Booster Spot, las cinco entradas del servicio completo y diez cambios de empresa sin «Sin permisos».
- **#1145**, ya en `main` y sin desplegar, de otro frente (comisión dentro del precio, frente 3 de ADR-094): la oferta nace con lo que recibe el transportista cuando la carga tiene tasa congelada. Con `PRICING_V3_ACTIVATED` apagado ninguna carga la tiene.
- Documentación del handoff (#1143, #1144 y esta solicitud).

## Qué no cambia

- Sin migraciones, sin cambios de API por el frente 5 y sin Terraform.
- `PRICING_V3_ACTIVATED` sigue apagado.
- Los permisos de cada pantalla y el contrato (`recibe_ofertas_carga`, rutas `/app/ofertas` y `/admin/configuracion-comercial/ofertas-carga`) son los mismos.
- Cobra hoy no se construye. Los Términos no se tocan.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen nueva al 100 %; sin `runMigrations failed` (no hay migración nueva).
- Con una cuenta de más de una empresa: abrir Ofertas o Mis cargas, cambiar de empresa desde el menú de cuenta y comprobar que queda en el Inicio.
- En el panel, Configuración comercial: la sección «Booster Spot» lista las transportistas con su estado.
- En Empresa de una transportista: la tarjeta «Servicios contratados».

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
