/**
 * Almacén de los archivos de los documentos de la flota
 * (`.specs/archivo-documentos-flota`).
 *
 * Dos backends, según `FLEET_DOCUMENTS_BUCKET`:
 *   - un bucket de GCS (producción y staging): privado; el archivo entra y sale
 *     por el api, con la autorización de cada lectura; no hay URL firmadas;
 *   - `file:<dir>` (pruebas): disco local. Vetado con NODE_ENV=production.
 *
 * La ubicación guardada en `archivo_url` es
 * `gs://<bucket>/documentos-flota/<empresa>/<vehiculo|conductor>/<documento>/<uuid>-<nombre>`
 * o su equivalente `file:`. Al leer o borrar se comprueba que la ubicación es
 * la de ese documento de esa empresa: la columna no sirve para llegar a otro
 * archivo.
 */

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Storage } from '@google-cloud/storage';

export type DuenoDocumento = 'vehiculo' | 'conductor';

/** Tope de un archivo: el mismo de los documentos de transporte. */
export const MAX_ARCHIVO_DOCUMENTO_BYTES = 15 * 1024 * 1024;

const PREFIJO_LOCAL = 'file:';
const CARPETA = 'documentos-flota';
const LARGO_MAX_NOMBRE = 120;

let cachedStorage: Storage | null = null;
function getStorage(): Storage {
  if (!cachedStorage) {
    cachedStorage = new Storage();
  }
  return cachedStorage;
}

function esAlmacenLocal(bucket: string): boolean {
  return bucket.startsWith(PREFIJO_LOCAL);
}

/** Invariante de arranque: el backend de disco no existe en producción. */
export function checkDocumentosFlotaBucketInvariants(input: {
  nodeEnv: string;
  bucket?: string | undefined;
}): string[] {
  if (input.nodeEnv === 'production' && input.bucket && esAlmacenLocal(input.bucket)) {
    return [
      'FLEET_DOCUMENTS_BUCKET con prefijo file: no está permitido en producción (usar el bucket GCS)',
    ];
  }
  return [];
}

/**
 * Bucket que usa el api. En desarrollo (y en el E2E, que corre con
 * NODE_ENV=development) cae a una carpeta temporal si la variable no está.
 * En cualquier otro entorno, sin variable no hay almacén y subir responde 503.
 */
export function bucketDocumentosFlotaEfectivo(
  nodeEnv: string,
  bucket: string | undefined,
): string | undefined {
  if (bucket) {
    return bucket;
  }
  return nodeEnv === 'development'
    ? `${PREFIJO_LOCAL}${path.join(tmpdir(), 'booster-documentos-flota-dev')}`
    : undefined;
}

/** Una ubicación que solo puede escribir la subida (no un enlace externo). */
export function esUbicacionGuardada(url: string | null | undefined): boolean {
  if (!url) {
    return false;
  }
  return url.startsWith('gs://') || url.startsWith(PREFIJO_LOCAL);
}

/**
 * El nombre que se guarda en la ruta del objeto: sin separadores de ruta ni
 * caracteres de control, con a lo más 120 caracteres.
 */
export function sanearNombreArchivo(nombre: string): string {
  const base = nombre.split(/[\\/]/).pop() ?? '';
  const limpio = base
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}._ -]/gu, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, LARGO_MAX_NOMBRE);
  return limpio.length > 0 ? limpio : 'archivo';
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** El nombre original, que va en la ruta después del uuid. */
export function nombreDeUbicacion(uri: string): string | null {
  const ultimo = uri.split('/').pop() ?? '';
  const m = new RegExp(`^${UUID}-(.+)$`, 'i').exec(ultimo);
  return m?.[1] ?? null;
}

function carpetaDe(opts: { empresaId: string; de: DuenoDocumento; documentoId: string }): string {
  return `${CARPETA}/${opts.empresaId}/${opts.de}/${opts.documentoId}`;
}

