# Rediseño, frente 5: dos servicios, una aplicación: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** una sola aplicación con menú por servicio, retornos vacíos del mes y una pantalla por tema.
**Nivel:** main; desplegado en prod el 2026-11-30 y el 2026-12-01, sin ver con sesión real.
**Siguiente paso:** ver las pantallas con sesión real.
**Te toca:** nada.

## Sin verificar

- las pantallas fusionadas con sesión real.
- cifras de retornos vacíos en prod (faltan entregas con la ventana de 48 h cerrada).

## Decisiones

- abierto: el ahorro por retorno del certificado es cero porque `factor_matching_aplicado` se calcula al confirmar la entrega; corregirlo toca ADR-021.

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

- **Menú por servicio y cambio de empresa** (#1146, en prod desde el 2026-11-30): `navGroupsForMe`, tarjeta «Servicios contratados», Booster Spot. E2E `dos-servicios.spec.ts`.
- **Retornos vacíos del mes** (#1183, #1184, #1186; `.specs/retornos-vacios/`, en prod desde el 2026-12-01): `resumirRetornos` y `GET /assignments/retornos-mes`; siempre «Estimado», sin dato no hay cifra. Aún sin cifras en prod (faltan entregas del mes con la ventana de 48 h cerrada). **Abierto**: `factor_matching_aplicado` se calcula solo al confirmar la entrega, así que el ahorro por retorno del certificado es cero; corregirlo toca ADR-021.
- **Fusión de pantallas** (`.specs/frente5-fusion-pantallas/`, D1–D5, en prod desde el 2026-12-01): Flota, Viajes y Empresa son una pantalla cada una; una sola ficha por camión (`/app/vehiculos/$id`); las direcciones viejas redirigen. Los E2E esperan `networkidle` entre cargas completas (dos seguidas pierden la sesión de Firebase). **Sin ver** con sesión real.
