/**
 * Almacén de la foto de entrega (`.specs/foto-entrega/` §3).
 *
 * Dos backends, según `DELIVERY_EVIDENCE_BUCKET`:
 *   - un bucket de GCS (producción y staging): privado, la imagen entra y sale
 *     por el api, con la autorización de cada lectura; no hay URL firmadas;
 *   - `file:<dir>` (pruebas): disco local. Vetado con NODE_ENV=production.
 *
 * La ubicación guardada en `asignaciones.evidencia_entrega_url` es
 * `gs://<bucket>/entregas/<asignación>/<uuid>.<ext>` o su equivalente `file:`.
 * Al leer se comprueba que esa ubicación pertenece al bucket configurado: la
 * columna no puede usarse para leer otro lugar.
 */

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Storage } from '@google-cloud/storage';

export type MimeFotoEntrega = 'image/jpeg' | 'image/png';

const PREFIJO_LOCAL = 'file:';
const CARPETA = 'entregas';

/**
 * Carpetas del bucket de evidencia: fotos de entrega y respaldos de la causa
 * de un desistimiento (ADR-095 §4).
 */
export type CarpetaEvidencia = 'entregas' | 'desistimientos';

let cachedStorage: Storage | null = null;
function getStorage(): Storage {
  if (!cachedStorage) {
    cachedStorage = new Storage();
  }
  return cachedStorage;
}

export function esAlmacenLocal(bucket: string): boolean {
  return bucket.startsWith(PREFIJO_LOCAL);
}

/** Invariante de arranque: el backend de disco no existe en producción. */
export function checkEvidenciaBucketInvariants(input: {
  nodeEnv: string;
  bucket?: string | undefined;
}): string[] {
  if (input.nodeEnv === 'production' && input.bucket && esAlmacenLocal(input.bucket)) {
    return [
      'DELIVERY_EVIDENCE_BUCKET con prefijo file: no está permitido en producción (usar el bucket GCS)',
    ];
  }
  return [];
}

/**
 * Bucket que usa el api. En desarrollo (y en el E2E, que corre con
 * NODE_ENV=development) cae a una carpeta temporal si la variable no está:
 * así la foto se puede probar sin GCS. En cualquier otro entorno, sin
 * variable no hay almacén y subir responde 503.
 */
export function bucketEvidenciaEfectivo(
  nodeEnv: string,
  bucket: string | undefined,
): string | undefined {
  if (bucket) {
    return bucket;
  }
  return nodeEnv === 'development'
    ? `${PREFIJO_LOCAL}${path.join(tmpdir(), 'booster-evidencia-entrega-dev')}`
    : undefined;
}

function extension(mime: MimeFotoEntrega): 'jpg' | 'png' {
  return mime === 'image/png' ? 'png' : 'jpg';
}

function mimeDeUbicacion(ubicacion: string): MimeFotoEntrega | null {
  if (ubicacion.endsWith('.png')) {
    return 'image/png';
  }
  return ubicacion.endsWith('.jpg') ? 'image/jpeg' : null;
}

export async function guardarFotoEntrega(opts: {
  bucket: string;
  assignmentId: string;
  buffer: Buffer;
  mime: MimeFotoEntrega;
  /** Por defecto, la de las fotos de entrega. */
  carpeta?: CarpetaEvidencia;
}): Promise<string> {
  const objeto = `${opts.carpeta ?? CARPETA}/${opts.assignmentId}/${randomUUID()}.${extension(opts.mime)}`;
  if (esAlmacenLocal(opts.bucket)) {
    const raiz = opts.bucket.slice(PREFIJO_LOCAL.length);
    const destino = path.join(raiz, objeto);
    await mkdir(path.dirname(destino), { recursive: true });
    await writeFile(destino, opts.buffer);
    return `${PREFIJO_LOCAL}${destino}`;
  }
  await getStorage()
    .bucket(opts.bucket)
    .file(objeto)
    .save(opts.buffer, {
      contentType: opts.mime,
      resumable: false,
      metadata: { cacheControl: 'private, no-store' },
    });
  return `gs://${opts.bucket}/${objeto}`;
}

/**
 * Lee la foto guardada. `null` si la ubicación no es del bucket configurado,
 * si su tipo no es de imagen o si el archivo ya no existe (p. ej. expiró).
 */
export async function leerFotoEntrega(opts: {
  bucket: string;
  uri: string;
  carpeta?: CarpetaEvidencia;
}): Promise<{ buffer: Buffer; mime: MimeFotoEntrega } | null> {
  const carpeta = opts.carpeta ?? CARPETA;
  const mime = mimeDeUbicacion(opts.uri);
  if (!mime) {
    return null;
  }
  if (esAlmacenLocal(opts.bucket)) {
    if (!opts.uri.startsWith(PREFIJO_LOCAL)) {
      return null;
    }
    const base = path.resolve(opts.bucket.slice(PREFIJO_LOCAL.length), carpeta);
    const archivo = path.resolve(opts.uri.slice(PREFIJO_LOCAL.length));
    if (!archivo.startsWith(`${base}${path.sep}`)) {
      return null;
    }
    try {
      return { buffer: await readFile(archivo), mime };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }
  const prefijo = `gs://${opts.bucket}/${carpeta}/`;
  if (!opts.uri.startsWith(prefijo) || opts.uri.includes('..')) {
    return null;
  }
  const objeto = opts.uri.slice(`gs://${opts.bucket}/`.length);
  const archivo = getStorage().bucket(opts.bucket).file(objeto);
  const [existe] = await archivo.exists();
  if (!existe) {
    return null;
  }
  const [buffer] = await archivo.download();
  return { buffer, mime };
}
