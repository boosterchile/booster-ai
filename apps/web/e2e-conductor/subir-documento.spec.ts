import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, type Page, expect, test } from '@playwright/test';
import { revisarPantalla } from './a11y.js';
import { CREDENCIAL_F, reseedFlujosE2e } from './flujos.js';
import { loginCorreoClave, loginRutClave } from './helpers.js';

/**
 * Frente 7 del rediseño (`.specs/frente7-flota-diaria`, criterios 1 y 2): un
 * dueño resuelve un documento pendiente desde Flota en tres pasos, y la cifra
 * de documentos pendientes baja exactamente en uno en todas las pantallas que
 * la muestran.
 *
 * Usa la empresa de «una sola verdad» (`seed:una-verdad-e2e`): UVEA01 tiene
 * el SOAP vencido y Benito Díaz la licencia vencida en su ficha.
 */
/** Un archivo que no es PDF ni imagen: «cualquier formato». */
const ARCHIVO = {
  nombre: 'SOAP 2027.ods',
  /** El API cambia los espacios por «_» al guardar el nombre. */
  nombreGuardado: 'SOAP_2027.ods',
  contenido: 'patente;vence\nUVEA01;2027-12-31\n',
};
const TRANSPORTISTA = { rut: '74747474-5', clave: '482913', tipo: 'transporte' } as const;
const NOMBRE_EMPRESA = 'Transportes Una Verdad E2E SpA';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function sembrar(): void {
  execFileSync('pnpm', ['--filter', '@booster-ai/api', 'seed:una-verdad-e2e', '--modo=completo'], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099',
      FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'booster-ai-dev',
    },
  });
}

async function entero(page: Page, testId: string): Promise<number> {
  const elemento = page.getByTestId(testId);
  await expect(elemento).toBeVisible();
  const texto = await elemento.innerText();
  const valor = /(\d+)/.exec(texto)?.[1];
  if (valor === undefined) {
    throw new Error(`«${testId}» no tiene una cifra: «${texto}»`);
  }
  return Number(valor);
}

/** Una fecha a más de un año: el documento queda vigente, no «por vencer». */
function fechaVigente(): string {
  const fecha = new Date();
  fecha.setUTCDate(fecha.getUTCDate() + 400);
  return fecha.toISOString().slice(0, 10);
}

type Pendientes = Record<string, number>;

/** La cifra «documentos pendientes» en cada pantalla que la muestra. */
async function pendientesPorPantalla(page: Page, browser: Browser): Promise<Pendientes> {
  const lecturas: Pendientes = {};

  await page.goto('/app/booster-fleet');
  lecturas.Flota = await entero(page, 'flota-documentos-pendientes');

  await page.goto('/app');
  await expect(page.getByTestId('inicio-transportista')).toBeVisible();
  lecturas['Inicio con servicio completo'] = await entero(page, 'aviso-documentos');

  await page.goto('/app/flota?vista=documentos');
  lecturas['Documentos de Flota'] = await entero(page, 'cumplimiento-documentos-pendientes');

  const contexto = await browser.newContext();
  try {
    const panel = await contexto.newPage();
    await loginCorreoClave(panel, CREDENCIAL_F.admin);
    await panel.waitForURL(/\/app\/platform-admin/, { timeout: 20_000 });
    await expect(panel.getByTestId('indicadores-negocio')).toBeVisible();
    await panel.getByTestId('indicadores-empresa').selectOption({ label: NOMBRE_EMPRESA });
    await expect(panel.locator('[data-testid^="indicadores-de-"]')).not.toHaveAttribute(
      'data-testid',
      'indicadores-de-plataforma',
    );
    lecturas['Inicio del panel'] = await entero(panel, 'indicador-documentos-pendientes');
  } finally {
    await contexto.close();
  }
  return lecturas;
}

function todasIguales(lecturas: Pendientes, cuando: string): number {
  const valores = new Set(Object.values(lecturas));
  expect(
    valores.size,
    `${cuando}: la cifra difiere entre pantallas ${JSON.stringify(lecturas)}`,
  ).toBe(1);
  return Object.values(lecturas)[0] ?? Number.NaN;
}

test.describe.configure({ mode: 'serial' });

