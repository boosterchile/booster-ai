# Release request — rediseño, frente 5: fusión de pantallas

**Fecha**: 2026-11-30 · America/Santiago  
**Motivo**: llevar a producción lo fusionado en `main` desde el último release (`0351cc44`, run 46502426777), hasta la punta de `main` al fusionar esta solicitud.  
**Pedido**: del PO — liberar las cuatro entregas de `.specs/frente5-fusion-pantallas/spec.md`.

## Qué entra

### Fusión de pantallas (frente 5)

- **Empresa en una pantalla** (#1157): Zonas es una tarjeta con el editor en un diálogo y Equipo una sección. `/app/zonas` y `/app/equipo` redirigen. La entrada Empresa del menú la ve todo operador; quien no administra la ve en solo lectura.
- **Viajes en una pantalla** (#1163): `/app/viajes` con las vistas Hoy, Próximos, Entregados y Pagos. `/app/servicios` y `/app/liquidaciones` redirigen. Rutas es una acción y Cobra hoy un enlace desde Pagos. Cada viaje dice si es de Booster Spot o propio.
  - **API, solo lectura**: `GET /assignments?estado=entregados` (los 50 más recientes) y, en cada viaje, `trip.origen_alta`, `delivered_at` y `huella` con su presentación. Sin `estado` responde los mismos viajes de antes con esos campos agregados.
- **Flota en una pantalla** (#1164): `/app/flota` con las vistas Combustible, Documentos, Mantenciones y Mapa sobre el panel por severidad; quien no ve el panel entra al mapa. `/app/cumplimiento` redirige, y `/app/booster-fleet` también salvo como Inicio de una empresa con Booster Fleet solo. Dispositivos se abre desde Empresa. Referencias visuales de Flota y del Inicio de Booster Fleet aprobadas por el PO.
- **Una sola ficha de camión** (#1169): `/app/vehiculos/$id` une el resumen, la parte de Booster Fleet y la configuración. `/app/booster-fleet/vehiculos/$id` redirige. Los trayectos pasan a `/app/vehiculos/$id/trayectos` y se retira la lista de trayectos de toda la flota; `/app/trayectos` lleva a los del camión indicado o a la lista de camiones.
- **Cambio de empresa**: ya no devuelve al Inicio a quien pulsó otra pantalla mientras cambiaba (#1164).

### De otros frentes, ya en `main` y sin desplegar

Este release los lleva también. No son de este pedido; el resumen sale del handoff y de la descripción de cada PR.

- **Asignación en que el generador elige** (ADR-095, `.specs/asignacion-el-generador-elige/`): comisión máxima de 50 % (#1158); cierre de cargas sin transportista al fin de su ventana (#1160); el modelo (#1162); «Elijo yo» (#1165), **apagado** mientras `ASIGNACION_FORMAS_ACTIVAS` esté vacío; y la asignación consultada por un solo punto (#1168), que según su PR no cambia comportamiento.
- **Migraciones 0097, 0098 y 0099**, de esos PR. Sus encabezados las declaran de expansión: columnas y tablas nuevas, valores nuevos de enum y un índice único parcial. Cada una tiene su reversa en `drizzle/down/`.
- Documentación y runbooks (#1156, #1159, #1161, #1166).

## Qué no cambia

- `PRICING_V3_ACTIVATED` sigue apagado. `ASIGNACION_FORMAS_ACTIVAS` sigue vacío: publicar una carga funciona como hoy.
- Los permisos del API. La fusión de pantallas no cambia quién ve qué, salvo la entrada Empresa del menú, que ahora ven también el despachador y el visualizador (antes veían Equipo).
- Ninguna dirección de la aplicación deja de responder: las anteriores redirigen a su reemplazo.
- Sin cambios de Terraform por la fusión de pantallas.

## Pendiente fuera de este release

- **`terraform apply` del Scheduler `cierre-plazos-asignacion`** (#1160; una alta, sin IAM). Sin él nadie llama a `POST /admin/jobs/cerrar-plazos-asignacion` y las cargas no expiran solas; el resto funciona. Lo corre el PO.

## Qué mirar tras el deploy

- En los registros del api, `Drizzle migrate() complete` con las migraciones 0097, 0098 y 0099, sin `runMigrations failed`.
- Los 8 servicios en la imagen nueva al 100 %, sin respuestas 5xx. La entrada ERROR del gateway SMS al arrancar es la conocida.
- **Comisión máxima de 50 %** (#1158): comprobar que la configuración comercial vigente la cumple; no se verificó al preparar esta solicitud.
- Con sesión de dueño de una transportista:
  - Flota, Viajes y Empresa abren una pantalla cada una, sin fila de pestañas.
  - En Flota, la patente de un camión abre su ficha en `/app/vehiculos/…`, con la semana, los documentos y la configuración en la misma página.
  - En Viajes, la vista Entregados lista los entregados con su huella y su sello. Con datos reales no se ha visto: en las pruebas E2E esa vista corre vacía.
- Una dirección anterior, por ejemplo `/app/cumplimiento`, lleva a la vista Documentos de Flota.
- Si la web se despliega antes que el api, la vista Entregados de Viajes muestra viajes en curso durante esos minutos (el api anterior ignora `estado`); Hoy y Próximos no se afectan.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
