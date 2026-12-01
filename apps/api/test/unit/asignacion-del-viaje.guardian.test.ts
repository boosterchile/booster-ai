import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Guardián de «la asignación del viaje» (ADR-095 §4, migración 0099).
 *
 * Un viaje puede tener más de una fila en `asignaciones`: la vigente y las
 * sustituidas tras un desistimiento. Comparar `asignaciones.viaje_id` a mano
 * devuelve cualquiera de ellas. Toda consulta pasa por
 * `db/asignacion-del-viaje.ts`, que decide si filtra las sustituidas
 * (`asignacionDelViaje`) o si la fila ya está elegida (`viajeDeLaAsignacion`).
 */
const raiz = fileURLToPath(new URL('../../src/', import.meta.url));
const PUNTO_UNICO = 'db/asignacion-del-viaje.ts';

function archivos(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) {
      return archivos(ruta);
    }
    return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [ruta] : [];
  });
}

/** `eq(`, `ne(` o `inArray(` con `assignments.tripId` como uno de sus argumentos. */
const COMPARA_A_MANO =
  /\b(?:eq|ne|inArray)\(\s*(?:assignments\.tripId\s*,|[^(),]+,\s*assignments\.tripId\s*\))/g;

describe('guardián: la asignación del viaje se consulta por un solo punto', () => {
  it('ningún archivo compara asignaciones.viaje_id fuera de db/asignacion-del-viaje.ts', () => {
    const infracciones = archivos(raiz).flatMap((ruta) => {
      const nombre = relative(raiz, ruta);
      if (nombre === PUNTO_UNICO) {
        return [];
      }
      const texto = readFileSync(ruta, 'utf8');
      return [...texto.matchAll(COMPARA_A_MANO)].map((m) => {
        const linea = texto.slice(0, m.index).split('\n').length;
        return `${nombre}:${linea}  ${m[0]}`;
      });
    });
    expect(infracciones).toEqual([]);
  });

  it('el patrón reconoce las tres maneras de comparar a mano', () => {
    const casos = [
      'eq(assignments.tripId, tripId)',
      'eq(trips.id, assignments.tripId)',
      'eq(\n  assignments.tripId,\n  paradasRuta.tripId)',
      'inArray(assignments.tripId, ids)',
    ];
    for (const caso of casos) {
      expect(caso.match(COMPARA_A_MANO), caso).not.toBeNull();
    }
    expect('tripId: assignments.tripId,'.match(COMPARA_A_MANO)).toBeNull();
  });
});
