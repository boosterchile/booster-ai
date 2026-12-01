import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { createDocumentosRoutes } from '../../src/routes/documentos.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * `.specs/archivo-documentos-flota`, criterios 1 a 6, contra Postgres real y el
 * almacén en disco (`file:`), que tiene las mismas reglas de ubicación que GCS.
 */
const noop = (): void => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => logger,
} as never;

type Rol = 'dueno' | 'admin' | 'despachador' | 'conductor';

describe('integration: archivos de los documentos de la flota', () => {
  let handle: TestDbHandle;
  let raiz = '';
  let bucket = '';
  const empresas: Record<'propia' | 'ajena', string> = { propia: '', ajena: '' };
  let vehiculoId = '';
  let conductorId = '';

  beforeAll(async () => {
    handle = createTestDb();
    raiz = await mkdtemp(path.join(tmpdir(), 'docs-flota-int-'));
    bucket = `file:${raiz}`;
    const { db } = handle;
    const [plan] = await db
      .insert(schema.plans)
      .values({ slug: 'gratis', name: 'Plan', description: 'f', monthlyPriceClp: 0, features: {} })
      .onConflictDoNothing({ target: schema.plans.slug })
      .returning({ id: schema.plans.id });
    const planId =
      plan?.id ?? (await db.select({ id: schema.plans.id }).from(schema.plans).limit(1)).at(0)?.id;
    if (!planId) {
      throw new Error('fixture: plan no disponible');
    }
    for (const clave of ['propia', 'ajena'] as const) {
      const s = randomUUID().slice(0, 8);
      const [empresa] = await db
        .insert(schema.empresas)
        .values({
          legalName: `Flota ${clave} ${s}`,
          rut: rutAleatorio(),
          contactEmail: `f-${s}@empresa.invalid`,
          contactPhone: '+56911111111',
          addressStreet: 'Calle 1',
          addressCity: 'Santiago',
          addressRegion: 'RM',
          isTransportista: true,
          status: 'activa',
          planId,
        })
        .returning({ id: schema.empresas.id });
      empresas[clave] = empresa?.id ?? '';
    }
    const [camion] = await db
      .insert(schema.vehicles)
      .values({
        empresaId: empresas.propia,
        plate: `AR${randomUUID().slice(0, 8).toUpperCase()}`,
        vehicleType: 'camion_mediano',
        capacityKg: 5000,
      })
      .returning({ id: schema.vehicles.id });
    vehiculoId = camion?.id ?? '';
    const s = randomUUID().slice(0, 8);
    const [usuario] = await db
      .insert(schema.users)
      .values({
        firebaseUid: `ar-${s}`,
        email: `ar-${s}@usuario.invalid`,
        fullName: 'Conductora Archivos',
        rut: rutAleatorio(),
        status: 'activo',
      })
      .returning({ id: schema.users.id });
    const [conductor] = await db
      .insert(schema.conductores)
      .values({
        userId: usuario?.id ?? '',
        empresaId: empresas.propia,
        licenseClass: 'A5',
        licenseNumber: `L-${s}`,
        licenseExpiry: '2027-06-01',
      })
      .returning({ id: schema.conductores.id });
    conductorId = conductor?.id ?? '';
  });

  afterAll(async () => {
    await handle.pool.end();
    await rm(raiz, { recursive: true, force: true });
  });

  function app(opts: { empresa?: 'propia' | 'ajena'; rol?: Rol; sinBucket?: boolean } = {}) {
    const a = new Hono();
    a.use('*', async (c, next) => {
      (c as unknown as { set: (k: string, v: unknown) => void }).set('userContext', {
        user: { id: 'u-1', firebaseUid: 'fb-1', email: 'dueno@empresa.invalid' },
        memberships: [],
        activeMembership: {
          membership: { id: 'm-1', role: opts.rol ?? 'dueno' },
          empresa: { id: empresas[opts.empresa ?? 'propia'], legal_name: 'Flota' },
        },
      });
      await next();
    });
    a.route(
      '/documentos',
      createDocumentosRoutes({
        db: handle.db,
        logger,
        ...(opts.sinBucket ? {} : { documentosBucket: bucket }),
      }),
    );
    return a;
  }

  async function crearDocumento(de: 'vehiculo' | 'conductor'): Promise<string> {
    const id = de === 'vehiculo' ? vehiculoId : conductorId;
    const res = await app().request(`/documentos/${de}/${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tipo: de === 'vehiculo' ? 'permiso_circulacion' : 'licencia_conducir',
        fecha_vencimiento: '2028-03-31',
      }),
    });
    expect(res.status).toBe(201);
    return ((await res.json()) as { documento: { id: string } }).documento.id;
  }

  function subir(
    ruta: string,
    contenido: Uint8Array | string,
    nombre: string,
    opts: Parameters<typeof app>[0] = {},
  ) {
    const form = new FormData();
    form.append('file', new File([contenido], nombre));
    return app(opts).request(ruta, { method: 'POST', body: form });
  }

  async function ubicacion(id: string, de: 'vehiculo' | 'conductor'): Promise<string> {
    const tabla = de === 'vehiculo' ? schema.documentosVehiculo : schema.documentosConductor;
    const [row] = await handle.db
      .select({ archivoUrl: tabla.archivoUrl })
      .from(tabla)
      .where(eq(tabla.id, id));
    return row?.archivoUrl ?? '';
  }

  test('sube un archivo de cualquier formato y lo descarga igual, como adjunto', async () => {
    const id = await crearDocumento('vehiculo');
    const planilla = 'patente;vence\nAR01;2028-03-31\n';
    const res = await subir(
      `/documentos/vehiculo-doc/${id}/archivo`,
      planilla,
      'Permiso 2028.xlsx',
    );
    expect(res.status).toBe(201);
    const { documento } = (await res.json()) as {
      documento: { archivo_url: string | null; archivo_subido: { nombre: string } | null };
    };
    // La ubicación en el almacén no sale del API.
    expect(documento.archivo_url).toBeNull();
    expect(documento.archivo_subido).toEqual({ nombre: 'Permiso_2028.xlsx' });

    const lista = await app().request(`/documentos/vehiculo/${vehiculoId}`);
    const { documentos } = (await lista.json()) as {
      documentos: Array<{ id: string; archivo_subido: { nombre: string } | null }>;
    };
    expect(documentos.find((d) => d.id === id)?.archivo_subido).toEqual({
      nombre: 'Permiso_2028.xlsx',
    });

    const bajada = await app().request(`/documentos/vehiculo-doc/${id}/archivo`);
    expect(bajada.status).toBe(200);
    expect(await bajada.text()).toBe(planilla);
    expect(bajada.headers.get('content-disposition')).toContain('attachment;');
    expect(bajada.headers.get('content-disposition')).toContain('Permiso_2028.xlsx');
    expect(bajada.headers.get('content-type')).toBe('application/octet-stream');
  });

  test('un HTML subido se entrega como adjunto, sin ejecutarse', async () => {
    const id = await crearDocumento('conductor');
    const subida = await subir(
      `/documentos/conductor-doc/${id}/archivo`,
      '<script>alert(1)</script>',
      'licencia.html',
    );
    expect(subida.status).toBe(201);
    const bajada = await app().request(`/documentos/conductor-doc/${id}/archivo`);
    expect(bajada.status).toBe(200);
    expect(bajada.headers.get('content-type')).toBe('application/octet-stream');
    expect(bajada.headers.get('content-disposition')?.startsWith('attachment;')).toBe(true);
    expect(bajada.headers.get('x-content-type-options')).toBe('nosniff');
    expect(bajada.headers.get('content-security-policy')).toContain('sandbox');
  });

  test('otra empresa recibe 404 y un rol sin gestión de flota 403', async () => {
    const id = await crearDocumento('vehiculo');
    expect((await subir(`/documentos/vehiculo-doc/${id}/archivo`, 'x', 'a.txt')).status).toBe(201);

    const ajena = { empresa: 'ajena' as const };
    expect(
      (await subir(`/documentos/vehiculo-doc/${id}/archivo`, 'y', 'b.txt', ajena)).status,
    ).toBe(404);
    expect((await app(ajena).request(`/documentos/vehiculo-doc/${id}/archivo`)).status).toBe(404);
    expect(
      (await app(ajena).request(`/documentos/vehiculo-doc/${id}`, { method: 'DELETE' })).status,
    ).toBe(404);

    const conductor = { rol: 'conductor' as const };
    expect(
      (await subir(`/documentos/vehiculo-doc/${id}/archivo`, 'y', 'b.txt', conductor)).status,
    ).toBe(403);
    expect((await app(conductor).request(`/documentos/vehiculo-doc/${id}/archivo`)).status).toBe(
      403,
    );
    // Lo ajeno no tocó el archivo.
    expect(await (await app().request(`/documentos/vehiculo-doc/${id}/archivo`)).text()).toBe('x');
  });

  test('reemplazar el archivo y borrar el documento borran el objeto anterior', async () => {
    const id = await crearDocumento('conductor');
    await subir(`/documentos/conductor-doc/${id}/archivo`, 'primera', 'uno.pdf');
    const primera = (await ubicacion(id, 'conductor')).slice('file:'.length);
    expect(existsSync(primera)).toBe(true);

    await subir(`/documentos/conductor-doc/${id}/archivo`, 'segunda', 'dos.pdf');
    const segunda = (await ubicacion(id, 'conductor')).slice('file:'.length);
    expect(segunda).not.toBe(primera);
    expect(existsSync(primera)).toBe(false);
    expect(await (await app().request(`/documentos/conductor-doc/${id}/archivo`)).text()).toBe(
      'segunda',
    );

    const borrado = await app().request(`/documentos/conductor-doc/${id}`, { method: 'DELETE' });
    expect(borrado.status).toBe(200);
    expect(existsSync(segunda)).toBe(false);
  });

  test('más de 15 MB responde 413, sin archivo 400 y sin almacén 503', async () => {
    const id = await crearDocumento('vehiculo');
    const grande = new Uint8Array(15 * 1024 * 1024 + 1);
    expect(
      (await subir(`/documentos/vehiculo-doc/${id}/archivo`, grande, 'grande.bin')).status,
    ).toBe(413);
    const vacio = new FormData();
    expect(
      (
        await app().request(`/documentos/vehiculo-doc/${id}/archivo`, {
          method: 'POST',
          body: vacio,
        })
      ).status,
    ).toBe(400);
    expect(
      (await subir(`/documentos/vehiculo-doc/${id}/archivo`, 'x', 'a.txt', { sinBucket: true }))
        .status,
    ).toBe(503);
    expect(await ubicacion(id, 'vehiculo')).toBe('');
  });
});
