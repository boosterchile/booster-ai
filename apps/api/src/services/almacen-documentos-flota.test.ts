import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  borrarArchivoDocumento,
  bucketDocumentosFlotaEfectivo,
  checkDocumentosFlotaBucketInvariants,
  disposicionAdjunto,
  esUbicacionGuardada,
  guardarArchivoDocumento,
  leerArchivoDocumento,
  nombreDeUbicacion,
  sanearNombreArchivo,
} from './almacen-documentos-flota.js';

const EMPRESA = '11111111-1111-4111-8111-111111111111';
const OTRA = '22222222-2222-4222-8222-222222222222';
const DOC = '33333333-3333-4333-8333-333333333333';
const OTRO_DOC = '44444444-4444-4444-8444-444444444444';

describe('almacén de documentos de la flota (`.specs/archivo-documentos-flota`)', () => {
  let raiz = '';
  let bucket = '';
  beforeAll(async () => {
    raiz = await mkdtemp(path.join(tmpdir(), 'docs-flota-'));
    bucket = `file:${raiz}`;
  });
  afterAll(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  it('guarda, lee y borra un archivo de cualquier formato con su nombre original', async () => {
    const contenido = Buffer.from('fecha;patente\n2027-03-01;BKTR42\n');
    const uri = await guardarArchivoDocumento({
      bucket,
      empresaId: EMPRESA,
      de: 'vehiculo',
      documentoId: DOC,
      nombre: 'Permiso circulación 2027.csv',
      buffer: contenido,
    });
    expect(uri.startsWith(`file:${raiz}/documentos-flota/${EMPRESA}/vehiculo/${DOC}/`)).toBe(true);
    expect(nombreDeUbicacion(uri)).toBe('Permiso_circulación_2027.csv');

    const leido = await leerArchivoDocumento({
      bucket,
      uri,
      empresaId: EMPRESA,
      de: 'vehiculo',
      documentoId: DOC,
    });
    expect(leido?.buffer.equals(contenido)).toBe(true);
    expect(leido?.nombre).toBe('Permiso_circulación_2027.csv');

    expect(
      await borrarArchivoDocumento({
        bucket,
        uri,
        empresaId: EMPRESA,
        de: 'vehiculo',
        documentoId: DOC,
      }),
    ).toBe('borrado');
    expect(
      await borrarArchivoDocumento({
        bucket,
        uri,
        empresaId: EMPRESA,
        de: 'vehiculo',
        documentoId: DOC,
      }),
    ).toBe('no_existia');
    expect(
      await leerArchivoDocumento({
        bucket,
        uri,
        empresaId: EMPRESA,
        de: 'vehiculo',
        documentoId: DOC,
      }),
    ).toBeNull();
  });

  it('no lee ni borra un archivo de otra empresa, de otro documento o fuera de la carpeta', async () => {
    const uri = await guardarArchivoDocumento({
      bucket,
      empresaId: EMPRESA,
      de: 'conductor',
      documentoId: DOC,
      nombre: 'licencia.pdf',
      buffer: Buffer.from('%PDF-1.4'),
    });
    const ajenos = [
      { empresaId: OTRA, de: 'conductor' as const, documentoId: DOC },
      { empresaId: EMPRESA, de: 'conductor' as const, documentoId: OTRO_DOC },
      { empresaId: EMPRESA, de: 'vehiculo' as const, documentoId: DOC },
    ];
    for (const ajeno of ajenos) {
      expect(await leerArchivoDocumento({ bucket, uri, ...ajeno })).toBeNull();
      expect(await borrarArchivoDocumento({ bucket, uri, ...ajeno })).toBe('ajeno');
    }
    const fuera = `file:${path.join(raiz, 'documentos-flota', EMPRESA, 'conductor', DOC, '..', '..', 'x')}`;
    expect(
      await leerArchivoDocumento({
        bucket,
        uri: fuera,
        empresaId: EMPRESA,
        de: 'conductor',
        documentoId: DOC,
      }),
    ).toBeNull();
    expect(
      await leerArchivoDocumento({
        bucket,
        uri: 'gs://otro-bucket/documentos-flota/x',
        empresaId: EMPRESA,
        de: 'conductor',
        documentoId: DOC,
      }),
    ).toBeNull();
    // El archivo propio sigue ahí.
    expect(await readFile(uri.slice('file:'.length))).toBeTruthy();
  });

  it('sanea el nombre: sin rutas, sin caracteres raros, con tope y con nombre por defecto', () => {
    expect(sanearNombreArchivo('../../etc/passwd')).toBe('passwd');
    expect(sanearNombreArchivo('C:\\docs\\SOAP <2027>.pdf')).toBe('SOAP__2027_.pdf');
    expect(sanearNombreArchivo('...')).toBe('archivo');
    expect(sanearNombreArchivo('')).toBe('archivo');
    expect(sanearNombreArchivo(`${'a'.repeat(300)}.pdf`)).toHaveLength(120);
  });

  it('distingue una ubicación guardada de un enlace externo', () => {
    expect(esUbicacionGuardada('gs://b/documentos-flota/x')).toBe(true);
    expect(esUbicacionGuardada('file:/tmp/x')).toBe(true);
    expect(esUbicacionGuardada('https://drive.google.com/x')).toBe(false);
    expect(esUbicacionGuardada(null)).toBe(false);
  });

  it('arma la cabecera de adjunto con el nombre en ASCII y en UTF-8', () => {
    expect(disposicionAdjunto('Licencia Peña.pdf')).toBe(
      `attachment; filename="Licencia Pen_a.pdf"; filename*=UTF-8''Licencia%20Pe%C3%B1a.pdf`,
    );
    expect(disposicionAdjunto('a"b\\c.txt')).toBe(
      `attachment; filename="a_b_c.txt"; filename*=UTF-8''a%22b%5Cc.txt`,
    );
  });

  it('veta el almacén en disco en producción y cae a una carpeta temporal solo en desarrollo', () => {
    expect(
      checkDocumentosFlotaBucketInvariants({ nodeEnv: 'production', bucket: 'file:/x' }),
    ).toHaveLength(1);
    expect(checkDocumentosFlotaBucketInvariants({ nodeEnv: 'production', bucket: 'b' })).toEqual(
      [],
    );
    expect(bucketDocumentosFlotaEfectivo('development', undefined)?.startsWith('file:')).toBe(true);
    expect(bucketDocumentosFlotaEfectivo('production', undefined)).toBeUndefined();
    expect(bucketDocumentosFlotaEfectivo('production', 'b')).toBe('b');
  });
});
