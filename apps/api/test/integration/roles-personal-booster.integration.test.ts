import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Logger } from '@booster-ai/logger';
import { eq } from 'drizzle-orm';
import type { Auth } from 'firebase-admin/auth';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Db } from '../../src/db/client.js';
import * as schema from '../../src/db/schema.js';
import { createInvitacionCorreoToken } from '../../src/services/invitar-correo-cuenta-token.js';
import { crearCuentaDesdeInvitacion } from '../../src/services/invitar-correo-cuenta.js';
import { rutAleatorio } from '../helpers/rut-aleatorio.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * `.specs/roles-personal-booster/spec.md` (ADR-102), criterio 10: la migración
 * que agrega el rol del personal y lo escribe en las cuentas ya marcadas.
 *
 * globalSetup aplica todas las migraciones sobre una base vacía, así que el
 * `UPDATE` no encontró filas. Acá se preparan las filas y se ejecuta el texto
 * de la sentencia, leído del archivo `.sql`. Cada prueba que la ejecuta corre
 * en una transacción que se deshace: las cuentas de las demás suites no cambian.
 */
const UP = readFileSync(
  new URL('../../drizzle/0105_rol_personal_booster.sql', import.meta.url),
  'utf8',
);
const DOWN = readFileSync(
  new URL('../../drizzle/down/0105_rol_personal_booster.down.sql', import.meta.url),
  'utf8',
);

/** Las sentencias del archivo, sin las líneas de comentario. */
function sentencias(sql: string): string[] {
  return sql
    .split('--> statement-breakpoint')
    .map((trozo) =>
      trozo
        .split('\n')
        .filter((linea) => !linea.trimStart().startsWith('--'))
        .join('\n')
        .trim(),
    )
    .filter((trozo) => trozo.length > 0);
}

const noop = (): void => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => logger,
} as unknown as Logger;

