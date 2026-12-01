-- Migration 0098 — postulaciones de «Elijo yo».
-- Spec: .specs/asignacion-el-generador-elige/spec.md §4.1 (frente 3; ADR-095).
--
--   * ofertas.postulacion_viva: la oferta es una postulación vigente
--     ('postulada' o 'elegida'). Con ella, un índice único deja una sola
--     postulación viva por transportista y viaje. No se escribe el índice con
--     los estados nuevos porque el migrador aplica todas las migraciones
--     pendientes en una transacción, y Postgres no deja usar un valor de enum
--     en la transacción que lo crea (nota de 0055): una base nueva fallaría.
--   * ofertas.retorno_con_carga: si el matching vio al transportista yendo
--     hacia el origen. El generador lo ve al elegir. NULL = sin dato.
--   * tipo_evento_viaje: postulacion_recibida, postulacion_retirada,
--     transportista_elegido y plazo_eleccion_vencido.
--
-- Expand-only (ADR-066): dos columnas nuevas (una con valor por defecto), un
-- índice sobre una tabla chica y valores de enum al final. Ninguna sentencia
-- usa los valores nuevos. Una revisión previa del api no lee las columnas ni
-- produce los valores: el rollback de código es seguro.
-- Reverse manual en drizzle/down/0098_postulaciones.down.sql.

ALTER TABLE ofertas
  ADD COLUMN IF NOT EXISTS postulacion_viva boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS retorno_con_carga boolean;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_ofertas_viaje_empresa_postulacion_viva
  ON ofertas (viaje_id, empresa_id)
  WHERE postulacion_viva;
--> statement-breakpoint

ALTER TYPE "tipo_evento_viaje" ADD VALUE IF NOT EXISTS 'postulacion_recibida';
--> statement-breakpoint
ALTER TYPE "tipo_evento_viaje" ADD VALUE IF NOT EXISTS 'postulacion_retirada';
--> statement-breakpoint
ALTER TYPE "tipo_evento_viaje" ADD VALUE IF NOT EXISTS 'transportista_elegido';
--> statement-breakpoint
ALTER TYPE "tipo_evento_viaje" ADD VALUE IF NOT EXISTS 'plazo_eleccion_vencido';
--> statement-breakpoint

COMMENT ON COLUMN ofertas.postulacion_viva IS
  'ADR-095 §2: true mientras la oferta es una postulación vigente (postulada o elegida). Base del índice único por viaje y empresa.';
