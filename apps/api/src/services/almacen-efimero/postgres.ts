import { createHash } from 'node:crypto';
import type { Logger } from '@booster-ai/logger';
import type { ClienteKv, PipelineKv } from './tipos.js';

/**
 * `ClienteKv` sobre la tabla `almacen_efimero` de Cloud SQL (migración 0110).
 * Reemplaza a Memorystore Redis sin costo extra: usa el pool del api que ya
 * existe, sin conexiones nuevas.
 *
 * Cada operación es UNA sentencia SQL autocommit, atómica por sí misma (el
 * `INSERT … ON CONFLICT` toma el lock de la fila). La hora es la de la base
 * (`now()`), igual para todas las instancias de Cloud Run.
 *
 * La tabla es UNLOGGED: no escribe WAL, y después de una caída (no de un
 * reinicio limpio) Postgres la vacía. Es la misma durabilidad que tenía el
 * Redis BASIC (sin persistencia): contadores, tickets de 60 s y sesiones del
 * bot de 30 min, nada que haya que recuperar.
 *
 * Las filas vencidas no se leen nunca (todas las lecturas filtran por
 * `expira_en`) y `limpiarVencidas` las borra por tandas.
 */

/** Lo mínimo de `pg.Pool` que se usa; el test pasa uno falso. */
export interface PoolConsultas {
  query(
    texto: string,
    valores?: unknown[],
  ): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>;
}

const VIGENTE = '(expira_en IS NULL OR expira_en > now())';
const VENCIDA = 'a.expira_en IS NOT NULL AND a.expira_en <= now()';
const EXPIRA = 'now() + make_interval(secs => $2::double precision)';

/** INCR + EXPIRE NX en una sola sentencia (el patrón de todos los límites). */
const SQL_INCR_CON_VENTANA = `
INSERT INTO almacen_efimero AS a (clave, valor, expira_en)
VALUES ($1, '1', ${EXPIRA})
ON CONFLICT (clave) DO UPDATE SET
  valor = CASE WHEN ${VENCIDA} THEN '1' ELSE (a.valor::bigint + 1)::text END,
  expira_en = CASE WHEN ${VENCIDA} THEN EXCLUDED.expira_en
                   ELSE COALESCE(a.expira_en, EXCLUDED.expira_en) END
RETURNING valor::bigint AS valor, (expira_en = ${EXPIRA}) AS ttl_puesto`;

/** INCR suelto: sin TTL, como Redis (si venció, parte de nuevo en 1). */
const SQL_INCR = `
INSERT INTO almacen_efimero AS a (clave, valor, expira_en)
VALUES ($1, '1', NULL)
ON CONFLICT (clave) DO UPDATE SET
  valor = CASE WHEN ${VENCIDA} THEN '1' ELSE (a.valor::bigint + 1)::text END,
  expira_en = CASE WHEN ${VENCIDA} THEN NULL ELSE a.expira_en END
RETURNING valor::bigint AS valor`;

/** EXPIRE NX suelto: solo si la clave existe, está vigente y no tiene TTL. */
const SQL_EXPIRE_NX = `
UPDATE almacen_efimero SET expira_en = ${EXPIRA}
WHERE clave = $1 AND expira_en IS NULL`;

const SQL_SET_EX = `
INSERT INTO almacen_efimero AS a (clave, valor, expira_en)
VALUES ($1, $3, ${EXPIRA})
ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, expira_en = EXCLUDED.expira_en`;

/** SET NX EX: la rama UPDATE solo corre si la fila existente ya venció. */
const SQL_SET_EX_NX = `
INSERT INTO almacen_efimero AS a (clave, valor, expira_en)
VALUES ($1, $3, ${EXPIRA})
ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, expira_en = EXCLUDED.expira_en
WHERE ${VENCIDA}
RETURNING 1 AS tomada`;

const SQL_GET = `SELECT valor FROM almacen_efimero WHERE clave = $1 AND ${VIGENTE}`;

const SQL_GETDEL = `
DELETE FROM almacen_efimero WHERE clave = $1
RETURNING valor, ${VIGENTE} AS vigente`;

const SQL_DEL = `
DELETE FROM almacen_efimero WHERE clave = $1
RETURNING ${VIGENTE} AS vigente`;

const SQL_LIMPIAR = `
DELETE FROM almacen_efimero
WHERE clave IN (
  SELECT clave FROM almacen_efimero
  WHERE expira_en IS NOT NULL AND expira_en <= now()
  LIMIT $1
)`;

type Operacion =
  | { tipo: 'incr'; clave: string }
  | { tipo: 'expire'; clave: string; segundos: number };

/**
 * Las claves llevan partes que vienen de la request (IP de X-Forwarded-For,
 * RUT). Un índice btree de Postgres no acepta claves de más de ~2,7 KB, y un
 * error ahí haría fallar cerrado (503) el endpoint. Las claves largas se
 * reemplazan por su SHA-256: siguen siendo distintas entre sí y de largo fijo.
 */
const MAX_BYTES_CLAVE = 400;
export function normalizarClave(clave: string): string {
  if (Buffer.byteLength(clave, 'utf8') <= MAX_BYTES_CLAVE) {
    return clave;
  }
  return `sha256:${createHash('sha256').update(clave).digest('hex')}`;
}

