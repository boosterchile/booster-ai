import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pipelineDe } from '../components/inicio/pipeline.js';
import {
  ESTADOS_CARGA,
  ESTADOS_CARGA_ACTIVOS,
  ESTADOS_OFERTA,
  STATUS_COLORS,
  STATUS_LABELS,
} from './estados-carga.js';

/**
 * Inventario de estados (`.specs/asignacion-el-generador-elige` §7): la web
 * no depende del paquete de la máquina de estados ni del esquema de la base,
 * así que este guardián los lee como texto. Agregar un estado allá sin darle
 * texto acá rompe esta prueba.
 */
// Vitest corre con `apps/web` como directorio de trabajo.
const raiz = resolve(process.cwd(), '../..');
const leer = (ruta: string) => readFileSync(resolve(raiz, ruta), 'utf8');

function lista(fuente: string, apertura: RegExp): string[] {
  const inicio = apertura.exec(fuente);
  if (!inicio) {
    throw new Error(`no se encontró ${apertura}`);
  }
  const desde = inicio.index + inicio[0].length;
  const cuerpo = fuente.slice(desde, fuente.indexOf(']', desde));
  return [...cuerpo.matchAll(/^\s*'([a-z_]+)',?\s*$/gm)].map((m) => m[1] ?? '');
}

const estadosViaje = lista(
  leer('packages/trip-state-machine/src/estados.ts'),
  /export const ESTADOS_VIAJE = \[/,
);
const terminales = lista(
  leer('packages/trip-state-machine/src/estados.ts'),
  /export const ESTADOS_TERMINALES = \[/,
);
const estadosOferta = lista(leer('apps/api/src/db/schema.ts'), /pgEnum\('estado_oferta', \[/);

describe('inventario de estados de la carga y de la oferta', () => {
  it('la web conoce exactamente los estados de la máquina de estados', () => {
    expect(estadosViaje.length).toBeGreaterThanOrEqual(10);
    expect([...ESTADOS_CARGA]).toEqual(estadosViaje);
  });

  it('cada estado tiene texto y color', () => {
    for (const estado of ESTADOS_CARGA) {
      expect(STATUS_LABELS[estado], estado).toMatch(/\S/);
      expect(STATUS_COLORS[estado], estado).toMatch(/^bg-\S+ text-\S+$/);
    }
    expect(Object.keys(STATUS_LABELS).sort()).toEqual([...ESTADOS_CARGA].sort());
  });

  it('activos son todos los no terminales, y el Inicio los cuenta en alguna columna', () => {
    expect([...ESTADOS_CARGA_ACTIVOS].sort()).toEqual(
      estadosViaje.filter((e) => !terminales.includes(e)).sort(),
    );
    for (const estado of ESTADOS_CARGA_ACTIVOS) {
      if (estado !== 'borrador') {
        expect(pipelineDe(estado), estado).not.toBe('fuera');
      }
    }
    expect(pipelineDe('esperando_eleccion')).toBe('buscando');
  });

  it('la web conoce exactamente los estados de la oferta', () => {
    expect(estadosOferta).toContain('postulada');
    expect([...ESTADOS_OFERTA]).toEqual(estadosOferta);
  });
});
