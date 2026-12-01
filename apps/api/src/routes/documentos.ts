import type { Logger } from '@booster-ai/logger';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { conductores, documentosConductor, documentosVehiculo, vehicles } from '../db/schema.js';
import { zValidator } from '../lib/validation.js';
import { calcularEstadoDocumento } from '../services/compliance-estado.js';
import { documentalDeEmpresa } from '../services/documental-flota.js';

/**
 * D6 — Endpoints de documentos vehículo + conductor + dashboard de
 * cumplimiento.
 *
 *   GET    /documentos/vehiculo/:vehiculoId    → lista docs del vehículo
 *   POST   /documentos/vehiculo/:vehiculoId    → crear doc vehículo
 *   PATCH  /documentos/vehiculo/:id            → editar
 *   DELETE /documentos/vehiculo/:id            → hard delete (es metadata)
 *
 *   GET    /documentos/conductor/:conductorId  → lista docs del conductor
 *   POST   /documentos/conductor/:conductorId  → crear doc conductor
 *   PATCH  /documentos/conductor/:id           → editar
 *   DELETE /documentos/conductor/:id           → hard delete
 *
 *   GET    /cumplimiento                       → dashboard "qué vence pronto"
 *
 * Auth: carrier write roles (dueño/admin/despachador). Reads sin filtro
 * de rol — toda persona del carrier ve docs (incluso conductor read-only).
 *
 * Multi-tenant: GET filtra por activeMembership.empresa.id (via JOIN a
 * vehiculos.empresa_id o conductores.empresa_id).
 */

const VEHICLE_DOC_TYPES = [
  'revision_tecnica',
  'permiso_circulacion',
  'soap',
  'padron',
  'seguro_carga',
  'poliza_responsabilidad',
  'certificado_emisiones',
  'otro',
] as const;

const DRIVER_DOC_TYPES = [
  'licencia_conducir',
  'curso_b6',
  'certificado_antecedentes',
  'examen_psicotecnico',
  'hoja_vida_conductor',
  'certificado_salud',
  'otro',
] as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha debe ser ISO YYYY-MM-DD');

const createVehicleDocSchema = z.object({
  tipo: z.enum(VEHICLE_DOC_TYPES),
  archivo_url: z.string().url().nullable().optional(),
  fecha_emision: isoDate.nullable().optional(),
  fecha_vencimiento: isoDate.nullable().optional(),
  notas: z.string().max(500).nullable().optional(),
});

const updateVehicleDocSchema = createVehicleDocSchema.partial();

const createDriverDocSchema = z.object({
  tipo: z.enum(DRIVER_DOC_TYPES),
  archivo_url: z.string().url().nullable().optional(),
  fecha_emision: isoDate.nullable().optional(),
  fecha_vencimiento: isoDate.nullable().optional(),
  notas: z.string().max(500).nullable().optional(),
});

const updateDriverDocSchema = createDriverDocSchema.partial();

