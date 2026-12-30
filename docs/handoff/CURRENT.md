# Estado actual — Booster AI

Actualizado: 2026-12-23. Índice: una fila por frente; el estado de cada uno vive en su `estado.md`.
Contrato: `CLAUDE.md`. Operación de prod, staging y releases recientes: [`operacion.md`](operacion.md).

**Prod**: `42ea2d10` (2026-12-23 14:52, solicitud #1378): jamming sin ruido, informe de recorrido y Flota con el Teltonika; antes, `814f082f` (#1366).
**`main`**: prod más este registro del release y Sentry por entorno.
**Terraform**: staging y prod aplicados el 2026-12-23 (alertas de jamming); el plan de prod queda sin diferencias.

| Frente | Nivel | Te toca | Detalle |
|---|---|---|---|
| Alertas de choque y jamming | en prod, sin ver un caso confirmado | nada | [estado](../../.specs/alerta-jamming-sin-ruido/estado.md) |
| Combustible | prod (v12) | resolver 3 desviaciones (D3) | [estado](../../.specs/combustible/estado.md) |
| Cambio de cuenta (#1296) | main, desplegado sin ver | nada | [estado](../../.specs/cambio-de-cuenta-mismo-navegador/estado.md) |
| Despliegue endurecido (#1327) | prod, runbook completo | — | [estado](../../.specs/despliegue-endurecido/estado.md) |
| Defectos del recorrido 12-08 | prod (#1299) | nada | [estado](../../.specs/defectos-recorrido-2026-12-08/estado.md) |
| Restablecer la clave | main, desplegado sin ver | nada | [estado](../../.specs/restablecer-clave-panel/estado.md) |
| Frente 9: conductor | main, desplegado sin ver | nada | [estado](../../.specs/frente9-conductor/estado.md) |
| Frente 10: panel pendientes | main, desplegado sin ver | nada | [estado](../../.specs/frente10-panel-pendientes/estado.md) |
| Costos de diciembre (#1328) | main | ver la primera noche de staging | [estado](../../.specs/costos-diciembre/estado.md) |
| Deploy nocturno por Scheduler | staging verificado | Rotar el token antes de que venza | [estado](../../.specs/staging-deploy-scheduler/estado.md) |
| Frente 4: alta al primer viaje | prod hasta el enlace | nada | [estado](../../.specs/frente4-alta-primer-viaje/estado.md) |
| Frente 7: Flota diaria | main, desplegado sin ver | nada | [estado](../../.specs/frente7-flota-diaria/estado.md) |
| Frente 6: publicar y repetir | main, desplegado sin ver | nada | [estado](../../.specs/frente6-publicar-repetir/estado.md) |
| Elegir transportista | main, formas apagadas | `apply` de #1160; encender formas | [estado](../../.specs/asignacion-el-generador-elige/estado.md) |
| MFA de admins (#1329) | prod, TOTP opcional con interruptor, flag off | nada | [estado](../../.specs/mfa-admin-plataforma/estado.md) |
| Frente 5: dos servicios | main, desplegado sin ver | nada | [estado](../../.specs/frente5-dos-servicios/estado.md) |
| Frentes 1, 2, 3 y 8 | main, desplegados | nada | [estado](../../.specs/rediseno-frentes-1-2-3-8/estado.md) |
| Vista en vivo: motor y zoom | main, desplegado sin ver | nada | [estado](../../.specs/indicador-motor-en-vivo/estado.md) |
| Booster Fleet y servicios | prod | nada | [estado](../../.specs/booster-fleet/estado.md) |
| Certificados | prod (reemisión) | nada | [estado](../../.specs/certificados/estado.md) |
| Huella: fuente única (#1330) | prod | nada | [estado](../../.specs/huella-fuente-unica/estado.md) |
| Alta desde el panel | main, condición 1 sin cumplir | nada | [estado](../../.specs/alta-desde-panel-admin/estado.md) |
| Ruta, parada y servicio | spec aceptada, sin código | nada | [estado](../../.specs/ruta-parada-servicio/estado.md) |
| Informe de recorrido (#1338, #1340) | 1–2 en prod sin ver; entrega 3 en código | entrega 4 | [estado](../../.specs/informe-recorrido-descargable/estado.md) |
| VIN en la ficha del camión | entregas 1 y 2 en main; carga de 7 VIN en código | visto en el PR | [estado](../../.specs/vin-ficha-camion/estado.md) |
| Roles del personal de Booster | entrega 1 en PR (regla, guard, migración 0105) | entrega 2 | [estado](../../.specs/roles-personal-booster/estado.md) |
| Entrar como un usuario: regla única | código, PR en borrador | visto para fusionar | [estado](../../.specs/entrar-como-usuario-regla-personal/estado.md) |
| Aprovechar el Teltonika | entregas 1 a 3 en main; 4 (mantenciones) y 5 (alertas) en código | nada | [estado](../../.specs/aprovechar-teltonika/estado.md) |
| Programa TRL 10 | 11 de 30 criterios | E2 a E8 | [estado](../../.specs/trl10/estado.md) |
| Sentry: ruido de red y sourcemaps | main al fusionar | aprobar el release | [estado](../../.specs/sentry-ruido-red-y-sourcemaps/estado.md) |

## Esperan al PO

1. `terraform apply` del Scheduler `cierre-plazos-asignacion` (#1160; una alta, sin IAM). Elegir transportista.
2. Resolver desde el panel las tres desviaciones del borde de la ventana (D3). Combustible.
3. Encender las formas de asignación en `ASIGNACION_FORMAS_ACTIVAS`. Elegir transportista.
4. Fijar el plazo de respuesta de Solicitar acceso («Atrasadas» depende de él). Frentes 4 y 10.
5. Corregir la capacidad declarada del camión que queda 20 % sobre sus datos. Combustible.
6. E2 a E8 del score de producto. Programa TRL 10.

## Sin verificar en prod

- Cambio de cuenta y defectos del recorrido con cuentas reales.
- Restablecer la clave: un correo real y el panel.
- Frente 9 en un teléfono con sesión de conductor; frente 10 con las cifras de prod.
- Frente 4: crear la empresa con el enlace, código nuevo y «Tu primer viaje».
- Frentes 5, 6 y 7 con sesión real; una subida de documento.
- Combustible: «Desviaciones guardadas», un PDF descargado y el contador del panel.
- Desde el 2026-12-16: ninguna fila «sin datos» en el borde de la ventana (combustible).
- Vista en vivo: «En marcha» y el mapa de un trayecto corto.
- Un certificado emitido con factores versionados; el panel de costos del platform-admin.