function validarSegundos(segundos: number): void {
  if (!Number.isFinite(segundos) || segundos <= 0) {
    throw new Error(`almacen-efimero: TTL inválido (${segundos})`);
  }
}

export class AlmacenEfimeroPostgres implements ClienteKv {
  constructor(private readonly pool: PoolConsultas) {}

  async get(clave: string): Promise<string | null> {
    const { rows } = await this.pool.query(SQL_GET, [normalizarClave(clave)]);
    const valor = rows[0]?.valor;
    return typeof valor === 'string' ? valor : null;
  }

  set(clave: string, valor: string, modo: 'EX', segundos: number): Promise<unknown>;
  set(
    clave: string,
    valor: string,
    modo: 'EX',
    segundos: number,
    condicion: 'NX',
  ): Promise<'OK' | null>;
  async set(
    clave: string,
    valor: string,
    _modo: 'EX',
    segundos: number,
    condicion?: 'NX',
  ): Promise<'OK' | null> {
    validarSegundos(segundos);
    if (condicion === 'NX') {
      const { rowCount } = await this.pool.query(SQL_SET_EX_NX, [
        normalizarClave(clave),
        segundos,
        valor,
      ]);
      return rowCount === 1 ? 'OK' : null;
    }
    await this.pool.query(SQL_SET_EX, [normalizarClave(clave), segundos, valor]);
    return 'OK';
  }

  async getdel(clave: string): Promise<string | null> {
    const { rows } = await this.pool.query(SQL_GETDEL, [normalizarClave(clave)]);
    const fila = rows[0];
    if (!fila || fila.vigente !== true || typeof fila.valor !== 'string') {
      return null;
    }
    return fila.valor;
  }

  async del(clave: string): Promise<number> {
    const { rows } = await this.pool.query(SQL_DEL, [normalizarClave(clave)]);
    return rows.filter((f) => f.vigente === true).length;
  }

  multi(): PipelineKv {
    const operaciones: Operacion[] = [];
    const pipeline: PipelineKv = {
      incr: (clave) => {
        operaciones.push({ tipo: 'incr', clave });
        return pipeline;
      },
      expire: (clave, segundos) => {
        operaciones.push({ tipo: 'expire', clave, segundos });
        return pipeline;
      },
      exec: () => this.ejecutar(operaciones),
    };
    return pipeline;
  }

  /**
   * Corre las operaciones en orden. Un `incr(k)` seguido de `expire(k, s,
   * 'NX')` se funde en una sola sentencia atómica, así nunca queda un
   * contador sin vencimiento si el proceso muere entre medio. Devuelve la
   * forma de `exec()` de ioredis: `[error, resultado]` por operación.
   * Si la base falla, lanza (los límites fallan cerrados con 503).
   */
  private async ejecutar(operaciones: Operacion[]): Promise<Array<[Error | null, unknown]>> {
    const resultados: Array<[Error | null, unknown]> = [];
    for (let i = 0; i < operaciones.length; i++) {
      const op = operaciones[i] as Operacion;
      const siguiente = operaciones[i + 1];
      if (op.tipo === 'incr' && siguiente?.tipo === 'expire' && siguiente.clave === op.clave) {
        validarSegundos(siguiente.segundos);
        const { rows } = await this.pool.query(SQL_INCR_CON_VENTANA, [
          normalizarClave(op.clave),
          siguiente.segundos,
        ]);
        resultados.push([null, Number(rows[0]?.valor)]);
        resultados.push([null, rows[0]?.ttl_puesto === true ? 1 : 0]);
        i++;
        continue;
      }
      if (op.tipo === 'incr') {
        const { rows } = await this.pool.query(SQL_INCR, [normalizarClave(op.clave)]);
        resultados.push([null, Number(rows[0]?.valor)]);
        continue;
      }
      validarSegundos(op.segundos);
      const { rowCount } = await this.pool.query(SQL_EXPIRE_NX, [
        normalizarClave(op.clave),
        op.segundos,
      ]);
      resultados.push([null, rowCount === 1 ? 1 : 0]);
    }
    return resultados;
  }

  /** Borra hasta `tope` filas vencidas. Devuelve cuántas borró. */
  async limpiarVencidas(tope = 5000): Promise<number> {
    const { rowCount } = await this.pool.query(SQL_LIMPIAR, [tope]);
    return rowCount ?? 0;
  }

  /**
   * Limpieza periódica de filas vencidas. Varias instancias pueden correrla
   * a la vez sin problema (cada DELETE toma filas distintas o ninguna). El
   * timer no retiene el proceso. Devuelve la función que lo detiene.
   */
  iniciarLimpieza(opts: { logger: Logger; intervaloMs?: number }): () => void {
    const timer = setInterval(() => {
      this.limpiarVencidas().then(
        (borradas) => {
          if (borradas > 0) {
            opts.logger.debug({ borradas }, 'almacen-efimero: filas vencidas borradas');
          }
        },
        (err: unknown) => {
          opts.logger.warn(
            { err: err instanceof Error ? err.message : String(err) },
            'almacen-efimero: la limpieza de vencidas falló (no bloqueante)',
          );
        },
      );
    }, opts.intervaloMs ?? 300_000);
    timer.unref();
    return () => clearInterval(timer);
  }
}
