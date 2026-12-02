import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../db/client.js';
import { leerPrimerViaje, primerViajeDeEmpresa } from './primer-viaje.js';

/**
 * Unitario de «Tu primer viaje»: cómo se combinan las siete lecturas. Las
 * consultas contra Postgres real están en
 * `test/integration/primer-viaje.integration.test.ts`.
 *
 * El doble de la base responde cada `select` en el orden en que se piden:
 * camión, conductor, viaje, carga, tomada, certificado como titular y
 * certificado como transportista.
 */
function dbCon(respuestas: boolean[]): Db {
  let i = 0;
  const select = vi.fn(() => {
    const filas = respuestas[i++] ? [{ id: 'x' }] : [];
    const chain: Record<string, unknown> = {};
    chain.from = vi.fn(() => chain);
    chain.innerJoin = vi.fn(() => chain);
    chain.where = vi.fn(() => chain);
    chain.limit = vi.fn(async () => filas);
    return chain;
  });
  return { select } as never as Db;
}

const EMPRESA = 'e0000000-0000-4000-8000-000000000001';

describe('leerPrimerViaje', () => {
  it('cada lectura es un existe', async () => {
    const r = await leerPrimerViaje({
      db: dbCon([true, false, true, false, false, true, false]),
      empresaId: EMPRESA,
    });
    expect(r).toEqual({
      camion: true,
      conductor: false,
      viaje: true,
      carga: false,
      tomada: false,
      certificadoTitular: true,
      certificadoTransportista: false,
    });
  });
});

describe('primerViajeDeEmpresa', () => {
  it('una empresa sin roles no tiene pasos y no lee la base', async () => {
    const db = dbCon([]);
    const r = await primerViajeDeEmpresa({
      db,
      empresa: { id: EMPRESA, isTransportista: false, isGeneradorCarga: false },
    });
    expect(r).toBeNull();
    expect((db as unknown as { select: ReturnType<typeof vi.fn> }).select).not.toHaveBeenCalled();
  });

  it('la transportista se certifica también por el viaje que entregó', async () => {
    const r = await primerViajeDeEmpresa({
      db: dbCon([true, true, true, false, false, false, true]),
      empresa: { id: EMPRESA, isTransportista: true, isGeneradorCarga: false },
    });
    expect(r?.tipo).toBe('transportista');
    expect(r?.pasos.map((p) => p.hecho)).toEqual([true, true, true, true]);
    expect(r?.completo).toBe(true);
  });

  it('el generador no se certifica por un viaje que transportó', async () => {
    const r = await primerViajeDeEmpresa({
      db: dbCon([false, false, false, true, true, false, true]),
      empresa: { id: EMPRESA, isTransportista: false, isGeneradorCarga: true },
    });
    expect(r?.tipo).toBe('generador');
    expect(r?.pasos).toEqual([
      { clave: 'carga', hecho: true },
      { clave: 'tomada', hecho: true },
      { clave: 'certificado', hecho: false },
    ]);
    expect(r?.completo).toBe(false);
  });

  it('con los dos roles y sin flota, los pasos del generador', async () => {
    const r = await primerViajeDeEmpresa({
      db: dbCon([false, false, false, true, false, true, false]),
      empresa: { id: EMPRESA, isTransportista: true, isGeneradorCarga: true },
    });
    expect(r?.tipo).toBe('generador');
    expect(r?.completo).toBe(true);
  });
});
