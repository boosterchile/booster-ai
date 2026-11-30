# Release request — rediseño, frente 3: el viaje por fases

**Fecha**: 2026-11-30 · America/Santiago  
**Motivo**: llevar a producción lo fusionado en `main` desde el último release (`33951d07`, run 46406418757), hasta la punta de `main` al fusionar esta solicitud.  
**Pedido**: del PO — cerrar el frente 3 de `docs/design/rediseno-2026-11-25/FRENTES.md` (sin el ahorro de la ruta ni los paneles de carta de porte y guía de despacho) con una solicitud de release a producción fusionada.

## Qué entra

- Migración **0095**, expand-only: seis columnas anulables en `asignaciones` (`entrega_posicion_estado`, `entrega_distancia_m`, `entrega_latitud`, `entrega_longitud`, `entrega_posicion_fuente`, `entrega_receptor_nombre`) y un CHECK sobre el estado. No toca datos. Reversa en `drizzle/down/0095_asignaciones_evidencia_entrega.down.sql` (#1136).
- Evidencia de posición de la entrega: al confirmar, el api compara la última posición del camión con el destino y guarda `en_destino`, `lejos`, `sin_posicion` o `sin_destino`. La entrega no se rechaza por esto. El certificado imprime «Entrega confirmada a N m del destino.» o «Entrega confirmada sin evidencia de posición.» (#1136).
- La entrega se activa al llegar: `POST /assignments/:id/llegada` y, en la pantalla del conductor, «Confirmar entrega» inactivo mientras el camión está lejos o en marcha, con la salida «Entregar sin estar en el destino» (#1136).
- El bloque superior por fase (próximo, en camino, entregado) en la pantalla del conductor, el detalle de la asignación, el detalle de la carga y el seguimiento público, que al entregar muestra la huella con su sello (#1136).
- «Confirmar retiro» en vez de «Iniciar viaje», «Incidente» durante todo el trayecto y quién recibe al confirmar (#1136).
- Documentación del handoff (esta solicitud).

## Qué no cambia

- `PRICING_V3_ACTIVATED` sigue apagado. Sin cambios de Terraform: `GEOFENCE_ENTREGA_RADIUS_M` rige con su valor por defecto (300 m).
- Las entregas ya confirmadas quedan sin dato de evidencia: sus pantallas y certificados no afirman ni niegan nada.
- El chat de texto libre sigue igual. Los mensajes cortos, la foto de la entrega y el mapa único quedan fuera (`.specs/viaje-por-fases/spec.md` §4).

## Qué mirar tras el deploy

- En los registros del api, `Drizzle migrate() complete` con la 0095, sin `runMigrations failed`.
- En solo lectura: `SELECT count(*) FROM asignaciones WHERE entrega_posicion_estado IS NOT NULL` = 0 hasta la primera entrega.
- Si la web se despliega antes que el api: «Confirmar entrega» queda activo (la consulta de llegada falla y no hay con qué comprobar) y la entrega se confirma como antes.
- Un viaje con Teltonika en camino: «Confirmar entrega» inactivo lejos del destino y activo al llegar detenido. Los destinos sin coordenadas (viajes anteriores a la geocodificación) dejan el botón activo y la entrega sale «sin evidencia de posición».

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
