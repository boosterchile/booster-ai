#!/usr/bin/env tsx
/**
 * Retrospectiva del método de combustible (solo lectura).
 *
 * Spec: .specs/metodo-combustible-cobertura/spec.md, Entrega 0.
 *
 * Corre `retrospectiveWindow` de `@booster-ai/fuel-deviation` sobre la
 * telemetría de cada camión con equipo, en ventanas de 30 días hacia atrás,
 * y suma: cobertura del balance, control de detenciones sin baja, cargas que
 * no se sostienen, candidatas que se recuperan tarde y extracciones
 * simuladas. Es la medición con que se compara un cambio al método antes y
 * después.
 *
 * **Solo lectura**: la conexión se abre con `default_transaction_read_only=on`
 * y el script no escribe en la base ni llama al trabajo de análisis.
 *
 * La salida es JSON por stdout. Los camiones van con una letra (A, B, …) en
 * vez de la patente, para que el resultado se pueda pegar en un PR de un repo
 * público. `--patentes` escribe por stderr qué patente es cada letra.
 *
 * Uso (operacional, no corre en CI):
 *   scripts/db/retrospectiva-combustible.sh [--ventanas 8] [--sin-simulacion] [--patentes] [--alcance-h 6] [--sin-validar-subidas] [--sin-recuperacion-tardia] [--ciclos-desde-el-tope]
 * o, con un túnel ya abierto y `DATABASE_URL` apuntando a él:
 *   pnpm --filter @booster-ai/api exec tsx scripts/retrospectiva-combustible.ts
 */

import { parseArgs } from 'node:util';
import {
  type RetrospectiveTotals,
  type WindowRetrospective,
  retrospectiveWindow,
  sumRetrospectives,
} from '@booster-ai/fuel-deviation';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { z } from 'zod';
import type { Db } from '../src/db/client.js';
import * as schema from '../src/db/schema.js';
import { depsAnalisisDb } from '../src/services/analisis-combustible.js';

const MS_DIA = 86_400_000;
export const DIAS_VENTANA = 30;

const envSchema = z.object({ DATABASE_URL: z.string().url() });
const argsSchema = z.object({
  ventanas: z.coerce.number().int().min(1).max(12).default(8),
  'sin-simulacion': z.boolean().default(false),
  patentes: z.boolean().default(false),
  /** Mide el método sin la validación de las subidas chicas (como antes de la Entrega 2). */
  'sin-validar-subidas': z.boolean().default(false),
  'sin-recuperacion-tardia': z.boolean().default(false),
  /** Horas hasta donde el balance busca su referencia; sin el argumento, la del método. */
  'alcance-h': z.coerce.number().min(2.5).max(48).optional(),
  /**
   * El método anterior a `.specs/calibracion-combustible-dos-medidas`: los
   * ciclos parten un tiempo fijo después de la carga, aunque el nivel siga
   * en el tope.
   */
  'ciclos-desde-el-tope': z.boolean().default(false),
});

export interface CamionRetrospectiva {
  camion: string;
  ventanas: {
    ventana: number;
    litros_por_punto: number | null;
    fuente_calibracion: WindowRetrospective['calibrationSource'];
    /** Ciclos entre cargas (o cargas registradas) con que se midió. */
    ciclos: number;
    /** Lo que dan los tramos de marcha de la ventana; null con poca marcha. */
    litros_por_punto_marcha: number | null;
    calibracion_comprobada: boolean;
    con_contador: boolean;
  }[];
  total: RetrospectiveTotals;
}

