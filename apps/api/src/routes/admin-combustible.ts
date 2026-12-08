import { informeDesviacionPdf } from '@booster-ai/fuel-report';
import type { Logger } from '@booster-ai/logger';
import {
  type DesviacionGuardada,
  listaDesviacionesPlataformaSchema,
  resolverDesviacionBodySchema,
} from '@booster-ai/shared-schemas';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { zodErrorBody } from '../lib/validation.js';
import { requirePlatformAdmin } from '../middleware/require-platform-admin.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import { disposicionAdjunto } from '../services/almacen-documentos-flota.js';
import { listarAnalisisPlataforma } from '../services/analisis-combustible.js';
import {
  desviacionListadaDe,
  desviacionPlataforma,
  listarDesviacionesPlataforma,
  resolverDesviacion,
} from '../services/desviaciones-combustible.js';

/**
 * Revisión de combustible en el panel de plataforma
 * (`.specs/desviacion-combustible-confiable`, plan, entrega 3a). El personal
 * de Booster ve el análisis de cada camión con todo lo que el cliente no ve:
 * candidatas sin confirmar, descartadas, capacidad a revisar, piso de
 * detección y cargas que no calzan.
 *
 *   GET /admin/plataforma/combustible
 *
 * Y las desviaciones guardadas (`.specs/informe-combustible-descargable`,
 * entrega 3): Booster las ve todas, descarga su informe aunque estén «por
 * analizar» y las resuelve con una causa escrita (D2).
 *
 *   GET  /admin/plataforma/combustible/desviaciones
 *   GET  /admin/plataforma/combustible/desviaciones/:desviacionId/informe
 *   POST /admin/plataforma/combustible/desviaciones/:desviacionId/resolucion
 */
const consultas = getBusinessCounter('combustible_analisis_consultas_total');
const informes = getBusinessCounter('informes_combustible_descargados_total');
const resoluciones = getBusinessCounter('desviaciones_combustible_resueltas_total');
const desviacionIdSchema = z.string().uuid();

const desviacionNoEncontrada = (c: Context) =>
  c.json({ error: 'desviacion_no_encontrada', code: 'desviacion_no_encontrada' }, 404);

const paraPlataforma = (d: DesviacionGuardada) => ({
  ...desviacionListadaDe(d),
  vehiculo_id: d.vehiculo_id,
  resolucion: d.resolucion,
  marca: d.datos.marca ?? null,
});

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

  app.get('/desviaciones', async (c) => {
    const admin = requirePlatformAdmin(c);
    if (!admin.ok) {
      return admin.response;
    }
    return withBusinessSpan({ name: 'desviaciones_combustible.plataforma' }, async (span) => {
      const guardadas = await listarDesviacionesPlataforma(opts.db);
      setResultAttributes(span, { 'booster.desviaciones_combustible.total': guardadas.length });
      consultas.add(1, { vista: 'desviaciones' });
      return c.json(
        listaDesviacionesPlataformaSchema.parse({ desviaciones: guardadas.map(paraPlataforma) }),
      );
    });
  });

  app.get('/desviaciones/:desviacionId/informe', async (c) => {
    const admin = requirePlatformAdmin(c);
    if (!admin.ok) {
      return admin.response;
    }
    const id = desviacionIdSchema.safeParse(c.req.param('desviacionId'));
    if (!id.success) {
      return desviacionNoEncontrada(c);
    }
    return withBusinessSpan(
      {
        name: 'informe_combustible.desviacion_plataforma',
        attributes: { 'booster.desviacion_id': id.data },
      },
      async (span) => {
        const leida = await desviacionPlataforma(opts.db, id.data);
        if (!leida) {
          informes.add(1, { tipo: 'desviacion', resultado: 'no_encontrado' });
          return desviacionNoEncontrada(c);
        }
        const pdf = await informeDesviacionPdf({
          patente: leida.patente,
          empresa: leida.empresa,
          desviacion: leida.desviacion,
          emitidoEn: new Date(),
        });
        informes.add(1, { tipo: 'desviacion', resultado: 'descargado' });
        setResultAttributes(span, { 'booster.informe_combustible.bytes': pdf.byteLength });
        const dia = new Date(leida.desviacion.desde).toLocaleDateString('en-CA', {
          timeZone: 'America/Santiago',
        });
        return c.body(new Uint8Array(pdf), 200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': disposicionAdjunto(
            `informe-desviacion-${leida.patente}-${dia}.pdf`,
          ),
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
        });
      },
    );
  });

  app.post('/desviaciones/:desviacionId/resolucion', async (c) => {
    const admin = requirePlatformAdmin(c);
    if (!admin.ok) {
      return admin.response;
    }
    const id = desviacionIdSchema.safeParse(c.req.param('desviacionId'));
    if (!id.success) {
      return desviacionNoEncontrada(c);
    }
    // Un cuerpo que no es JSON es tan inválido como uno con otra forma.
    const crudo: unknown = await c.req.json().catch(() => null);
    const cuerpo = resolverDesviacionBodySchema.safeParse(crudo);
    if (!cuerpo.success) {
      return c.json(zodErrorBody(cuerpo.error), 400);
    }
    return withBusinessSpan(
      {
        name: 'desviaciones_combustible.resolver',
        attributes: {
          'booster.desviacion_id': id.data,
          'booster.desviaciones_combustible.resolucion': cuerpo.data.resolucion,
        },
      },
      async () => {
        const resuelta = await resolverDesviacion(opts.db, {
          desviacionId: id.data,
          resolucion: cuerpo.data.resolucion,
          causa: cuerpo.data.causa,
          usuarioId: admin.userContext.user.id,
          ahora: new Date(),
        });
        if (!resuelta) {
          resoluciones.add(1, { resolucion: cuerpo.data.resolucion, resultado: 'no_encontrada' });
          return desviacionNoEncontrada(c);
        }
        resoluciones.add(1, { resolucion: cuerpo.data.resolucion, resultado: 'resuelta' });
        opts.logger.info(
          {
            desviacionId: id.data,
            resolucion: cuerpo.data.resolucion,
            usuarioId: admin.userContext.user.id,
          },
          'desviación de combustible resuelta por Booster',
        );
        return c.json({ desviacion: paraPlataforma(resuelta) });
      },
    );
  });

  return app;
}