describe('integration: migración 0105 — rol del personal de Booster', () => {
  let handle: TestDbHandle;
  beforeAll(() => {
    handle = createTestDb();
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  async function crearCuenta(o: {
    marcada: boolean;
    rol?: 'administrador' | 'operaciones' | null;
  }): Promise<string> {
    const s = randomUUID().slice(0, 8);
    const [fila] = await handle.db
      .insert(schema.users)
      .values({
        firebaseUid: `fb-rol-${s}`,
        email: `rol-${s}@prueba.invalid`,
        fullName: `Rol ${s}`,
        rut: rutAleatorio(),
        status: 'activo',
        isPlatformAdmin: o.marcada,
        rolPersonalBooster: o.rol ?? null,
      })
      .returning({ id: schema.users.id });
    if (!fila) {
      throw new Error('fixture: cuenta no creada');
    }
    return fila.id;
  }

  test('el archivo trae una sola sentencia que escribe datos: el UPDATE de usuarios', () => {
    const queEscriben = sentencias(UP).filter((s) => /^(UPDATE|INSERT|DELETE)\b/i.test(s));
    expect(queEscriben).toHaveLength(1);
    expect(queEscriben[0]).toMatch(/^UPDATE\s+usuarios\b/i);
  });

  test('el UPDATE deja como administrador a la cuenta marcada sin rol y no toca a las demás', async () => {
    const marcada = await crearCuenta({ marcada: true });
    const sinMarca = await crearCuenta({ marcada: false });
    const yaOperaciones = await crearCuenta({ marcada: true, rol: 'operaciones' });
    const update = sentencias(UP).find((s) => /^UPDATE\b/i.test(s));
    if (!update) {
      throw new Error('la migración no trae el UPDATE');
    }

    const cliente = await handle.pool.connect();
    try {
      await cliente.query('BEGIN');
      await cliente.query(update);
      const filas = await cliente.query<{ id: string; rol: string | null }>(
        'SELECT id, rol_personal_booster::text AS rol FROM usuarios WHERE id = ANY($1)',
        [[marcada, sinMarca, yaOperaciones]],
      );
      const porId = Object.fromEntries(filas.rows.map((f) => [f.id, f.rol]));
      expect(porId).toEqual({
        [marcada]: 'administrador',
        [sinMarca]: null,
        [yaOperaciones]: 'operaciones',
      });

      // Correrla dos veces no cambia nada más.
      const segunda = await cliente.query(update);
      expect(segunda.rowCount).toBe(0);

      // Consulta de control de la spec, sobre las filas de esta prueba: nadie
      // sin marca queda con rol.
      const control = await cliente.query<{ n: string }>(
        'SELECT count(*) AS n FROM usuarios WHERE NOT es_admin_plataforma AND rol_personal_booster IS NOT NULL AND id = ANY($1)',
        [[marcada, sinMarca, yaOperaciones]],
      );
      expect(control.rows[0]?.n).toBe('0');
    } finally {
      await cliente.query('ROLLBACK');
      cliente.release();
    }

    // Fuera de la transacción, las filas siguen como se prepararon.
    const [fila] = await handle.db
      .select({ rol: schema.users.rolPersonalBooster })
      .from(schema.users)
      .where(eq(schema.users.id, marcada));
    expect(fila?.rol).toBeNull();
  });

  test('el tipo tiene los dos roles de D1 y las tres columnas admiten NULL', async () => {
    const roles = await handle.pool.query<{ rol: string }>(
      `SELECT e.enumlabel AS rol
         FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = 'rol_personal_booster'
        ORDER BY e.enumsortorder`,
    );
    expect(roles.rows.map((r) => r.rol)).toEqual(['administrador', 'operaciones']);

    const columnas = await handle.pool.query<{ tabla: string; columna: string; nula: string }>(
      `SELECT table_name AS tabla, column_name AS columna, is_nullable AS nula
         FROM information_schema.columns
        WHERE table_schema = 'public' AND udt_name = 'rol_personal_booster'
        ORDER BY table_name`,
    );
    expect(columnas.rows).toEqual([
      { tabla: 'confirmaciones_acceso_booster', columna: 'rol', nula: 'YES' },
      { tabla: 'invitaciones_correo_cuenta', columna: 'rol', nula: 'YES' },
      { tabla: 'usuarios', columna: 'rol_personal_booster', nula: 'YES' },
    ]);
  });

  test('la reversa quita las tres columnas y el tipo', async () => {
    const cliente = await handle.pool.connect();
    try {
      await cliente.query('BEGIN');
      await cliente.query(DOWN);
      const columnas = await cliente.query(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND udt_name = 'rol_personal_booster'",
      );
      expect(columnas.rowCount).toBe(0);
      const tipo = await cliente.query(
        "SELECT 1 FROM pg_type WHERE typname = 'rol_personal_booster'",
      );
      expect(tipo.rowCount).toBe(0);
    } finally {
      await cliente.query('ROLLBACK');
      cliente.release();
    }
  });
});

describe('integration: la cuenta creada desde una invitación del personal nace con rol', () => {
  let handle: TestDbHandle;
  let emisorId: string;
  beforeAll(async () => {
    handle = createTestDb();
    const s = randomUUID().slice(0, 8);
    const [emisor] = await handle.db
      .insert(schema.users)
      .values({
        firebaseUid: `fb-emisor-${s}`,
        email: `emisor-${s}@prueba.invalid`,
        fullName: 'Emisor',
        status: 'activo',
        isPlatformAdmin: true,
        rolPersonalBooster: 'administrador',
      })
      .returning({ id: schema.users.id });
    emisorId = emisor?.id ?? '';
  });
  afterAll(async () => {
    await handle.pool.end();
  });

  const firebaseAuth = {
    createUser: async () => ({ uid: `fb-inv-${randomUUID().slice(0, 8)}` }),
    deleteUser: async () => undefined,
  } as unknown as Auth;

  async function crearDesdeInvitacion(rol: 'administrador' | 'operaciones' | null) {
    const { token, tokenHash } = createInvitacionCorreoToken();
    const email = `inv-${randomUUID().slice(0, 8)}@prueba.invalid`;
    await handle.db.insert(schema.invitacionesCorreoCuenta).values({
      email,
      tipo: 'personal_booster',
      tokenHash,
      expiraEn: new Date(Date.now() + 60 * 60 * 1000),
      emitidoPorUsuarioId: emisorId,
      organizacionStakeholderId: null,
      rol,
    });
    const r = await crearCuentaDesdeInvitacion({
      db: handle.db as unknown as Db,
      logger,
      firebaseAuth,
      token,
      fullName: 'Persona Invitada',
      password: 'una-clave-larga-de-prueba',
      rut: rutAleatorio(),
    });
    if (!r.ok) {
      throw new Error(`la invitación no creó la cuenta: ${r.code}`);
    }
    const [cuenta] = await handle.db
      .select({
        marcada: schema.users.isPlatformAdmin,
        rol: schema.users.rolPersonalBooster,
      })
      .from(schema.users)
      .where(eq(schema.users.id, r.userId));
    return cuenta;
  }

  test('una invitación sin rol crea la cuenta marcada como operaciones', async () => {
    expect(await crearDesdeInvitacion(null)).toEqual({ marcada: true, rol: 'operaciones' });
  });

  test('una invitación con rol administrador crea la cuenta como administrador', async () => {
    expect(await crearDesdeInvitacion('administrador')).toEqual({
      marcada: true,
      rol: 'administrador',
    });
  });
});
