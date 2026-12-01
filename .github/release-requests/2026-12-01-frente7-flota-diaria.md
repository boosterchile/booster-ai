# Release request — frente 7 del rediseño: Flota como herramienta diaria

**Fecha**: 2026-12-01 · America/Santiago  
**Motivo**: llevar a producción lo fusionado en `main` desde el último release (`f58ba827`, run 46645106730), hasta la punta de `main` al fusionar esta solicitud.  
**Pedido**: del PO — goal del 2026-12-01 sobre el frente 7 de `docs/design/rediseno-2026-11-25/FRENTES.md` (spec `.specs/frente7-flota-diaria/`).

Sin migraciones ni Terraform: `git diff --stat f58ba827..origin/main -- apps/api/drizzle infrastructure` no devuelve nada.

## Qué entra

### Frente 7

- **Subir un documento desde Flota en tres pasos** (#1191): pantalla `/app/flota/documentos/subir`; «Subir documento» en cada pendiente de la tarjeta Documentos y de la vista Documentos. Guarda con las rutas de siempre (`POST /documentos/vehiculo/:id` y `/documentos/conductor/:id`).
  - Cambio de comportamiento del API: una licencia de conducir con vencimiento posterior al de la ficha del conductor actualiza la fecha de la ficha.
  - No sube el archivo a Booster: tipo, fechas y enlace externo opcional, como hoy.
- **El equipo Teltonika se gestiona en la ficha del camión** (#1194): «Dispositivos» sale del menú y de los accesos del Inicio; `/app/admin/dispositivos` lleva a `/app/vehiculos`; la sección de la ficha se llama «Equipo Teltonika». El API no cambia.
- **Viaje propio hasta el certificado** (#1193): prueba E2E y siembra; en la aplicación solo cambia el mensaje del rechazo por generador sin vínculo.

### De otro frente, ya en `main` y sin desplegar

- **Mis cargas dice qué pasa ahora con cada carga activa** (#1192, de otra sesión; su handoff es #1195). No es de este pedido; sale con él. El resumen es el de su PR.

## Qué no cambia

- Las banderas: `PRICING_V3_ACTIVATED` y `ASIGNACION_FORMAS_ACTIVAS` quedan como están.
- El cálculo de documentos pendientes (`calcularDocumental`) y la emisión del certificado.
- `/admin/dispositivos-pendientes` sigue existiendo para el panel de plataforma.

## Pendiente fuera de este release

- **`terraform apply` del Scheduler `cierre-plazos-asignacion`** (#1160), según el handoff. Lo corre el PO.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen nueva al 100 %, sin respuestas 5xx. La entrada ERROR del gateway SMS al arrancar es la conocida. No debe aparecer `Drizzle migrate()` aplicando migraciones nuevas.
- Con sesión de dueño de una transportista: en Flota, cada documento pendiente tiene «Subir documento»; al guardar uno con fecha a más de 30 días, la cifra de pendientes baja en uno en Flota y en el Inicio.
- En la ficha de un camión, la sección «Equipo Teltonika» dentro de Configuración; `/app/admin/dispositivos` lleva a la lista de camiones.
- Nada de esto se vio con sesión real: lo cubren los E2E con datos sembrados.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
