import type { Logger } from '@booster-ai/logger';
import { and, desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { conductores, documentosConductor, documentosVehiculo, vehicles } from '../db/schema.js';
import { zValidator } from '../lib/validation.js';
import { getBusinessCounter } from '../observability/business-metrics.js';
import { setResultAttributes, withBusinessSpan } from '../observability/business-span.js';
import {
  type DuenoDocumento,
  MAX_ARCHIVO_DOCUMENTO_BYTES,
  borrarArchivoDocumento,
  disposicionAdjunto,
  esUbicacionGuardada,
  guardarArchivoDocumento,
  leerArchivoDocumento,
  nombreDeUbicacion,
} from '../services/almacen-documentos-flota.js';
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
 *   POST   /documentos/vehiculo-doc/:id/archivo  → sube el archivo (multipart `file`)
 *   GET    /documentos/vehiculo-doc/:id/archivo  → descarga el archivo, como adjunto
 *   (lo mismo con conductor-doc; `.specs/archivo-documentos-flota`)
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

/**
 * Solo enlaces externos: una ubicación `gs:` o `file:` la escribe únicamente la
 * subida del archivo, para que no se pueda apuntar al archivo de otro documento.
 */
const enlaceExterno = z
  .string()
  .url()
  .refine((url) => /^https?:\/\//i.test(url), 'El enlace debe empezar con http:// o https://');

const archivosDocumentosCounter = getBusinessCounter('archivos_documentos_flota_total');

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha debe ser ISO YYYY-MM-DD');

const createVehicleDocSchema = z.object({
  tipo: z.enum(VEHICLE_DOC_TYPES),
  archivo_url: enlaceExterno.nullable().optional(),
  fecha_emision: isoDate.nullable().optional(),
  fecha_vencimiento: isoDate.nullable().optional(),
  notas: z.string().max(500).nullable().optional(),
});

const updateVehicleDocSchema = createVehicleDocSchema.partial();

const createDriverDocSchema = z.object({
  tipo: z.enum(DRIVER_DOC_TYPES),
  archivo_url: enlaceExterno.nullable().optional(),
  fecha_emision: isoDate.nullable().optional(),
  fecha_vencimiento: isoDate.nullable().optional(),
  notas: z.string().max(500).nullable().optional(),
});

const updateDriverDocSchema = createDriverDocSchema.partial();

export function createDocumentosRoutes(opts: {
  db: Db;
  logger: Logger;
  /** `.specs/archivo-documentos-flota`: sin él, subir un archivo responde 503. */
  documentosBucket?: string | undefined;
}) {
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

  /**
   * Un enlace externo sale tal cual; de un archivo guardado sale solo su
   * nombre, nunca la ubicación en el almacén.
   */
  function archivoDe(url: string | null) {
    if (esUbicacionGuardada(url)) {
      return {
        archivo_url: null,
        archivo_subido: { nombre: nombreDeUbicacion(url ?? '') ?? 'archivo' },
      };
    }
    return { archivo_url: url, archivo_subido: null };
  }

  function serializeVehicleDoc(row: typeof documentosVehiculo.$inferSelect) {
    return {
      id: row.id,
      vehiculo_id: row.vehicleId,
      tipo: row.tipo,
      ...archivoDe(row.archivoUrl),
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
      ...archivoDe(row.archivoUrl),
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

  app.delete('/vehiculo-doc/:id', async (c) => await borrarDocumento(c, 'vehiculo'));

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

  app.delete('/conductor-doc/:id', async (c) => await borrarDocumento(c, 'conductor'));

  // ---------------------------------------------------------------------
  // ARCHIVOS (`.specs/archivo-documentos-flota`)
  // ---------------------------------------------------------------------

  /** El documento, si es de la empresa activa: id, ubicación del archivo y empresa. */
  async function documentoPropio(
    de: DuenoDocumento,
    id: string,
    empresaId: string,
  ): Promise<{ id: string; archivoUrl: string | null } | null> {
    if (de === 'vehiculo') {
      const [row] = await opts.db
        .select({ id: documentosVehiculo.id, archivoUrl: documentosVehiculo.archivoUrl })
        .from(documentosVehiculo)
        .innerJoin(vehicles, eq(vehicles.id, documentosVehiculo.vehicleId))
        .where(and(eq(documentosVehiculo.id, id), eq(vehicles.empresaId, empresaId)))
        .limit(1);
      return row ?? null;
    }
    const [row] = await opts.db
      .select({ id: documentosConductor.id, archivoUrl: documentosConductor.archivoUrl })
      .from(documentosConductor)
      .innerJoin(conductores, eq(conductores.id, documentosConductor.conductorId))
      .where(and(eq(documentosConductor.id, id), eq(conductores.empresaId, empresaId)))
      .limit(1);
    return row ?? null;
  }

  async function guardarUbicacion(de: DuenoDocumento, id: string, archivoUrl: string | null) {
    const tabla = de === 'vehiculo' ? documentosVehiculo : documentosConductor;
    const [row] = await opts.db
      .update(tabla)
      .set({ archivoUrl, updatedAt: sql`now()` })
      .where(eq(tabla.id, id))
      .returning();
    return row;
  }

  /**
   * Borra el archivo guardado de un documento. Devuelve false si había uno y
   * no hay almacén para borrarlo (el documento no se toca en ese caso).
   */
  async function quitarArchivo(
    de: DuenoDocumento,
    documentoId: string,
    empresaId: string,
    archivoUrl: string | null,
  ): Promise<boolean> {
    if (!esUbicacionGuardada(archivoUrl) || !archivoUrl) {
      return true;
    }
    if (!opts.documentosBucket) {
      return false;
    }
    const resultado = await borrarArchivoDocumento({
      bucket: opts.documentosBucket,
      uri: archivoUrl,
      empresaId,
      de,
      documentoId,
    });
    if (resultado === 'ajeno') {
      opts.logger.error(
        { documentoId, de },
        'documentos: la ubicación del archivo no corresponde al documento; no se borró',
      );
    }
    return true;
  }

  async function borrarDocumento(c: Context, de: DuenoDocumento) {
    const auth = requireWriteRole(c);
    if (!auth.ok) {
      return auth.response;
    }
    const id = c.req.param('id') ?? '';
    const empresaId = auth.activeMembership.empresa.id;
    const doc = await documentoPropio(de, id, empresaId);
    if (!doc) {
      return c.json({ error: 'documento_not_found', code: 'documento_not_found' }, 404);
    }
    if (!(await quitarArchivo(de, doc.id, empresaId, doc.archivoUrl))) {
      opts.logger.error(
        { documentoId: doc.id },
        'FLEET_DOCUMENTS_BUCKET ausente: documento no borrado',
      );
      return c.json({ error: 'storage_unavailable', code: 'storage_unavailable' }, 503);
    }
    const tabla = de === 'vehiculo' ? documentosVehiculo : documentosConductor;
    const deleted = await opts.db
      .delete(tabla)
      .where(eq(tabla.id, doc.id))
      .returning({ id: tabla.id });
    if (deleted.length === 0) {
      return c.json({ error: 'documento_not_found', code: 'documento_not_found' }, 404);
    }
    return c.json({ ok: true });
  }

  async function subirArchivo(c: Context, de: DuenoDocumento) {
    const auth = requireWriteRole(c);
    if (!auth.ok) {
      return auth.response;
    }
    const id = c.req.param('id') ?? '';
    const empresaId = auth.activeMembership.empresa.id;
    return await withBusinessSpan(
      {
        name: 'documentos.archivo_subir',
        attributes: { 'booster.documento_id': id, 'booster.documento_de': de },
      },
      async (span) => {
        const responder = (
          status: 201 | 400 | 404 | 413 | 503,
          body: Record<string, unknown> & { code: string },
        ) => {
          setResultAttributes(span, { 'booster.archivo_documento.resultado': body.code });
          archivosDocumentosCounter.add(1, { resultado: body.code, de });
          return c.json(body, status);
        };
        const doc = await documentoPropio(de, id, empresaId);
        if (!doc) {
          return responder(404, { error: 'documento_not_found', code: 'documento_not_found' });
        }
        if (!opts.documentosBucket) {
          opts.logger.error(
            { documentoId: id },
            'FLEET_DOCUMENTS_BUCKET ausente: archivo no guardado',
          );
          return responder(503, { error: 'storage_unavailable', code: 'storage_unavailable' });
        }
        const formData = await c.req.formData().catch(() => null);
        const file = formData?.get('file');
        if (!(file instanceof File) || file.size === 0) {
          return responder(400, { error: 'file_missing', code: 'file_missing' });
        }
        if (file.size > MAX_ARCHIVO_DOCUMENTO_BYTES) {
          return responder(413, {
            error: 'file_too_large',
            code: 'file_too_large',
            max_bytes: MAX_ARCHIVO_DOCUMENTO_BYTES,
          });
        }
        const ubicacion = await guardarArchivoDocumento({
          bucket: opts.documentosBucket,
          empresaId,
          de,
          documentoId: doc.id,
          nombre: file.name,
          buffer: Buffer.from(await file.arrayBuffer()),
        });
        const row = await guardarUbicacion(de, doc.id, ubicacion);
        // El archivo anterior (si lo había) sale después: si algo falla antes,
        // el documento sigue apuntando a un archivo que existe.
        await quitarArchivo(de, doc.id, empresaId, doc.archivoUrl);
        if (!row) {
          return responder(404, { error: 'documento_not_found', code: 'documento_not_found' });
        }
        const documento =
          de === 'vehiculo'
            ? serializeVehicleDoc(row as typeof documentosVehiculo.$inferSelect)
            : serializeDriverDoc(row as typeof documentosConductor.$inferSelect);
        return responder(201, { code: 'guardado', documento });
      },
    );
  }

  async function descargarArchivo(c: Context, de: DuenoDocumento) {
    const auth = requireWriteRole(c);
    if (!auth.ok) {
      return auth.response;
    }
    const id = c.req.param('id') ?? '';
    const empresaId = auth.activeMembership.empresa.id;
    const doc = await documentoPropio(de, id, empresaId);
    const archivo =
      doc?.archivoUrl && esUbicacionGuardada(doc.archivoUrl) && opts.documentosBucket
        ? await leerArchivoDocumento({
            bucket: opts.documentosBucket,
            uri: doc.archivoUrl,
            empresaId,
            de,
            documentoId: doc.id,
          })
        : null;
    archivosDocumentosCounter.add(1, { resultado: archivo ? 'descargado' : 'no_encontrado', de });
    if (!archivo) {
      return c.json({ error: 'archivo_not_found', code: 'archivo_not_found' }, 404);
    }
    // Siempre como adjunto: un HTML o un SVG subido no corre como página de Booster.
    return c.body(new Uint8Array(archivo.buffer), 200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': disposicionAdjunto(archivo.nombre),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'Cache-Control': 'private, no-store',
    });
  }

  app.post('/vehiculo-doc/:id/archivo', async (c) => await subirArchivo(c, 'vehiculo'));
  app.post('/conductor-doc/:id/archivo', async (c) => await subirArchivo(c, 'conductor'));
  app.get('/vehiculo-doc/:id/archivo', async (c) => await descargarArchivo(c, 'vehiculo'));
  app.get('/conductor-doc/:id/archivo', async (c) => await descargarArchivo(c, 'conductor'));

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
