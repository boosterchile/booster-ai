import type { Logger } from '@booster-ai/logger';
import { pendientesPanelSchema } from '@booster-ai/shared-schemas';
import { Hono } from 'hono';
import type { Db } from '../db/client.js';
import { requirePlatformAdmin } from '../middleware/require-platform-admin.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { pendientesPanel } from '../services/pendientes-panel.js';

/**
 * Lo que espera a alguien de Booster, para el Inicio del panel de
 * administración (`.specs/frente10-panel-pendientes`). Solo lectura.
 *
 *   GET /admin/plataforma/pendientes → { calculado_en, pendientes: [...] }
 *
 * Una entrada por tipo de pendiente, con su cantidad y desde cuándo espera el
 * más antiguo (en las invitaciones, cuándo vence la más próxima).
 */
const consultas = getBusinessCounter('pendientes_panel_consultas_total');

export function createAdminPendientesRoutes(opts: { db: Db; logger: Logger }): Hono {
  const app = new Hono();

  app.get('/', async (c) => {
    const admin = requirePlatformAdmin(c);
    if (!admin.ok) {
      return admin.response;
    }
    return withBusinessSpan({ name: 'pendientes_panel.leer' }, async (span) => {
      const respuesta = pendientesPanelSchema.parse(await pendientesPanel({ db: opts.db }));
      const total = respuesta.pendientes.reduce((suma, p) => suma + p.cantidad, 0);
      setResultAttributes(span, {
        'booster.pendientes_panel.total': total,
        'booster.pendientes_panel.solicitudes_acceso':
          respuesta.pendientes.find((p) => p.tipo === 'solicitudes_acceso')?.cantidad ?? 0,
      });
      consultas.add(1);
      return c.json(respuesta);
    });
  });

  return app;
}