export function createDocumentosRoutes(opts: { db: Db; logger: Logger }) {
  const app = new Hono();

  function requireAuth(c: Context) {
    const userContext = c.get('userContext');
    if (!userContext) {
      return { ok: false as const, response: c.json({ error: 'unauthorized' }, 401) };
    }
    const active = userContext.activeMembership;
    if (!active) {
      return {
        ok: false as const,
        response: c.json({ error: 'no_active_empresa', code: 'no_active_empresa' }, 403),
      };
    }
    return { ok: true as const, userContext, activeMembership: active };
  }

  function requireWriteRole(c: Context) {
    const auth = requireAuth(c);
    if (!auth.ok) {
      return auth;
    }
    const role = auth.activeMembership.membership.role;
    if (role !== 'dueno' && role !== 'admin' && role !== 'despachador') {
      return {
        ok: false as const,
        response: c.json({ error: 'forbidden', code: 'write_role_required' }, 403),
      };
    }
    return auth;
  }

  /** `AAAA-MM-DD` ya validado por Zod; la columna es `date` y se guarda tal cual. */
  function parseDate(s: string | null | undefined): string | null {
    return s ? s : null;
  }

  function estadoPara(fecha: string | null) {
    return calcularEstadoDocumento(fecha ? new Date(`${fecha}T00:00:00.000Z`) : null);
  }

  function serializeVehicleDoc(row: typeof documentosVehiculo.$inferSelect) {
    return {
      id: row.id,
      vehiculo_id: row.vehicleId,
      tipo: row.tipo,
      archivo_url: row.archivoUrl,
      fecha_emision: row.fechaEmision,
      fecha_vencimiento: row.fechaVencimiento,
      estado: row.estado,
      notas: row.notas,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    };
  }

  function serializeDriverDoc(row: typeof documentosConductor.$inferSelect) {
    return {
      id: row.id,
      conductor_id: row.conductorId,
      tipo: row.tipo,
      archivo_url: row.archivoUrl,
      fecha_emision: row.fechaEmision,
      fecha_vencimiento: row.fechaVencimiento,
      estado: row.estado,
      notas: row.notas,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    };
  }

  // ---------------------------------------------------------------------
  // VEHÍCULOS
  // ---------------------------------------------------------------------

  app.get('/vehiculo/:vehiculoId', async (c) => {
    const auth = requireAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const vehiculoId = c.req.param('vehiculoId');
    const empresaId = auth.activeMembership.empresa.id;

    const [vehicle] = await opts.db
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(and(eq(vehicles.id, vehiculoId), eq(vehicles.empresaId, empresaId)))
      .limit(1);
    if (!vehicle) {
      return c.json({ error: 'vehicle_not_found' }, 404);
    }

    const rows = await opts.db
      .select()
      .from(documentosVehiculo)
      .where(eq(documentosVehiculo.vehicleId, vehiculoId))
      .orderBy(desc(documentosVehiculo.updatedAt));

    return c.json({ documentos: rows.map(serializeVehicleDoc) });
  });

  app.post('/vehiculo/:vehiculoId', zValidator('json', createVehicleDocSchema), async (c) => {
    const auth = requireWriteRole(c);
    if (!auth.ok) {
      return auth.response;
    }
    const vehiculoId = c.req.param('vehiculoId');
    const body = c.req.valid('json');
    const empresaId = auth.activeMembership.empresa.id;

    const [vehicle] = await opts.db
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(and(eq(vehicles.id, vehiculoId), eq(vehicles.empresaId, empresaId)))
      .limit(1);
    if (!vehicle) {
      return c.json({ error: 'vehicle_not_found' }, 404);
    }

    const fechaVencimiento = parseDate(body.fecha_vencimiento);
    const estado = estadoPara(fechaVencimiento);

    const inserted = await opts.db
      .insert(documentosVehiculo)
      .values({
        vehicleId: vehiculoId,
        tipo: body.tipo,
        archivoUrl: body.archivo_url ?? null,
        fechaEmision: parseDate(body.fecha_emision),
        fechaVencimiento,
        estado,
        notas: body.notas ?? null,
      })
      .returning();
    const row = inserted[0];
    if (!row) {
      throw new Error('vehicle doc insert returned no row');
    }
    return c.json({ documento: serializeVehicleDoc(row) }, 201);
  });

  app.patch('/vehiculo-doc/:id', zValidator('json', updateVehicleDocSchema), async (c) => {
    const auth = requireWriteRole(c);
    if (!auth.ok) {
      return auth.response;
    }
    const id = c.req.param('id');
    const body = c.req.valid('json');
    const empresaId = auth.activeMembership.empresa.id;

    // Verificar ownership via JOIN.
    const [existing] = await opts.db
      .select({ id: documentosVehiculo.id, fechaVencimiento: documentosVehiculo.fechaVencimiento })
      .from(documentosVehiculo)
      .innerJoin(vehicles, eq(vehicles.id, documentosVehiculo.vehicleId))
      .where(and(eq(documentosVehiculo.id, id), eq(vehicles.empresaId, empresaId)))
      .limit(1);
    if (!existing) {
      return c.json({ error: 'documento_not_found' }, 404);
    }

    const updates: Record<string, unknown> = { updatedAt: sql`now()` };
    if (body.tipo !== undefined) {
      updates.tipo = body.tipo;
    }
    if (body.archivo_url !== undefined) {
      updates.archivoUrl = body.archivo_url ?? null;
    }
    if (body.fecha_emision !== undefined) {
      updates.fechaEmision = parseDate(body.fecha_emision);
    }
    if (body.fecha_vencimiento !== undefined) {
      const newVencimiento = parseDate(body.fecha_vencimiento);
      updates.fechaVencimiento = newVencimiento;
      updates.estado = estadoPara(newVencimiento);
    }
    if (body.notas !== undefined) {
      updates.notas = body.notas ?? null;
    }

    const updated = await opts.db
      .update(documentosVehiculo)
      .set(updates)
      .where(eq(documentosVehiculo.id, id))
      .returning();
    const row = updated[0];
    if (!row) {
      return c.json({ error: 'documento_not_found' }, 404);
    }
    return c.json({ documento: serializeVehicleDoc(row) });
  });

  app.delete('/vehiculo-doc/:id', async (c) => {
    const auth = requireWriteRole(c);
    if (!auth.ok) {
      return auth.response;
    }
    const id = c.req.param('id');
    const empresaId = auth.activeMembership.empresa.id;

    // Ownership check + delete en uno: usamos subquery con vehicle_id válido.
    const ownVehicleIds = opts.db
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(eq(vehicles.empresaId, empresaId));
    const deleted = await opts.db
      .delete(documentosVehiculo)
      .where(
        and(eq(documentosVehiculo.id, id), inArray(documentosVehiculo.vehicleId, ownVehicleIds)),
      )
      .returning({ id: documentosVehiculo.id });
    if (deleted.length === 0) {
      return c.json({ error: 'documento_not_found' }, 404);
    }
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------------
  // CONDUCTORES
  // ---------------------------------------------------------------------

  app.get('/conductor/:conductorId', async (c) => {
    const auth = requireAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const conductorId = c.req.param('conductorId');
    const empresaId = auth.activeMembership.empresa.id;

    const [conductor] = await opts.db
      .select({ id: conductores.id })
      .from(conductores)
      .where(and(eq(conductores.id, conductorId), eq(conductores.empresaId, empresaId)))
      .limit(1);
    if (!conductor) {
      return c.json({ error: 'conductor_not_found' }, 404);
    }

    const rows = await opts.db
      .select()
      .from(documentosConductor)
      .where(eq(documentosConductor.conductorId, conductorId))
      .orderBy(desc(documentosConductor.updatedAt));

    return c.json({ documentos: rows.map(serializeDriverDoc) });
  });

  app.post('/conductor/:conductorId', zValidator('json', createDriverDocSchema), async (c) => {
    const auth = requireWriteRole(c);
    if (!auth.ok) {
      return auth.response;
    }
    const conductorId = c.req.param('conductorId');
    const body = c.req.valid('json');
    const empresaId = auth.activeMembership.empresa.id;

    const [conductor] = await opts.db
      .select({ id: conductores.id, licenseExpiry: conductores.licenseExpiry })
      .from(conductores)
      .where(and(eq(conductores.id, conductorId), eq(conductores.empresaId, empresaId)))
      .limit(1);
    if (!conductor) {
      return c.json({ error: 'conductor_not_found' }, 404);
    }

    const fechaVencimiento = parseDate(body.fecha_vencimiento);
    const estado = estadoPara(fechaVencimiento);

    // `.specs/frente7-flota-diaria` §4: la licencia tiene una sola fecha. El
    // cálculo de pendientes toma la peor entre la ficha y el documento, así
    // que una licencia renovada con la ficha vencida seguiría pendiente.
    const renuevaLicencia =
      body.tipo === 'licencia_conducir' &&
      fechaVencimiento !== null &&
      fechaVencimiento > conductor.licenseExpiry;

    const row = await opts.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(documentosConductor)
        .values({
          conductorId,
          tipo: body.tipo,
          archivoUrl: body.archivo_url ?? null,
          fechaEmision: parseDate(body.fecha_emision),
          fechaVencimiento,
          estado,
          notas: body.notas ?? null,
        })
        .returning();
      if (renuevaLicencia) {
        await tx
          .update(conductores)
          .set({ licenseExpiry: fechaVencimiento, updatedAt: sql`now()` })
          .where(and(eq(conductores.id, conductorId), eq(conductores.empresaId, empresaId)));
      }
      return inserted[0];
    });
    if (!row) {
      throw new Error('driver doc insert returned no row');
    }
    return c.json({ documento: serializeDriverDoc(row) }, 201);
  });

  app.patch('/conductor-doc/:id', zValidator('json', updateDriverDocSchema), async (c) => {
    const auth = requireWriteRole(c);
    if (!auth.ok) {
      return auth.response;
    }
    const id = c.req.param('id');
    const body = c.req.valid('json');
    const empresaId = auth.activeMembership.empresa.id;

    const [existing] = await opts.db
      .select({ id: documentosConductor.id })
      .from(documentosConductor)
      .innerJoin(conductores, eq(conductores.id, documentosConductor.conductorId))
      .where(and(eq(documentosConductor.id, id), eq(conductores.empresaId, empresaId)))
      .limit(1);
    if (!existing) {
      return c.json({ error: 'documento_not_found' }, 404);
    }

    const updates: Record<string, unknown> = { updatedAt: sql`now()` };
    if (body.tipo !== undefined) {
      updates.tipo = body.tipo;
    }
    if (body.archivo_url !== undefined) {
      updates.archivoUrl = body.archivo_url ?? null;
    }
    if (body.fecha_emision !== undefined) {
      updates.fechaEmision = parseDate(body.fecha_emision);
    }
    if (body.fecha_vencimiento !== undefined) {
      const newVencimiento = parseDate(body.fecha_vencimiento);
      updates.fechaVencimiento = newVencimiento;
      updates.estado = estadoPara(newVencimiento);
    }
    if (body.notas !== undefined) {
      updates.notas = body.notas ?? null;
    }

    const updated = await opts.db
      .update(documentosConductor)
      .set(updates)
      .where(eq(documentosConductor.id, id))
      .returning();
    const row = updated[0];
    if (!row) {
      return c.json({ error: 'documento_not_found' }, 404);
    }
    return c.json({ documento: serializeDriverDoc(row) });
  });

  app.delete('/conductor-doc/:id', async (c) => {
    const auth = requireWriteRole(c);
    if (!auth.ok) {
      return auth.response;
    }
    const id = c.req.param('id');
    const empresaId = auth.activeMembership.empresa.id;
    const ownConductorIds = opts.db
      .select({ id: conductores.id })
      .from(conductores)
      .where(eq(conductores.empresaId, empresaId));
    const deleted = await opts.db
      .delete(documentosConductor)
      .where(
        and(
          eq(documentosConductor.id, id),
          inArray(documentosConductor.conductorId, ownConductorIds),
        ),
      )
      .returning({ id: documentosConductor.id });
    if (deleted.length === 0) {
      return c.json({ error: 'documento_not_found' }, 404);
    }
    return c.json({ ok: true });
  });

  return app;
}

