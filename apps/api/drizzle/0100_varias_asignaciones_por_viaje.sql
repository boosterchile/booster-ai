-- Migration 0100 — un viaje puede tener varias asignaciones, una sola vigente.
-- Spec: .specs/asignacion-el-generador-elige/spec.md, frente 4 parte 2 (ADR-095 §4).
--
-- CONTRACT aprobado por el PO el 2026-11-30 («Sí, varias»). Cuando un
-- transportista desiste, la carga vuelve a buscar transportista y recibe otra
-- asignación; la del que desistió queda cancelada y con `sustituida_en`
-- (migración 0099). El UNIQUE de `asignaciones.viaje_id` impedía la segunda.
--
-- No toca datos. La unicidad que importa la sigue dando el índice parcial
-- `uq_asignaciones_viaje_vigente` de la 0099 (una sola asignación no
-- sustituida por viaje): toda fila que hoy cumple el UNIQUE cumple el índice.
-- `asignaciones.oferta_id` sigue siendo único.
--
-- Rollback de código: una revisión anterior del api no escribe
-- `sustituida_en` ni tiene la ruta para desistir, así que no crea una segunda
-- asignación. Si ya existe un viaje con una asignación sustituida, la revisión
-- anterior a la 0099 no la distingue: antes de volver a esa revisión hay que
-- comprobar que `SELECT count(*) FROM asignaciones WHERE sustituida_en IS NOT
-- NULL` da cero (docs/runbooks/db-migration-rollback.md).
--
-- También agrega tres tipos de evento del viaje. Ninguna sentencia los usa
-- (nota de 0055: no se puede usar un valor de enum en la transacción que lo crea).
--
-- contract-phase: .specs/asignacion-el-generador-elige (frente 4, decisión del PO 2026-11-30)
-- Reverse manual en drizzle/down/0100_varias_asignaciones_por_viaje.down.sql.

ALTER TABLE "asignaciones" DROP CONSTRAINT IF EXISTS "asignaciones_viaje_id_key";
--> statement-breakpoint
ALTER TYPE "tipo_evento_viaje" ADD VALUE IF NOT EXISTS 'transportista_desistio';
--> statement-breakpoint
ALTER TYPE "tipo_evento_viaje" ADD VALUE IF NOT EXISTS 'no_presentacion_declarada';
--> statement-breakpoint
ALTER TYPE "tipo_evento_viaje" ADD VALUE IF NOT EXISTS 'desistimiento_resuelto';
