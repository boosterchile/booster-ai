# Rediseño, frentes 1, 2, 3 y 8: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** una sola verdad por dato, sello y cierre, viaje por fases y sistema visual.
**Nivel:** main; los cuatro desplegados en prod entre el 2026-11-25 y el 2026-11-30.
**Siguiente paso:** T10-05: un viaje real con IO 83 y cobertura ≥ 95 %, que coordina operación.
**Te toca:** nada.

## Sin verificar

- frente 3 con sesión real.

## Decisiones

- 2026-11-30: el ahorro de la ruta ecoeficiente queda fuera (PO).
- no encender `PRICING_V3_ACTIVATED` hasta cerrar los frentes 3, 4 y 5 de `.specs/comision-dentro-del-precio/`.

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

- **Frente 1, una sola verdad** (2026-11-25, `.specs/una-sola-verdad-por-dato/`): formateador único de emisiones, umbral de anonimato de 1 camión (ADR-096), `calcularDocumental` único. E2E `una-sola-verdad.spec.ts`.
- **Frente 2, sello y cierre** (2026-11-26, `.specs/sello-huella-toda-la-web/`, `.specs/frente2-cierre/`, migraciones 0090 a 0092): toda cifra de emisiones con `CifraHuella`/`TotalHuella`; viaje propio certificable; «Pedir a Booster» (`/app/platform-admin/solicitudes`): la fuente CAN la escribe Booster al resolver, porque la impersonación no escribe en empresas reales. **Pendiente**: T10-05 (viaje real ≥ 10 km y 5 L con IO 83 y cobertura ≥ 95 %, lo coordina operación).
- **Frente 3, viaje por fases** (2026-11-30, #1136 y #1138 a #1141, migraciones 0095 y 0096): evidencia de posición de la entrega (300 m; nunca rechaza), `POST /assignments/:id/llegada`, `BloqueFase`, mensajes cortos al conductor, un solo mapa por pantalla, foto de la entrega (bucket `delivery-evidence-prod`) y datos para la guía de despacho. **Sin ver** con sesión real. Lección: el `apply` corrió durante el canary y la promoción llevó el 100 % a la revisión con la variable; lo seguro sigue siendo aplicar con el deploy terminado.
- **Frente 8, sistema visual** (2026-11-26): botón verde, «Medido» solo para `primario_verificable`, menú superior, `scripts/lint-botones.mjs` y regresión visual (12 capturas; se regeneran desde el artefacto `e2e-conductor-report` del CI Linux). Lección: un `sr-only` dentro de una fila con `overflow-x-auto` necesita un contenedor `relative`.
- **No construido**: ahorro de la ruta ecoeficiente, fuera por decisión del PO del 2026-11-30 (Routes API en Chile no da ruta de menor consumo ni litros; `fuelL` siempre nulo); carta de porte (frente 8 de `.specs/comision-dentro-del-precio/`).

**Plan del rediseño**: [`docs/design/rediseno-2026-11-25/`](../../docs/design/rediseno-2026-11-25/README.md). **No encender `PRICING_V3_ACTIVATED`** hasta cerrar los frentes 3, 4 y 5 de `.specs/comision-dentro-del-precio/` (la liquidación suma la comisión encima del precio publicado).