test.describe('frente 7: subir un documento pendiente desde Flota', () => {
  test.beforeAll(() => {
    reseedFlujosE2e();
    sembrar();
  });

  test('tres pasos, y la cifra baja en uno en todas las pantallas', async ({ page, browser }) => {
    test.setTimeout(180_000);
    await loginRutClave(page, TRANSPORTISTA);
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });

    const antes = todasIguales(await pendientesPorPantalla(page, browser), 'antes');
    expect(antes).toBeGreaterThan(1);

    // Los pasos del dueño, contados: cada acción suya pasa por `paso`.
    const pasos: string[] = [];
    const paso = async (nombre: string, accion: () => Promise<void>) => {
      pasos.push(nombre);
      await accion();
    };

    // --- Un documento de un camión: el SOAP vencido de UVEA01. ---
    await page.goto('/app/flota');
    await expect(page.getByTestId('flota-documentos-pendientes')).toBeVisible();

    await paso('1. «Subir documento» en la fila del pendiente', async () => {
      await page.getByRole('link', { name: 'Subir SOAP de la patente UVEA01' }).click();
    });
    await expect(page.getByRole('heading', { name: /Sube el SOAP de UVEA01/ })).toBeVisible();
    await expect(page.getByTestId('subir-documento-tipo')).toHaveValue('soap');
    await expect(page.getByTestId('subir-documento-quedan')).toContainText(
      `quedan ${antes - 1} pendientes`,
    );
    await revisarPantalla(page, '/app/flota/documentos/subir');

    await paso('2. La fecha de vencimiento', async () => {
      await page.getByTestId('subir-documento-vence').fill(fechaVigente());
    });
    // El archivo es opcional (`.specs/archivo-documentos-flota`): no cuenta
    // como paso. Uno que no es PDF ni imagen, para probar «cualquier formato».
    await page.getByTestId('selector-archivo-input').setInputFiles({
      name: ARCHIVO.nombre,
      mimeType: 'application/vnd.oasis.opendocument.spreadsheet',
      buffer: Buffer.from(ARCHIVO.contenido),
    });
    await expect(page.getByTestId('selector-archivo-nombre')).toHaveText(ARCHIVO.nombre);
    await paso('3. «Guardar documento»', async () => {
      await page.getByTestId('subir-documento-guardar').click();
    });

    // Vuelve a Documentos de Flota con la cifra nueva, sin recargar.
    await page.waitForURL(/\/app\/flota\?vista=documentos/, { timeout: 20_000 });
    await expect(page.getByTestId('cumplimiento-documentos-pendientes')).toHaveText(
      String(antes - 1),
    );
    expect(pasos).toHaveLength(3);
    await expect(page.getByRole('link', { name: 'Subir SOAP de la patente UVEA01' })).toHaveCount(
      0,
    );

    // El archivo quedó en la ficha del camión y se descarga igual.
    await page.goto('/app/flota?vista=documentos');
    await page.getByRole('link', { name: 'Abrir ficha de la patente UVEA01' }).first().click();
    await page.waitForURL(/\/app\/vehiculos\/[0-9a-f-]+$/);
    await page.getByTestId('configuracion-vehiculo').locator('summary').first().click();
    const descargar = page.getByRole('button', { name: `Descargar ${ARCHIVO.nombreGuardado}` });
    await expect(descargar).toBeVisible();
    const [descarga] = await Promise.all([page.waitForEvent('download'), descargar.click()]);
    expect(descarga.suggestedFilename()).toBe(ARCHIVO.nombreGuardado);
    expect(readFileSync(await descarga.path(), 'utf8')).toBe(ARCHIVO.contenido);

    const trasElCamion = await pendientesPorPantalla(page, browser);
    expect(todasIguales(trasElCamion, 'tras el documento del camión')).toBe(antes - 1);

    // --- Un documento de un conductor: la licencia vencida de Benito. ---
    // La ficha también tiene la fecha vencida: sin actualizarla, la licencia
    // nueva no dejaría de contar (spec §4).
    await page.goto('/app/flota?vista=documentos');
    await page.getByRole('link', { name: 'Subir Licencia de conducir de Benito Díaz E2E' }).click();
    await expect(
      page.getByRole('heading', { name: /Sube la licencia de conducir de Benito Díaz E2E/ }),
    ).toBeVisible();
    await page.getByTestId('subir-documento-vence').fill(fechaVigente());
    await page.getByTestId('subir-documento-guardar').click();
    await page.waitForURL(/\/app\/flota\?vista=documentos/, { timeout: 20_000 });
    await expect(page.getByTestId('cumplimiento-documentos-pendientes')).toHaveText(
      String(antes - 2),
    );
    await expect(
      page.getByRole('link', { name: 'Subir Licencia de conducir de Benito Díaz E2E' }),
    ).toHaveCount(0);

    const alFinal = await pendientesPorPantalla(page, browser);
    expect(todasIguales(alFinal, 'tras la licencia del conductor')).toBe(antes - 2);

    const informe = JSON.stringify({ pasos, antes, trasElCamion, alFinal }, null, 2);
    await test.info().attach('pendientes-por-pantalla', {
      body: informe,
      contentType: 'application/json',
    });
    process.stdout.write(`Subir un documento:\n${informe}\n`);
  });
});