export async function guardarArchivoDocumento(opts: {
  bucket: string;
  empresaId: string;
  de: DuenoDocumento;
  documentoId: string;
  nombre: string;
  buffer: Buffer;
}): Promise<string> {
  const objeto = `${carpetaDe(opts)}/${randomUUID()}-${sanearNombreArchivo(opts.nombre)}`;
  if (esAlmacenLocal(opts.bucket)) {
    const destino = path.join(opts.bucket.slice(PREFIJO_LOCAL.length), objeto);
    await mkdir(path.dirname(destino), { recursive: true });
    await writeFile(destino, opts.buffer);
    return `${PREFIJO_LOCAL}${destino}`;
  }
  await getStorage()
    .bucket(opts.bucket)
    .file(objeto)
    .save(opts.buffer, {
      // El api lo entrega siempre como adjunto: el tipo no se usa al servir.
      contentType: 'application/octet-stream',
      resumable: false,
      metadata: { cacheControl: 'private, no-store' },
    });
  return `gs://${opts.bucket}/${objeto}`;
}

/**
 * El objeto al que apunta la ubicación, si es del bucket configurado y de la
 * carpeta de ese documento; si no, `null`.
 */
function resolver(opts: {
  bucket: string;
  uri: string;
  empresaId: string;
  de: DuenoDocumento;
  documentoId: string;
}): { tipo: 'local'; archivo: string } | { tipo: 'gcs'; objeto: string } | null {
  const carpeta = carpetaDe(opts);
  if (esAlmacenLocal(opts.bucket)) {
    if (!opts.uri.startsWith(PREFIJO_LOCAL)) {
      return null;
    }
    const base = path.resolve(opts.bucket.slice(PREFIJO_LOCAL.length), carpeta);
    const archivo = path.resolve(opts.uri.slice(PREFIJO_LOCAL.length));
    return archivo.startsWith(`${base}${path.sep}`) ? { tipo: 'local', archivo } : null;
  }
  const prefijo = `gs://${opts.bucket}/${carpeta}/`;
  if (!opts.uri.startsWith(prefijo) || opts.uri.includes('..')) {
    return null;
  }
  return { tipo: 'gcs', objeto: opts.uri.slice(`gs://${opts.bucket}/`.length) };
}

/**
 * Lee el archivo. `null` si la ubicación no corresponde a ese documento o si
 * el archivo ya no existe.
 */
export async function leerArchivoDocumento(opts: {
  bucket: string;
  uri: string;
  empresaId: string;
  de: DuenoDocumento;
  documentoId: string;
}): Promise<{ buffer: Buffer; nombre: string } | null> {
  const destino = resolver(opts);
  if (!destino) {
    return null;
  }
  const nombre = nombreDeUbicacion(opts.uri) ?? 'archivo';
  if (destino.tipo === 'local') {
    try {
      return { buffer: await readFile(destino.archivo), nombre };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }
  const archivo = getStorage().bucket(opts.bucket).file(destino.objeto);
  const [existe] = await archivo.exists();
  if (!existe) {
    return null;
  }
  const [buffer] = await archivo.download();
  return { buffer, nombre };
}

/**
 * Borra el archivo. No falla si ya no existía; sí falla si la ubicación no es
 * de ese documento (no se borra lo que no es suyo) o si el almacén responde
 * con error.
 */
export async function borrarArchivoDocumento(opts: {
  bucket: string;
  uri: string;
  empresaId: string;
  de: DuenoDocumento;
  documentoId: string;
}): Promise<'borrado' | 'no_existia' | 'ajeno'> {
  const destino = resolver(opts);
  if (!destino) {
    return 'ajeno';
  }
  if (destino.tipo === 'local') {
    try {
      await unlink(destino.archivo);
      return 'borrado';
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return 'no_existia';
      }
      throw err;
    }
  }
  await getStorage().bucket(opts.bucket).file(destino.objeto).delete({ ignoreNotFound: true });
  return 'borrado';
}

/** `Content-Disposition` de un adjunto, con el nombre en ASCII y en UTF-8 (RFC 6266). */
export function disposicionAdjunto(nombre: string): string {
  const ascii = nombre
    .normalize('NFD')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nombre)}`;
}
