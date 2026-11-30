import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import { loginRutClave } from './helpers.js';

/**
 * Empresa en una sola pantalla (`.specs/frente5-fusion-pantallas` §4 y §5,
 * primera entrega). Con la dueña de las tres empresas de
 * `seed-dos-servicios-e2e.ts` comprueba que Zonas y Equipo viven dentro de
 * Empresa, que sus direcciones anteriores llevan ahí y que la empresa sin
 * Booster Spot no ve la tarjeta de zonas.
 */
const DUENA = { rut: '63636363-4', clave: '482913', tipo: 'transporte' } as const;
const FLEET = 'Flota Sola Dos Servicios E2E SpA';
const COMPLETO = 'Transportes Dos Servicios E2E SpA';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function sembrar(): void {
  execFileSync('pnpm', ['--filter', '@booster-ai/api', 'seed:dos-servicios-e2e'], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099',
      FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'booster-ai-dev',
    },
  });
}

async function cambiarA(page: Page, empresa: string): Promise<void> {
  const cuenta = page.getByTestId('menu-cuenta');
  if ((await cuenta.innerText()).trim() === empresa) {
    return;
  }
  await cuenta.click();
  await page
    .getByRole('region', { name: 'Cambiar de empresa' })
    .getByRole('button', { name: new RegExp(empresa) })
    .click();
  await expect(cuenta).toHaveText(new RegExp(empresa));
}

/**
 * Carga una dirección cuando la página actual ya terminó sus pedidos. Dos
 * cargas completas seguidas, con la sesión de Firebase todavía escribiéndose,
 * dejan a la segunda sin sesión y la aplicación la manda al login.
 */
async function ir(page: Page, url: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.goto(url);
}

const pestanas = (page: Page) => page.locator('nav[aria-label^="Secciones de"]');

test.describe('Empresa en una sola pantalla', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('Zonas y Equipo viven dentro de Empresa y sus direcciones anteriores llevan ahí', async ({
    page,
  }) => {
    await loginRutClave(page, DUENA);
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
    await expect(page.getByTestId('menu-cuenta')).toBeVisible();

    // Servicio completo: una pantalla, sin fila de pestañas.
    await cambiarA(page, COMPLETO);
    await ir(page, '/app/empresa');
    await expect(page.getByRole('heading', { level: 1, name: 'Empresa' })).toBeVisible();
    await expect(pestanas(page)).toHaveCount(0);
    await expect(page.getByTestId('servicio-spot')).toHaveAttribute('data-contratado', 'true');
    await expect(page.getByTestId('tarjeta-zonas')).toBeVisible();
    const equipo = page.getByRole('region', { name: 'Equipo' });
    await expect(equipo).toContainText('Dueña Dos Servicios E2E');

    // Las direcciones de antes redirigen a su sección.
    await ir(page, '/app/zonas');
    await page.waitForURL(/\/app\/empresa#zonas$/);
    await expect(page.getByTestId('tarjeta-zonas')).toBeInViewport();
    await ir(page, '/app/equipo');
    await page.waitForURL(/\/app\/empresa#equipo$/);
    await expect(equipo).toBeInViewport();
    await expect(page.getByText('Sin permisos')).toHaveCount(0);

    // «Cambiar zonas» abre el editor; al activar una zona, la tarjeta la muestra.
    await page.getByTestId('zonas-cambiar').click();
    const editor = page.getByTestId('zonas-editor');
    await expect(editor).toBeVisible();
    const fila = editor.locator('[data-testid^="zona-row-"]').filter({ hasText: 'Metropolitana' });
    if ((await fila.count()) === 0) {
      await editor.getByTestId('zona-region').selectOption('XIII');
      await editor.getByTestId('zona-agregar').click();
    } else if (!(await fila.getByRole('checkbox').isChecked())) {
      await fila.getByRole('checkbox').check();
    }
    await expect(fila.getByRole('checkbox')).toBeChecked();
    await editor.getByRole('button', { name: 'Listo' }).click();
    await expect(editor).toHaveCount(0);
    await expect(page.getByTestId('zonas-activas')).toContainText('Metropolitana');

    // Booster Fleet solo: sin tarjeta de zonas; la dirección anterior no da «Sin permisos».
    await cambiarA(page, FLEET);
    await ir(page, '/app/zonas');
    await page.waitForURL(/\/app\/empresa#zonas$/);
    await expect(page.getByTestId('servicio-spot')).toHaveAttribute('data-contratado', 'false');
    await expect(page.getByTestId('tarjeta-zonas')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Equipo' })).toBeVisible();
    await expect(pestanas(page)).toHaveCount(0);
    await expect(page.getByText('Sin permisos')).toHaveCount(0);
    await expect(page.getByTestId('servicio-no-activo')).toHaveCount(0);
  });
});
