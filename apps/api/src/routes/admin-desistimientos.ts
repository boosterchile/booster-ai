import type { Logger } from '@booster-ai/logger';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { zValidator } from '../lib/validation.js';
import { requirePlatformAdmin } from '../middleware/require-platform-admin.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { leerFotoEntrega } from '../services/almacen-evidencia-entrega.js';
import {
  evidenciaDeDesistimiento,
  listarDesistimientosPlataforma,
  resolverDesistimiento,
} from '../services/desistimiento-transportista.js';

/**
 * Desistimientos en el panel de plataforma (ADR-095 §4;
 * `.specs/asignacion-el-generador-elige`, frente 4, decisiones 7 y 8). El
 * personal de Booster ve los desistimientos tardíos y las causas declaradas,
 * acredita o rechaza cada causa, revierte una no presentación y ve qué
 * empresas están suspendidas.
 *
 *   GET  /admin/plataforma/desistimientos
 *   POST /admin/plataforma/desistimientos/:id/resolver   { resolucion }
 *   GET  /admin/plataforma/desistimientos/:id/evidencia
 */
const resolverBodySchema = z.object({ resolucion: z.enum(['acreditada', 'rechazada']) });

export function createAdminDesistimientosRoutes(opts: {
  db: Db;
  logger: Logger;
  /** Bucket de evidencia. Ausente: el respaldo responde 404. */
  evidenceBucket?: string | undefined;
}): Hono {
  const app = new Hono();

  app.get('/', async (c) => {
    const admin = requirePlatformAdmin(c);
    if (!admin.ok) {
      return admin.response;
    }
    return withBusinessSpan({ name: 'asignacion.desistimientos_plataforma' }, async (span) => {
      const r = await listarDesistimientosPlataforma(opts.db);
      setResultAttributes(span, {
        'booster.desistimientos.listados': r.desistimientos.length,
        'booster.desistimientos.suspensiones': r.suspensiones.length,
      });
      return c.json({
        desistimientos: r.desistimientos.map((d) => ({
          id: d.id,
          tracking_code: d.trackingCode,
          origen: d.origen,
          destino: d.destino,
          empresa: { id: d.empresaId, nombre: d.empresaNombre },
          desistido_en: d.desistidoEn,
          tardio: d.tardio,
          no_presentacion: d.noPresentacion,
          causa: d.causa,
          causa_detalle: d.causaDetalle,
          tiene_respaldo: d.tieneEvidencia,
          resolucion: d.resolucion,
          resuelto_en: d.resueltoEn,
        })),
        suspensiones: r.suspensiones.map((s) => ({
          empresa: { id: s.empresaId, nombre: s.empresaNombre },
          hasta: s.hasta,
        })),
      });
    });
  });

  app.post('/:id/resolver', zValidator('json', resolverBodySchema), async (c) => {
    const admin = requirePlatformAdmin(c);
    if (!admin.ok) {
      return admin.response;
    }
    const desistimientoId = c.req.param('id');
    const { resolucion } = c.req.valid('json');
    return withBusinessSpan(
      {
        name: 'asignacion.desistimiento_resolver',
        attributes: { 'booster.desistimiento_id': desistimientoId },
      },
      async (span) => {
        const r = await resolverDesistimiento(
          { db: opts.db, logger: opts.logger },
          { desistimientoId, adminUserId: admin.userContext.user.id, resolucion },
        );
        if (!r.ok) {
          setResultAttributes(span, { 'booster.desistimiento.resultado': r.code });
          return c.json(
            { error: r.code, code: r.code },
            r.code === 'desistimiento_not_found' ? 404 : 409,
          );
        }
        setResultAttributes(span, { 'booster.desistimiento.resultado': resolucion });
        getBusinessCounter('asignacion_desistimientos_resueltos_total').add(1, { resolucion });
        return c.json({
          resolucion: r.resolucion,
          suspension: {
            hasta: r.suspension.hasta,
            en_revision: r.suspension.revision,
            puntos: r.suspension.puntos,
          },
        });
      },
    );
  });

  app.get('/:id/evidencia', async (c) => {
    const admin = requirePlatformAdmin(c);
    if (!admin.ok) {
      return admin.response;
    }
    const noEncontrada = () =>
      c.json({ error: 'evidencia_not_found', code: 'evidencia_not_found' }, 404);
    const ruta = await evidenciaDeDesistimiento(opts.db, c.req.param('id'));
    if (!ruta || !opts.evidenceBucket) {
      return noEncontrada();
    }
    const archivo = await leerFotoEntrega({
      bucket: opts.evidenceBucket,
      uri: ruta,
      carpeta: 'desistimientos',
    });
    if (!archivo) {
      return noEncontrada();
    }
    return c.body(new Uint8Array(archivo.buffer), 200, {
      'Content-Type': archivo.mime,
      'Cache-Control': 'private, no-store',
    });
  });

  return app;
}
