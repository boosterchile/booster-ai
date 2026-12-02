import type { Logger } from '@booster-ai/logger';
import type { PrimerViajeRespuesta } from '@booster-ai/shared-schemas';
import { Hono } from 'hono';
import type { Db } from '../db/client.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { primerViajeDeEmpresa } from '../services/primer-viaje.js';
import type { UserContext } from '../services/user-context.js';

const primerViajeConsultasCounter = getBusinessCounter('primer_viaje_consultas_total');

/**
 * `GET /me/primer-viaje` (`.specs/frente4-alta-primer-viaje` §5): los pasos de
 * la empresa activa hacia su primer viaje con certificado. Solo lee.
 *
 * La empresa sale de la membresía activa (`userContext`), nunca del cliente.
 * Una membresía sin empresa (organización stakeholder) o una empresa que no
 * opera ni como transportista ni como generador no tiene pasos: 403.
 */
export function createMePrimerViajeRoutes(opts: {
  db: Db;
  logger: Logger;
  /** Para pruebas: reemplaza la lectura de la base. */
  leer?: typeof primerViajeDeEmpresa;
}): Hono {
  const app = new Hono();
  const leer = opts.leer ?? primerViajeDeEmpresa;

  app.get('/', async (c) => {
    const userContext = c.get('userContext') as UserContext | undefined;
    const activa = userContext?.activeMembership;
    if (!userContext || !activa) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    const empresaId = activa.membership.empresaId;
    if (!empresaId) {
      return c.json({ error: 'forbidden', code: 'no_es_empresa' }, 403);
    }
    const respuesta = await withBusinessSpan(
      { name: 'primer_viaje.consulta', attributes: { 'booster.empresa_id': empresaId } },
      async (span): Promise<PrimerViajeRespuesta | null> => {
        const r = await leer({
          db: opts.db,
          empresa: {
            id: empresaId,
            isTransportista: activa.empresa.isTransportista,
            isGeneradorCarga: activa.empresa.isGeneradorCarga,
          },
        });
        setResultAttributes(span, {
          'booster.primer_viaje.tipo': r?.tipo ?? 'sin_operacion',
          'booster.primer_viaje.pasos_hechos': r?.pasos.filter((p) => p.hecho).length,
          'booster.primer_viaje.completo': r?.completo,
        });
        return r;
      },
    );
    if (!respuesta) {
      primerViajeConsultasCounter.add(1, { tipo: 'sin_operacion' });
      return c.json({ error: 'forbidden', code: 'empresa_sin_operacion' }, 403);
    }
    primerViajeConsultasCounter.add(1, {
      tipo: respuesta.tipo,
      completo: String(respuesta.completo),
    });
    opts.logger.debug(
      { empresaId, tipo: respuesta.tipo, completo: respuesta.completo },
      'primer-viaje: consulta',
    );
    return c.json(respuesta);
  });

  return app;
}
