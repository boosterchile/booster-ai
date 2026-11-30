-- Migration 0095 — asignaciones: evidencia de posición de la entrega.
-- Spec: .specs/viaje-por-fases/spec.md §3.1 (rediseño, frente 3; objetivo del
-- PO del 2026-11-30).
--
-- Al confirmar la entrega, el api compara la última posición conocida del
-- camión con el destino del viaje y guarda el resultado. Solo `en_destino` es
-- evidencia de posición; en los otros tres estados el certificado declara
-- «sin evidencia de posición». NULL = entrega anterior a esta regla o viaje
-- todavía sin entregar: ni se afirma ni se niega.
--
-- Expand-only (ADR-066): ADD COLUMN anulables, sin valor por defecto ni
-- reescritura de filas. Una revisión previa del api ignora las columnas.
-- Reverse manual en drizzle/down/0095_asignaciones_evidencia_entrega.down.sql.

ALTER TABLE asignaciones
  ADD COLUMN IF NOT EXISTS entrega_posicion_estado varchar(20),
  ADD COLUMN IF NOT EXISTS entrega_distancia_m integer,
  ADD COLUMN IF NOT EXISTS entrega_latitud numeric(10, 7),
  ADD COLUMN IF NOT EXISTS entrega_longitud numeric(10, 7),
  ADD COLUMN IF NOT EXISTS entrega_posicion_fuente varchar(20),
  ADD COLUMN IF NOT EXISTS entrega_receptor_nombre varchar(120);
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_asignaciones_entrega_posicion_estado'
  ) THEN
    ALTER TABLE asignaciones
      ADD CONSTRAINT ck_asignaciones_entrega_posicion_estado
      CHECK (
        entrega_posicion_estado IS NULL
        OR entrega_posicion_estado IN ('en_destino', 'lejos', 'sin_posicion', 'sin_destino')
      );
  END IF;
END $$;
--> statement-breakpoint

COMMENT ON COLUMN asignaciones.entrega_posicion_estado IS
  'Evidencia de posición al confirmar la entrega: en_destino (hay evidencia), lejos, sin_posicion o sin_destino (sin evidencia). NULL = sin dato.';
--> statement-breakpoint

COMMENT ON COLUMN asignaciones.entrega_distancia_m IS
  'Metros entre la posición usada al confirmar la entrega y el destino del viaje. NULL si falta alguno de los dos.';
--> statement-breakpoint

COMMENT ON COLUMN asignaciones.entrega_receptor_nombre IS
  'Nombre de quien recibió la carga, anotado por el conductor al confirmar (opcional).';