/** A, B, …, Z, AA, AB, … */
export function letraDe(indice: number): string {
  let n = indice;
  let letra = '';
  do {
    letra = String.fromCharCode(65 + (n % 26)) + letra;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letra;
}

/** Ventanas de 30 días hacia atrás desde `ahora`; la 0 es la más reciente. */
export function ventanasDe(ahora: Date, cantidad: number): { desde: Date; hasta: Date }[] {
  return Array.from({ length: cantidad }, (_, i) => {
    const hasta = new Date(ahora.getTime() - i * DIAS_VENTANA * MS_DIA);
    return { desde: new Date(hasta.getTime() - DIAS_VENTANA * MS_DIA), hasta };
  });
}

async function main(): Promise<void> {
  const env = envSchema.parse(process.env);
  const args = argsSchema.parse(
    parseArgs({
      options: {
        ventanas: { type: 'string' },
        'sin-simulacion': { type: 'boolean' },
        patentes: { type: 'boolean' },
        'alcance-h': { type: 'string' },
        'sin-validar-subidas': { type: 'boolean' },
        'sin-recuperacion-tardia': { type: 'boolean' },
        'ciclos-desde-el-tope': { type: 'boolean' },
      },
    }).values,
  );
  const pool = new pg.Pool({
    connectionString: env.DATABASE_URL,
    max: 2,
    options: '-c default_transaction_read_only=on',
  });
  const db: Db = drizzle(pool, { schema });
  const deps = depsAnalisisDb(db);
  try {
    const ahora = new Date();
    const ventanas = ventanasDe(ahora, args.ventanas);
    const vehiculos = await deps.listarVehiculos();
    const camiones: CamionRetrospectiva[] = [];
    const todas: WindowRetrospective[] = [];
    for (const [i, vehiculo] of vehiculos.entries()) {
      const camion = letraDe(i);
      if (args.patentes) {
        // rls-allowlist: script operacional de Booster, solo lectura.
        const [fila] = await db
          .select({ patente: schema.vehicles.plate })
          .from(schema.vehicles)
          .where(eq(schema.vehicles.id, vehiculo.id));
        console.error(`${camion} = ${fila?.patente ?? vehiculo.id}`);
      }
      const delCamion: WindowRetrospective[] = [];
      const detalle: CamionRetrospectiva['ventanas'] = [];
      for (const [w, { desde, hasta }] of ventanas.entries()) {
        const puntos = await deps.leerSerie(vehiculo.id, desde, hasta);
        if (puntos.length === 0) {
          continue;
        }
        const cargas = await deps.leerCargas(vehiculo.id, desde, hasta);
        const r = retrospectiveWindow(puntos, {
          declaredCapacityL: vehiculo.capacidadEstanqueL,
          records: cargas.map((c) => ({ tMs: c.cargadaEn.getTime(), liters: c.litros })),
          simulate: !args['sin-simulacion'],
          validateSmallRises: !args['sin-validar-subidas'],
          lateRecovery: !args['sin-recuperacion-tardia'],
          balanceReachMs: args['alcance-h'] != null ? args['alcance-h'] * 3_600_000 : undefined,
          cyclesBelowFull: !args['ciclos-desde-el-tope'],
        });
        delCamion.push(r);
        detalle.push({
          ventana: w,
          litros_por_punto:
            r.litersPerPoint != null ? Math.round(r.litersPerPoint * 100) / 100 : null,
          fuente_calibracion: r.calibrationSource,
          ciclos: r.calibrationCycles,
          litros_por_punto_marcha:
            r.drivingLitersPerPoint != null
              ? Math.round(r.drivingLitersPerPoint * 100) / 100
              : null,
          calibracion_comprobada: r.calibrationVerified,
          con_contador: r.hasEngineCounter,
        });
      }
      todas.push(...delCamion);
      camiones.push({ camion, ventanas: detalle, total: sumRetrospectives(delCamion) });
    }
    const conContador = todas.filter((w) => w.hasEngineCounter);
    console.log(
      JSON.stringify(
        {
          corrida_en: ahora.toISOString(),
          ventanas: args.ventanas,
          alcance_h: args['alcance-h'] ?? null,
          ciclos_bajo_el_tope: !args['ciclos-desde-el-tope'],
          dias_por_ventana: DIAS_VENTANA,
          total: sumRetrospectives(todas),
          total_con_contador: sumRetrospectives(conContador),
          camiones,
        },
        null,
        2,
      ),
    );
  } finally {
    await pool.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err: unknown) => {
    console.error('[retrospectiva-combustible] falló:', err);
    process.exit(1);
  });
}
