import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, type Page, expect, test } from '@playwright/test';
import { revisarPantalla } from './a11y.js';
import { datetimeLocal } from './flujos.js';
import { loginRutClave } from './helpers.js';

/**
 * Desistir de un viaje, de punta a punta (`.specs/asignacion-el-generador-elige`,
 * criterio 9; ADR-095 §4). Un generador y dos transportistas:
 *
 *   1. el generador publica una carga y el primer transportista la acepta;
 *   2. ese transportista desiste a tiempo: ve lo que implica antes de
 *      confirmar y, después, que no tiene consecuencia;
 *   3. la carga vuelve a ofertarse, pero no a él;
 *   4. el segundo transportista la acepta y el generador lo ve asignado, con
 *      el mismo código de carga.
 *
 * Siembra: `apps/api/scripts/seed-elijo-yo-e2e.ts` (las tres empresas, sin carga).
 */
const GENERADORA = { rut: '56565656-2', clave: '482913', tipo: 'carga' } as const;
const UNO = {
  cred: { rut: '55555555-5', clave: '482913', tipo: 'transporte' } as const,
  empresa: 'Transportes Elijo Uno E2E SpA',
};
const DOS = {
  cred: { rut: '54545454-8', clave: '482913', tipo: 'transporte' } as const,
  empresa: 'Transportes Elijo Dos E2E SpA',
};

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function sembrar(): void {
  execFileSync('pnpm', ['--filter', '@booster-ai/api', 'seed:elijo-yo-e2e'], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099',
      FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'booster-ai-dev',
    },
  });
}

async function sesion(browser: Browser, cred: Parameters<typeof loginRutClave>[1]): Promise<Page> {
  const contexto = await browser.newContext();
  const page = await contexto.newPage();
  await loginRutClave(page, cred);
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
  return page;
}

