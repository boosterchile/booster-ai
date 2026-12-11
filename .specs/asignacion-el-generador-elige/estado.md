# Elegir transportista: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** el generador elige cómo se asigna su carga: «Elijo yo», «Directa» o «Pido ofertas».
**Nivel:** main; frentes 0 a 7 desplegados en prod desde el 2026-12-01, con las tres formas apagadas.
**Siguiente paso:** construir los avisos de §4.5 (frentes 3 a 6).
**Te toca:** `terraform apply` del Scheduler `cierre-plazos-asignacion` (#1160); encender las formas en `ASIGNACION_FORMAS_ACTIVAS`.

## Sin verificar

- sin el `apply`, nadie llama a `POST /admin/jobs/cerrar-plazos-asignacion`.

## Decisiones

- 2026-11-30: spec aceptada con diez decisiones en §9 (PO).
- «Pido ofertas» exige además `PRICING_V3_ACTIVATED`.

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

**Elegir transportista** (`.specs/asignacion-el-generador-elige/`, aceptada por el PO el 2026-11-30, diez decisiones en §9). Frentes 0 a 7 en prod desde el 2026-12-01:

- 0: comisión máxima 50 % (#1158). 1: `POST /admin/jobs/cerrar-plazos-asignacion` expira cargas con la ventana de retiro vencida (#1160; **sin el `apply` nadie la llama**). 2: modelo y migración 0097 (#1162).
- 3 «Elijo yo» (#1165, 0098), 5 «Directa» (#1179) y 6 «Pido ofertas» (#1187, 0101): **apagados** mientras `ASIGNACION_FORMAS_ACTIVAS` no los liste (lo enciende el PO); «Pido ofertas» exige además `PRICING_V3_ACTIVATED`. El E2E corre con `elijo_yo,directa` (`e2e-pr.yml`); `pido-ofertas.spec.ts` se salta en CI.
- 4 desistimiento (#1170 con la **migración 0100 de contrato**, #1173). 7 Mis cargas con «qué pasa ahora» (#1192).
- **Faltan** los avisos de §4.5 (frentes 3 a 6). **Fuera**: mapa y huella antes de publicar, carta de porte, lugares editables, borradores.
