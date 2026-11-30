import { readFileSync } from 'node:fs';
import { FORMAS_ASIGNACION } from '@booster-ai/matching-algorithm';
import { describe, expect, it } from 'vitest';
import { CAUSAS_DESISTIMIENTO, FORMAS_ASIGNACION_DDL } from '../../src/db/schema.js';

/**
 * Las formas de asignar viven en tres lugares: el paquete de reglas (sin
 * dependencias), el esquema de drizzle y la restricción de la migración 0097.
 * Cambiar uno sin los otros rompe acá.
 */
const migracion = readFileSync(
  new URL('../../drizzle/0097_asignacion_el_generador_elige.sql', import.meta.url),
  'utf8',
);

function valoresDe(restriccion: string): string[] {
  const cuerpo = new RegExp(`CONSTRAINT ${restriccion}\\s+CHECK \\(([^;]*?)\\)[,;\\n]`).exec(
    migracion,
  )?.[1];
  if (!cuerpo) {
    throw new Error(`la migración 0097 no declara ${restriccion}`);
  }
  return [...cuerpo.matchAll(/'([a-z_]+)'/g)].map((m) => m[1] ?? '');
}

describe('paridad de las formas de asignar (ADR-095)', () => {
  it('paquete de reglas ≡ esquema ≡ restricción de la migración', () => {
    expect([...FORMAS_ASIGNACION_DDL]).toEqual([...FORMAS_ASIGNACION]);
    expect(valoresDe('chk_viajes_forma_asignacion')).toEqual([...FORMAS_ASIGNACION]);
  });

  it('una carga directa nunca cae en directa otra vez', () => {
    expect(valoresDe('chk_viajes_forma_si_no_acepta')).toEqual(
      FORMAS_ASIGNACION.filter((f) => f !== 'directa'),
    );
  });

  it('las causas justificadas del esquema son las de la restricción', () => {
    expect(valoresDe('chk_desistimientos_causa')).toEqual([...CAUSAS_DESISTIMIENTO]);
  });
});
