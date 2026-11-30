-- REVERSE-SQL MANUAL — 0098_postulaciones
-- Expand-only. Antes de aplicarla, ninguna oferta puede estar en 'postulada'
-- ni 'elegida'. Los valores agregados a tipo_evento_viaje no se quitan:
-- Postgres no permite sacar un valor de un enum.

DROP INDEX IF EXISTS uq_ofertas_viaje_empresa_postulacion_viva;

ALTER TABLE ofertas
  DROP COLUMN IF EXISTS retorno_con_carga,
  DROP COLUMN IF EXISTS postulacion_viva;
