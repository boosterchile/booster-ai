-- Migration 0097 — modelo de la asignación en que el generador elige.
-- Spec: .specs/asignacion-el-generador-elige/spec.md §4.1 (frente 2; ADR-095,
-- aceptada por el PO el 2026-11-30).
--
-- Deja listo el modelo de las cuatro formas de asignar y del desistimiento del
-- transportista. Ningún flujo lo usa todavía: los frentes 3 a 6 de la spec.
--
--   * viajes: forma_asignacion (por defecto 'automatica', la de siempre),
--     plazo_eleccion_hasta, invitados_max, precio_maximo_clp,
--     transportista_invitado_empresa_id y forma_si_no_acepta.
--   * estado_viaje gana 'esperando_eleccion'; estado_oferta gana 'postulada',
--     'elegida' y 'retirada'.
--   * empresas.spot_suspendida_hasta.
--   * tabla desistimientos_transportista.
--
-- Expand-only (ADR-066): columnas nuevas nulas o con valor por defecto, valores
-- de enum nuevos y una tabla nueva. Las cargas existentes quedan en
-- 'automatica' y nada cambia para ellas. Una revisión previa del api no lee
-- las columnas ni produce los valores: el rollback de código es seguro.
--
-- Ninguna sentencia de esta migración usa los valores nuevos de los enums (ver
-- la nota de transacciones de 0055). Por eso el índice único de una oferta
-- viva por viaje y empresa NO se amplía acá a 'postulada' y 'elegida': va en
-- la migración del frente 3, que es el primero que escribe esos valores.
-- ofertas.precio_propuesto_clp sigue NOT NULL: aceptar nulo es del frente 6.
--
-- Reverse manual en drizzle/down/0097_asignacion_el_generador_elige.down.sql.

ALTER TABLE viajes
  ADD COLUMN IF NOT EXISTS forma_asignacion varchar(20) NOT NULL DEFAULT 'automatica',
  ADD COLUMN IF NOT EXISTS plazo_eleccion_hasta timestamp with time zone,
  ADD COLUMN IF NOT EXISTS invitados_max integer,
  ADD COLUMN IF NOT EXISTS precio_maximo_clp integer,
  ADD COLUMN IF NOT EXISTS transportista_invitado_empresa_id uuid REFERENCES empresas(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS forma_si_no_acepta varchar(20);
--> statement-breakpoint

ALTER TABLE viajes
  ADD CONSTRAINT chk_viajes_forma_asignacion
    CHECK (forma_asignacion IN ('automatica', 'elijo_yo', 'pido_ofertas', 'directa')),
  ADD CONSTRAINT chk_viajes_forma_si_no_acepta
    CHECK (forma_si_no_acepta IS NULL OR forma_si_no_acepta IN ('automatica', 'elijo_yo', 'pido_ofertas')),
  ADD CONSTRAINT chk_viajes_invitados_max
    CHECK (invitados_max IS NULL OR invitados_max > 0),
  ADD CONSTRAINT chk_viajes_precio_maximo
    CHECK (precio_maximo_clp IS NULL OR precio_maximo_clp > 0);
--> statement-breakpoint

ALTER TYPE "estado_viaje" ADD VALUE IF NOT EXISTS 'esperando_eleccion' AFTER 'ofertas_enviadas';
--> statement-breakpoint
ALTER TYPE "estado_oferta" ADD VALUE IF NOT EXISTS 'postulada';
--> statement-breakpoint
ALTER TYPE "estado_oferta" ADD VALUE IF NOT EXISTS 'elegida';
--> statement-breakpoint
ALTER TYPE "estado_oferta" ADD VALUE IF NOT EXISTS 'retirada';
--> statement-breakpoint

ALTER TABLE empresas
  ADD COLUMN IF NOT EXISTS spot_suspendida_hasta timestamp with time zone;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS desistimientos_transportista (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asignacion_id uuid NOT NULL REFERENCES asignaciones(id) ON DELETE RESTRICT,
  viaje_id uuid NOT NULL REFERENCES viajes(id) ON DELETE RESTRICT,
  empresa_id uuid NOT NULL REFERENCES empresas(id) ON DELETE RESTRICT,
  desistido_en timestamp with time zone NOT NULL DEFAULT now(),
  desistido_por uuid REFERENCES usuarios(id) ON DELETE RESTRICT,
  tardio boolean NOT NULL,
  no_presentacion boolean NOT NULL DEFAULT false,
  causa varchar(40),
  causa_detalle text,
  evidencia_ruta text,
  evidencia_subida_en timestamp with time zone,
  resolucion varchar(20),
  resuelto_por uuid REFERENCES usuarios(id) ON DELETE RESTRICT,
  resuelto_en timestamp with time zone,
  CONSTRAINT chk_desistimientos_causa
    CHECK (causa IS NULL OR causa IN ('averia_o_accidente_vehiculo', 'orden_de_autoridad', 'corte_de_ruta', 'enfermedad_o_accidente_conductor')),
  CONSTRAINT chk_desistimientos_resolucion
    CHECK (resolucion IS NULL OR resolucion IN ('pendiente', 'acreditada', 'rechazada'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS uq_desistimientos_asignacion
  ON desistimientos_transportista (asignacion_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_desistimientos_empresa_fecha
  ON desistimientos_transportista (empresa_id, desistido_en);
--> statement-breakpoint

COMMENT ON COLUMN viajes.forma_asignacion IS
  'ADR-095 §1: automatica (asigna el primero que acepta), elijo_yo, pido_ofertas o directa.';
--> statement-breakpoint
COMMENT ON TABLE desistimientos_transportista IS
  'ADR-095 §4: una fila por cada vez que un transportista deja un viaje asignado o no se presenta. Base del conteo de tardíos de los últimos 90 días.';