/**
 * D6 — Endpoint dashboard `/cumplimiento`. Devuelve el resumen y la lista de
 * documentos pendientes de la flota, con el cálculo único de
 * `packages/shared-schemas` (`.specs/una-sola-verdad-por-dato`): vencidos,
 * faltantes, sin fecha, sin archivo y por vencer.
 *
 * Mantenido en un router aparte para que se monte en `/cumplimiento` raíz
 * en server.ts (sin colisionar con `/documentos/*`).
 */
export function createCumplimientoRoutes(opts: { db: Db; logger: Logger }) {
  const app = new Hono();

  function requireAuth(c: Context) {
    const userContext = c.get('userContext');
    if (!userContext) {
      return { ok: false as const, response: c.json({ error: 'unauthorized' }, 401) };
    }
    const active = userContext.activeMembership;
    if (!active) {
      return {
        ok: false as const,
        response: c.json({ error: 'no_active_empresa', code: 'no_active_empresa' }, 403),
      };
    }
    return { ok: true as const, activeMembership: active };
  }

  app.get('/', async (c) => {
    const auth = requireAuth(c);
    if (!auth.ok) {
      return auth.response;
    }
    const empresaId = auth.activeMembership.empresa.id;

    // El mismo cálculo que Booster Fleet (`calcularDocumental`): un documento
    // obligatorio que falta es pendiente, igual que el vencido y el por vencer.
    const { documental, resumen } = await documentalDeEmpresa({ db: opts.db, empresaId });

    return c.json({
      resumen: {
        vencidos: resumen.vencidos,
        por_vencer_30d: resumen.por_vencer,
        faltantes: resumen.faltantes,
        incompletos: resumen.incompletos,
        de_vehiculos: resumen.de_vehiculos,
        de_conductores: resumen.de_conductores,
        total_pendientes: resumen.pendientes,
      },
      vehiculos: documental.vehiculos.flatMap((vehiculo) =>
        vehiculo.documentos
          .filter((doc) => doc.estado !== 'vigente')
          .map((doc) => ({
            vehiculo_id: vehiculo.vehiculo_id,
            plate: vehiculo.patente,
            tipo: doc.tipo,
            estado: doc.estado,
            fecha_vencimiento: doc.fecha_vencimiento,
          })),
      ),
      conductores: documental.conductores.flatMap((conductor) =>
        conductor.documentos
          .filter((doc) => doc.estado !== 'vigente')
          .map((doc) => ({
            conductor_id: conductor.conductor_id,
            full_name: conductor.nombre,
            rut: conductor.rut,
            tipo: doc.tipo,
            estado: doc.estado,
            fecha_vencimiento: doc.fecha_vencimiento,
          })),
      ),
    });
  });

  return app;
}
