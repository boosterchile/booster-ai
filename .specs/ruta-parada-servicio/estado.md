# Ruta, parada y servicio (etapa 2): estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** un camión con varias paradas y servicios en una sola ruta (ADR-088, ADR-089 y ADR-090).
**Nivel:** spec aceptada; sin código al 2026-11-11 (último estado registrado).
**Siguiente paso:** empezar las ocho partes de la spec (§7) cuando el PO lo pida.
**Te toca:** nada.

## Sin verificar

- nada

## Decisiones

- 2026-11-10: el PO acepta las doce decisiones de ADR-088, ADR-089 y ADR-090 y las de la spec, y el frente entra fuera de slot.

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

**Por qué:** pedido explícito del PO. El 2026-11-10 aceptó las doce decisiones de ADR-088, ADR-089 y ADR-090 y las de la spec, y el mismo día decidió que este frente entra fuera de slot. El modelo actual, un viaje igual a un camión, no representa un camión con cargas de varios generadores.

**Cómo entra:** pedido del PO en el mensaje, excepción a la regla 1. Los tres slots de la fase A siguen como están. Spec en `.specs/ruta-parada-servicio/spec.md`.

**Terminado cuando:** se cumplen los criterios de `.specs/ruta-parada-servicio/spec.md` §10 y sus ocho partes (§7) están en producción. Las partes 5 a 7 salen en el mismo release que el reparto de huella de ADR-089.

**Estado al 2026-11-11:** las tres specs están aceptadas (`ruta-parada-servicio`, `matching-desde-la-carga`, `huella-consolidada`). Sin código.

**Fuera de alcance:** transbordo, optimización automática del orden de paradas, rutas con más de una empresa transportista, más de una unidad de arrastre y sugerencia de agrupaciones (spec §8).
