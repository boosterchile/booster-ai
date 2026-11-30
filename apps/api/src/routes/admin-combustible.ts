import type { Logger } from '@booster-ai/logger';
import { Hono } from 'hono';
import type { Db } from '../db/client.js';
import { requirePlatformAdmin } from '../middleware/require-platform-admin.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { listarAnalisisPlataforma } from '../services/analisis-combustible.js';

/**
 * Revisión de combustible en el panel de plataforma
 * (`.specs/desviacion-combustible-confiable`, plan, entrega 3a). El personal
 * de Booster ve el análisis de cada camión con todo lo que el cliente no ve:
 * candidatas sin confirmar, descartadas, capacidad a revisar, piso de
 * detección y cargas que no calzan.
 *
 *   GET /admin/plataforma/combustible
 */
const consultas = getBusinessCounter('combustible_analisis_consultas_total');

export function createAdminCombustibleRoutes(opts: { db: Db; logger: Logger }): Hono {
  const app = new Hono();

  app.get('/', async (c) => {
    const admin = requirePlatformAdmin(c);
    if (!admin.ok) {
      return admin.response;
    }
    return withBusinessSpan({ name: 'combustible.analisis_plataforma' }, async (span) => {
      const filas = await listarAnalisisPlataforma(opts.db);
      setResultAttributes(span, { 'booster.combustible.vehiculos': filas.length });
      consultas.add(1, { vista: 'plataforma' });
      return c.json({
        vehiculos: filas.map((f) => ({
          vehiculo_id: f.vehiculoId,
          patente: f.patente,
          empresa: { id: f.empresaId, nombre: f.empresaNombre },
          fuente_combustible_can: f.fuenteCombustibleCan,
          analisis: f.analisis,
        })),
      });
    });
  });

  return app;
}
