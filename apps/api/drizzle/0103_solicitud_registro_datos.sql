-- Migration 0103 — solicitudes_registro: qué hace, empresa y teléfono.
-- Spec: .specs/frente4-alta-primer-viaje/spec.md §1 (frente 4 del rediseño).
--
-- Solicitar acceso pregunta qué hace la persona (envía o transporta carga), su
-- empresa y su teléfono, y el aviso a los administradores los muestra.
--
-- Expand-only (ADR-066): un enum nuevo y tres columnas anulables. No toca
-- filas: las solicitudes anteriores quedan con los tres datos en NULL. Una
-- revisión previa del api no lee ni escribe las columnas: el rollback de
-- código es seguro. Reverso manual en drizzle/down/0103_solicitud_registro_datos.down.sql.

CREATE TYPE "tipo_solicitante_registro" AS ENUM ('envia_carga', 'transporta_carga');
--> statement-breakpoint
ALTER TABLE "solicitudes_registro" ADD COLUMN "tipo_solicitante" "tipo_solicitante_registro";
--> statement-breakpoint
ALTER TABLE "solicitudes_registro" ADD COLUMN "empresa_nombre" varchar(200);
--> statement-breakpoint
ALTER TABLE "solicitudes_registro" ADD COLUMN "telefono" varchar(20);
