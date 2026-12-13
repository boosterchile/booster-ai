import { is } from 'drizzle-orm';
import { PgTable, getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * Cada columna que declara `src/db/schema.ts` existe en la base migrada, con
 * el mismo tipo y la misma nulabilidad. globalSetup aplica las migraciones
 * reales, así que esta prueba compara el código con lo que Postgres tiene.
 *
 * Caso que la motiva: #1099, una columna `date` declarada como `timestamp` en
 * Drizzle. Las pruebas unitarias pasaban y la API devolvía 500 en prod.
 *
 * Solo mira la dirección Drizzle → Postgres: una columna de la base que el
 * código no declara no rompe nada en tiempo de ejecución.
 */

interface ColumnaReal {
  tabla: string;
  columna: string;
  tipo: string;
  no_nula: boolean;
}

/**
 * Lleva el tipo que entrega Drizzle (`getSQLType()`) a la forma que devuelve
 * `format_type()` de Postgres.
 */
function normalizarTipoDrizzle(tipo: string): string {
  let t = tipo.trim().toLowerCase();
  let sufijoArreglo = '';
  while (t.endsWith('[]')) {
    sufijoArreglo += '[]';
    t = t.slice(0, -2).trim();
  }
  t = t
    .replace(/\s*\(\s*/g, '(')
    .replace(/\s*,\s*/g, ',')
    .replace(/\s*\)/g, ')');

  const conLargo = /^(varchar|char)(\((\d+)\))?$/.exec(t);
  if (conLargo) {
    const base = conLargo[1] === 'varchar' ? 'character varying' : 'character';
    const largo = conLargo[3] ?? (conLargo[1] === 'char' ? '1' : undefined);
    t = largo ? `${base}(${largo})` : base;
  } else if (/^numeric\(\d+\)$/.test(t)) {
    t = t.replace(/\)$/, ',0)');
  } else if (t === 'serial') {
    t = 'integer';
  } else if (t === 'bigserial') {
    t = 'bigint';
  } else if (t === 'smallserial') {
    t = 'smallint';
  } else if (/^timestamp(\(\d+\))?$/.test(t)) {
    t = `${t} without time zone`;
  } else if (/^time(\(\d+\))?$/.test(t)) {
    t = `${t} without time zone`;
  }
  return `${t}${sufijoArreglo}`;
}

describe('integration: el esquema de Drizzle coincide con Postgres', () => {
  let handle: TestDbHandle;
  const reales = new Map<string, ColumnaReal>();

  beforeAll(async () => {
    handle = createTestDb();
    const { rows } = await handle.pool.query<ColumnaReal>(`
      SELECT c.relname AS tabla,
             a.attname AS columna,
             format_type(a.atttypid, a.atttypmod) AS tipo,
             a.attnotnull AS no_nula
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relkind IN ('r', 'p')
         AND a.attnum > 0
         AND NOT a.attisdropped
    `);
    for (const fila of rows) {
      reales.set(`${fila.tabla}.${fila.columna}`, fila);
    }
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  test('normaliza los tipos de Drizzle a la forma de Postgres', () => {
    expect(normalizarTipoDrizzle('varchar(12)')).toBe('character varying(12)');
    expect(normalizarTipoDrizzle('varchar')).toBe('character varying');
    expect(normalizarTipoDrizzle('char')).toBe('character(1)');
    expect(normalizarTipoDrizzle('numeric(10, 2)')).toBe('numeric(10,2)');
    expect(normalizarTipoDrizzle('numeric(8)')).toBe('numeric(8,0)');
    expect(normalizarTipoDrizzle('timestamp')).toBe('timestamp without time zone');
    expect(normalizarTipoDrizzle('timestamp (3) with time zone')).toBe(
      'timestamp(3) with time zone',
    );
    expect(normalizarTipoDrizzle('bigserial')).toBe('bigint');
    expect(normalizarTipoDrizzle('text[]')).toBe('text[]');
    expect(normalizarTipoDrizzle('varchar(20)[]')).toBe('character varying(20)[]');
  });

  test('cada columna declarada existe con el mismo tipo y nulabilidad', () => {
    const diferencias: string[] = [];
    let columnasRevisadas = 0;

    for (const valor of Object.values(schema)) {
      if (!is(valor, PgTable)) {
        continue;
      }
      const config = getTableConfig(valor);
      if (config.schema && config.schema !== 'public') {
        continue;
      }
      for (const columna of config.columns) {
        columnasRevisadas += 1;
        const clave = `${config.name}.${columna.name}`;
        const real = reales.get(clave);
        if (!real) {
          diferencias.push(`${clave}: Drizzle la declara y no existe en la base`);
          continue;
        }
        const tipoDrizzle = normalizarTipoDrizzle(columna.getSQLType());
        if (tipoDrizzle !== real.tipo) {
          diferencias.push(`${clave}: Drizzle dice "${tipoDrizzle}", la base tiene "${real.tipo}"`);
        }
        if (columna.notNull !== real.no_nula) {
          diferencias.push(
            `${clave}: Drizzle dice ${columna.notNull ? 'NOT NULL' : 'NULL'}, la base dice ${real.no_nula ? 'NOT NULL' : 'NULL'}`,
          );
        }
      }
    }

    expect(columnasRevisadas).toBeGreaterThan(0);
    expect(diferencias).toEqual([]);
  });
});
