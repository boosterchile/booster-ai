import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  bucketEvidenciaEfectivo,
  checkEvidenciaBucketInvariants,
  esAlmacenLocal,
  guardarFotoEntrega,
  leerFotoEntrega,
} from './almacen-evidencia-entrega.js';

const dir = mkdtempSync(path.join(tmpdir(), 'evidencia-'));
const BUCKET = `file:${dir}`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('almacén de evidencia de entrega (backend local)', () => {
  it('guarda y vuelve a leer la misma imagen, con su tipo', async () => {
    const uri = await guardarFotoEntrega({
      bucket: BUCKET,
      assignmentId: 'a-1',
      buffer: JPEG,
      mime: 'image/jpeg',
    });
    expect(uri).toMatch(new RegExp(`^file:${dir}/entregas/a-1/[0-9a-f-]{36}\\.jpg$`));
    const leida = await leerFotoEntrega({ bucket: BUCKET, uri });
    expect(leida?.mime).toBe('image/jpeg');
    expect(leida?.buffer.equals(JPEG)).toBe(true);
  });

  it('un PNG conserva su extensión y su tipo', async () => {
    const uri = await guardarFotoEntrega({
      bucket: BUCKET,
      assignmentId: 'a-2',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      mime: 'image/png',
    });
    expect(uri.endsWith('.png')).toBe(true);
    expect((await leerFotoEntrega({ bucket: BUCKET, uri }))?.mime).toBe('image/png');
  });

  it('no lee una ubicación fuera del bucket configurado', async () => {
    expect(await leerFotoEntrega({ bucket: BUCKET, uri: 'file:/etc/passwd' })).toBeNull();
    expect(
      await leerFotoEntrega({ bucket: BUCKET, uri: `file:${dir}/entregas/../../etc/passwd` }),
    ).toBeNull();
    expect(await leerFotoEntrega({ bucket: BUCKET, uri: 'gs://otro/entregas/a/x.jpg' })).toBeNull();
  });

  it('un archivo que ya no existe se lee como ausente', async () => {
    expect(
      await leerFotoEntrega({ bucket: BUCKET, uri: `file:${dir}/entregas/a-1/no-existe.jpg` }),
    ).toBeNull();
  });
});

describe('bucketEvidenciaEfectivo', () => {
  it('la variable manda en cualquier entorno', () => {
    expect(bucketEvidenciaEfectivo('production', 'b-prod')).toBe('b-prod');
    expect(bucketEvidenciaEfectivo('development', 'file:/x')).toBe('file:/x');
  });

  it('sin variable: carpeta temporal solo en desarrollo', () => {
    expect(bucketEvidenciaEfectivo('development', undefined)).toMatch(
      /^file:.*booster-evidencia-entrega-dev$/,
    );
    expect(bucketEvidenciaEfectivo('production', undefined)).toBeUndefined();
    expect(bucketEvidenciaEfectivo('test', undefined)).toBeUndefined();
  });
});

describe('invariantes del bucket de evidencia', () => {
  it('file: es local; un nombre de bucket no', () => {
    expect(esAlmacenLocal('file:/tmp/x')).toBe(true);
    expect(esAlmacenLocal('booster-delivery-evidence-prod')).toBe(false);
  });

  it('en producción un bucket file: impide arrancar', () => {
    expect(
      checkEvidenciaBucketInvariants({ nodeEnv: 'production', bucket: 'file:/tmp/x' }),
    ).toEqual([expect.stringContaining('DELIVERY_EVIDENCE_BUCKET')]);
  });

  it('fuera de producción, o con un bucket real o ausente, no hay objeción', () => {
    expect(
      checkEvidenciaBucketInvariants({ nodeEnv: 'development', bucket: 'file:/tmp/x' }),
    ).toEqual([]);
    expect(checkEvidenciaBucketInvariants({ nodeEnv: 'production', bucket: 'b-prod' })).toEqual([]);
    expect(checkEvidenciaBucketInvariants({ nodeEnv: 'production', bucket: undefined })).toEqual(
      [],
    );
  });
});