/** El generador publica una carga que se retira en tres días. Devuelve su código. */
async function publicar(page: Page): Promise<string> {
  await page.goto('/app/cargas/nueva');
  await expect(page.getByRole('heading', { name: 'Nueva carga' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  for (const extremo of ['Retiro', 'Entrega']) {
    const otra = page
      .getByRole('group', { name: extremo })
      .getByRole('radio', { name: /Otra dirección/ });
    if ((await otra.count()) > 0) {
      await otra.check();
    }
  }
  const regiones = page.getByRole('combobox', { name: 'Región' });
  const comunas = page.getByRole('combobox', { name: 'Comuna' });
  await page.getByLabel('Dirección de recogida').fill('Miraflores 475, Coquimbo');
  await regiones.nth(0).selectOption('IV');
  await comunas.nth(0).selectOption('04102');
  await page.getByLabel('Dirección de entrega').fill('Av. Balmaceda 1111, La Serena');
  await regiones.nth(1).selectOption('IV');
  await comunas.nth(1).selectOption('04101');
  await page.getByLabel('Peso (kg)').fill('10000');
  await page.getByLabel('Desde').fill(datetimeLocal(new Date(Date.now() + 72 * 3_600_000)));
  await page.getByLabel('Hasta').fill(datetimeLocal(new Date(Date.now() + 76 * 3_600_000)));
  await page.getByLabel('Precio sugerido (CLP)').fill('180000');
  await page.getByRole('button', { name: 'Publicar carga' }).click();
  await page.waitForURL(/\/app\/cargas\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  await expect(page.getByText('Ofertas enviadas').first()).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^BOO-/);
  return (await page.getByRole('heading', { level: 1 }).innerText()).trim();
}

/** El transportista acepta la oferta de la carga y queda en el viaje asignado. */
async function aceptar(page: Page, codigo: string): Promise<void> {
  await page.goto('/app/ofertas');
  const tarjeta = page.locator('article').filter({ hasText: codigo });
  await expect(tarjeta.getByRole('button', { name: 'Aceptar oferta' })).toBeVisible({
    timeout: 20_000,
  });
  await tarjeta.getByRole('button', { name: 'Aceptar oferta' }).click();
  await page.waitForURL(/\/app\/asignaciones\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  await expect(page.getByText(codigo).first()).toBeVisible();
}

test.describe('desistir: el transportista desiste y la carga encuentra reemplazo', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('desiste a tiempo, no lo vuelven a invitar y otro transportista toma la carga', async ({
    browser,
  }) => {
    test.setTimeout(180_000);

    // 1. El generador publica y el primer transportista acepta.
    const generador = await sesion(browser, GENERADORA);
    const codigo = await publicar(generador);
    const cargaUrl = new URL(generador.url()).pathname;
    const informe: Record<string, unknown> = { carga: codigo };
    const uno = await sesion(browser, UNO.cred);
    await aceptar(uno, codigo);

    // 2. Antes de confirmar ve lo que implica; volver no hace nada.
    await uno.getByRole('button', { name: 'Desistir de este viaje' }).click();
    const panel = uno.getByTestId('desistir-del-viaje');
    await expect(uno.getByTestId('desistir-implica')).toContainText(
      'Faltan más de 2 horas para el retiro: desistir ahora no tiene consecuencia',
    );
    informe['antes de confirmar'] = (await uno.getByTestId('desistir-implica').innerText()).trim();
    await revisarPantalla(uno, '/app/asignaciones/:id (desistir)');
    await test.info().attach('desistir-antes-de-confirmar.png', {
      body: await uno.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    await panel.getByRole('button', { name: 'Volver' }).click();
    await expect(panel).toHaveCount(0);

    await uno.getByRole('button', { name: 'Desistir de este viaje' }).click();
    await uno.getByRole('button', { name: 'Sí, desistir' }).click();
    const registrado = uno.getByTestId('desistimiento-registrado');
    await expect(registrado).toContainText(`Desististe del viaje ${codigo}.`);
    await expect(registrado).toContainText('Desististe a tiempo: no tiene consecuencia');
    informe['después de desistir'] = (await registrado.innerText()).replace(/\s+/g, ' ').trim();

    // Queda en sus desistimientos, sin suspensión.
    await registrado.getByRole('link', { name: 'Ir a mis viajes' }).click();
    const propios = uno.getByTestId('mis-desistimientos');
    await expect(propios.getByTestId('desistimiento').filter({ hasText: codigo })).toContainText(
      'Desististe a tiempo. No cuenta.',
    );
    await expect(uno.getByTestId('empresa-suspendida')).toHaveCount(0);
    await revisarPantalla(uno, '/app/viajes (con un desistimiento)');

    // 3. La carga vuelve a ofertarse, pero no a quien desistió.
    await generador.goto(cargaUrl);
    await expect(generador.getByRole('heading', { level: 1 })).toHaveText(codigo);
    await expect(generador.getByText('Ofertas enviadas').first()).toBeVisible({ timeout: 20_000 });
    informe['la carga vuelve a'] = 'Ofertas enviadas';
    await uno.goto('/app/ofertas');
    await expect(uno.getByRole('heading', { name: 'Ofertas de Booster Spot' })).toBeVisible();
    await expect(uno.locator('article').filter({ hasText: codigo })).toHaveCount(0);
    informe['a quien desistió'] = 'no se le vuelve a ofrecer';

    // 4. El segundo transportista la toma; el generador lo ve, con el mismo código.
    const dos = await sesion(browser, DOS.cred);
    await aceptar(dos, codigo);
    await generador.reload();
    await expect(generador.getByRole('heading', { level: 1 })).toHaveText(codigo);
    await expect(generador.getByText('Asignado').first()).toBeVisible({ timeout: 20_000 });
    await expect(generador.getByText(DOS.empresa).first()).toBeVisible();
    await expect(generador.getByText(UNO.empresa)).toHaveCount(0);
    informe['transportista final'] = DOS.empresa;

    const texto = JSON.stringify(informe, null, 2);
    await test.info().attach('desistir.json', { body: texto, contentType: 'application/json' });
    process.stdout.write(`\n[desistir] ${texto}\n`);
  });
});
