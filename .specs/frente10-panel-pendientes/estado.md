# Rediseño, frente 10: el panel muestra lo pendiente: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** el Inicio del panel muestra lo que está por atender, con su antigüedad.
**Nivel:** main; desplegado en prod el 2026-12-07 (`17ab6f81`), sin ver con sesión real.
**Siguiente paso:** entrar al panel en prod y comprobar «Por atender».
**Te toca:** nada.

## Sin verificar

- «Por atender» con las cifras de prod.
- el 403 de una sesión que no es del panel.
- que una solicitud real suba el contador y haga llegar el correo.

## Decisiones

- la etiqueta «Atrasadas» espera el plazo de respuesta, que fija el PO.

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

En prod desde el 2026-12-07 (`17ab6f81`, #1267), **sin ver** con sesión real (goal del PO del 2026-12-07; `.specs/frente10-panel-pendientes/`). Sin migraciones ni variables nuevas.

- **«Por atender» en el Inicio del panel**: `GET /admin/plataforma/pendientes` devuelve siete contadores con su antigüedad (solicitudes de acceso, invitaciones que vencen en 7 días, camiones con equipo sin lectura de combustible, equipos conectados sin vehículo, solicitudes a Booster, desistimientos por resolver, desviaciones de combustible por revisar). La sección se vuelve a leer cada minuto; cada contador enlaza a donde se atiende.
- **Aviso de solicitud nueva**: sigue saliendo por correo dentro de la petición (frente 4); ahora con prueba del plazo de cinco minutos (integración y E2E `panel-pendientes.spec.ts`). **Sin reintento**: si el proveedor de correo falla, el aviso no se reenvía; la solicitud se ve igual en el contador.
- **Observatorio**: una sección sin datos dice «Falta 1 camión con un viaje entregado en esta región.» Las cuatro vistas de prod tienen `HAVING COUNT(DISTINCT vehiculo_id) >= 1` y publican grupos de 1 camión (leído con `bq` el 2026-12-07).
- **Fuera**: la etiqueta «Atrasadas» (falta el plazo de respuesta, que fija el PO), reordenar Equipos Teltonika, el «estado real» pantalla por pantalla y la comparación de las trece pantallas con sus maquetas.
- **Falta ver en prod**: entrar al panel y comprobar «Por atender» con las cifras de prod, el 403 de una sesión que no es del panel, y que una solicitud real suba el contador y haga llegar el correo.
