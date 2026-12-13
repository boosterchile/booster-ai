# Servicios por empresa y Booster Fleet: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** una empresa transportista puede usar solo Booster Fleet, sin ofertas de carga.
**Nivel:** prod: Booster Fleet desde el 2026-11-17 y «Solo Booster Fleet» desde el 2026-11-23.
**Siguiente paso:** nada en curso.
**Te toca:** nada.

## Sin verificar

- nada

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

- **Solo Booster Fleet** (#1047, #1049, migración 0089, en prod desde el 2026-11-23): el platform-admin apaga las ofertas de carga por empresa (`empresas.recibe_ofertas_carga`). Para dejar operativo a un cliente: deshabilitar ofertas en «Configuración comercial», generar el código de activación y entregarlo (no se envía por correo), activar en `/activar` y configurar fuente de combustible y capacidad de estanque. El cobro no distingue los planes.
- **Booster Fleet** (en prod desde el 2026-11-17; `.specs/booster-fleet/`, rediseño `.specs/booster-fleet-rediseno/`): la interfaz dice «desviación de combustible», nunca «robo» (los nombres del contrato no cambian). Lectura de 7 días en tandas con tope de puntos y caché en Redis; muestra la lectura guardada (hasta 24 h) y pide la nueva. Lección: el heap del api es de ~500 MB; medir con `--max-old-space-size=512`. **Falta**: smoke con sesión de dueño, el mapa del evento con telemetría real.
