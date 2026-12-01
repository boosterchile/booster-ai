-- Migration 0102 — solicitudes_booster: tipo «configurar_equipo_combustible».
-- Spec: .specs/fuente-combustible-por-datos/spec.md, D3 (aceptada por el PO el
-- 2026-12-01).
--
-- La fuente de combustible se detecta desde los datos: la empresa ya no pide
-- que Booster elija una fuente, sino que configure el equipo Teltonika para que
-- envíe combustible. Las solicitudes viejas conservan su tipo.
--
-- Reescribe la restricción con un valor más: la nueva es más laxa que la que
-- reemplaza y toda fila que hoy cumple una cumple la otra. No toca filas.
-- Rollback de la revisión Cloud Run seguro: una versión previa del api no
-- produce el valor nuevo. El guard check-migration-safety marca cualquier
-- DROP CONSTRAINT; el marcador de abajo lo declara, como en 0087. Reverso
-- manual en down/.
--
-- contract-phase: .specs/fuente-combustible-por-datos (D3; no contrae: amplía el CHECK)

ALTER TABLE "solicitudes_booster" DROP CONSTRAINT IF EXISTS "chk_solicitudes_booster_tipo";
--> statement-breakpoint
ALTER TABLE "solicitudes_booster" ADD CONSTRAINT "chk_solicitudes_booster_tipo"
  CHECK (tipo IN ('configurar_fuente_combustible', 'configurar_equipo_combustible'));
