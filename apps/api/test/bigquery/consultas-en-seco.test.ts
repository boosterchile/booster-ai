import type { Logger } from '@booster-ai/logger';
import { BigQuery } from '@google-cloud/bigquery';
import { GoogleAuth } from 'google-auth-library';
import { describe, expect, it, vi } from 'vitest';
import type { ObservabilityCache } from '../../src/services/observability/cache.js';
import { CostsService } from '../../src/services/observability/costs-service.js';
import type { FxRateService } from '../../src/services/observability/fx-rate-service.js';
import {
  type ClienteBigQuery,
  SECCIONES_OBSERVATORIO,
  crearLectorObservatorio,
} from '../../src/services/observatorio/bigquery.js';

/**
 * Corre en seco (dryRun) contra BigQuery de verdad cada consulta que arma el
 * api, con el mismo código que la arma en producción. BigQuery valida
 * sintaxis, nombres de tabla y columna, tipos y permisos sin leer datos ni
 * cobrar. Atrapa lo que los mocks no pueden: una palabra reservada, una
 * columna que no existe en el export de facturación o una vista renombrada.
 *
 * Requiere credenciales de Google (ADC). En CI las da el job
 * `bigquery-en-seco` con WIF y la cuenta `ci-bigquery-en-seco`.
 */

const PROYECTO = process.env.BQ_PROYECTO ?? 'booster-ai-494222';
const TABLA_FACTURACION =
  process.env.BILLING_EXPORT_TABLE ??
  'booster-ai-494222.billing_export.gcp_billing_export_v1_019461_C73CDE_DCE377';
const DATASET_OBSERVATORIO = process.env.BIGQUERY_OBSERVATORY_DATASET ?? 'observatory';

const logger: Logger = {
  trace: vi.fn(),
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: vi.fn(),
  child: () => logger,
} as unknown as Logger;

const sinCache = {
  getOrFetch: <T>(_clave: string, _ttl: number, leer: () => Promise<T>) => leer(),
} as unknown as ObservabilityCache;

const fxFijo = { usdToClp: async (usd: number) => usd } as unknown as FxRateService;

interface ConsultaEnSeco {
  sql: string;
  status: number;
  error: string | null;
}

/**
 * `fetch` que agrega `dryRun: true` a la consulta, la manda a BigQuery con el
 * token real y anota el resultado. Al servicio le devuelve una respuesta sin
 * filas: lo que se prueba es la consulta, no el parseo.
 */
function fetchEnSeco(anotadas: ConsultaEnSeco[]): typeof fetch {
  return async (url, init) => {
    const cuerpo = JSON.parse(String(init?.body)) as { query: string };
    const respuesta = await fetch(url, {
      ...init,
      body: JSON.stringify({ ...cuerpo, dryRun: true }),
    });
    const texto = await respuesta.text();
    anotadas.push({
      sql: cuerpo.query,
      status: respuesta.status,
      error: respuesta.ok ? null : texto.slice(0, 500),
    });
    return new Response(JSON.stringify({ jobComplete: true, schema: { fields: [] }, rows: [] }), {
      status: respuesta.ok ? 200 : respuesta.status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

describe('consultas del api contra BigQuery, en seco', () => {
  it('costos: las seis consultas del panel de costos son válidas', async () => {
    const anotadas: ConsultaEnSeco[] = [];
    const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/bigquery.readonly'] });
    const servicio = new CostsService({
      cache: sinCache,
      fxRateService: fxFijo,
      logger,
      billingExportTable: TABLA_FACTURACION,
      queryProjectId: PROYECTO,
      fetchImpl: fetchEnSeco(anotadas),
      getAccessToken: async () => {
        const token = await (await auth.getClient()).getAccessToken();
        if (!token.token) {
          throw new Error('sin token de Google: faltan credenciales (ADC)');
        }
        return token.token;
      },
    });

    await Promise.allSettled([
      servicio.getOverview(),
      servicio.getByService(30),
      servicio.getTrend(30),
      servicio.getByProject(30),
      servicio.getMonthlyHistory(12),
      servicio.getTopSkus(10),
    ]);

    expect(anotadas).toHaveLength(6);
    expect(anotadas.filter((c) => c.error !== null)).toEqual([]);
  });

  it('observatorio: las vistas de las cuatro secciones aceptan la consulta', async () => {
    const bq = new BigQuery({ projectId: PROYECTO });
    const anotadas: ConsultaEnSeco[] = [];
    const cliente: ClienteBigQuery = {
      dataset: () => {
        throw new Error('la prueba en seco no escribe en BigQuery');
      },
      query: async ({ query, params }) => {
        try {
          await bq.createQueryJob({ query, params, dryRun: true });
          anotadas.push({ sql: query, status: 200, error: null });
        } catch (error) {
          anotadas.push({ sql: query, status: 400, error: String(error).slice(0, 500) });
        }
        return [[]];
      },
    };

    await crearLectorObservatorio({ cliente, datasetId: DATASET_OBSERVATORIO }).porRegion('RM');

    expect(anotadas).toHaveLength(SECCIONES_OBSERVATORIO.length);
    expect(anotadas.filter((c) => c.error !== null)).toEqual([]);
  });
});
