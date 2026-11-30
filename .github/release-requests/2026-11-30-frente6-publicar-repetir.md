# Release request — rediseño, frente 6: publicar desde lugares guardados y repetir una carga

**Fecha**: 2026-11-30 · America/Santiago  
**Motivo**: llevar a producción lo fusionado en `main` desde el último release (`951048b4`, run 46473586264), hasta la punta de `main` al fusionar esta solicitud.  
**Pedido**: del PO — cerrar el frente 6 de `docs/design/rediseno-2026-11-25/FRENTES.md` con una solicitud de release a producción fusionada.

## Qué entra

- **Frente 6** (#1152; spec `.specs/frente6-publicar-repetir/`):
  - Publicar una carga parte por los lugares guardados: el retiro y la entrega se eligen entre las sucursales y las direcciones de cargas anteriores, sin escribirlas. «Otra dirección» abre el selector de siempre. Una empresa sin sucursales ni cargas ve el formulario como antes.
  - El formulario queda en tres pasos y muestra un resumen antes de publicar. El botón pasa de «Crear carga» a «Publicar carga».
  - Repetir una carga: «Repetir esta carga» en la carga entregada y el bloque «Repetir una carga» en el Inicio del generador. Copia todo salvo la referencia y propone el retiro para mañana a las mismas horas.
  - Sucursales: «Publicar desde aquí» y la lista de lugares de entrega frecuentes.
  - API, solo agrega: `GET /trip-requests-v2/lugares-usados` y las coordenadas de origen y destino en `GET /trip-requests-v2/:id`.
  - Prueba E2E `publicar-y-repetir.spec.ts`.
- **#1079** y **#1150**, ya en `main` y sin desplegar: la siembra de usuarios de prueba y el arreglo del inicio de sesión del E2E de staging. No corren en producción.
- **#1153**: la spec de ADR-095 («el generador elige»), en borrador. Solo documentación.
- Documentación del handoff (#1148, #1149, #1154 y esta solicitud).

## Qué no cambia

- Sin migraciones y sin Terraform.
- El matching y la asignación no se tocan: publicar sigue por `POST /trip-requests-v2`.
- `PRICING_V3_ACTIVATED` sigue apagado.
- Los permisos de cada pantalla son los mismos.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen nueva al 100 %; sin `runMigrations failed` (no hay migración nueva).
- Con una cuenta de generador que tenga una sucursal o cargas anteriores: abrir «Crear carga» y comprobar que retiro y entrega se pueden elegir de la lista.
- En una carga entregada: «Repetir esta carga» abre el formulario con todo copiado.
- El contador `lugares_usados_consultas_total` y el span `cargas.lugares_usados` del api.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
