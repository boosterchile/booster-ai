import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import { loginRutClave } from './helpers.js';

/**
 * Una sola ficha de camión (`.specs/frente5-fusion-pantallas` §2 y §5, cuarta
 * entrega). Con la empresa de `seed-una-verdad-e2e.ts`, que tiene camiones,
 * comprueba que desde Flota se llega a una única ficha, que esa ficha trae la
 * parte de Booster Fleet y la configuración, que las direcciones anteriores
 * llevan a ella y que los trayectos son una subpágina del camión.
 */
const DUENA = { rut: '74747474-5', clave: '482913', tipo: 'transporte' } as const;
const PATENTE = 'UVEA01';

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

/**
 * Carga una dirección cuando la página actual ya terminó sus pedidos. Dos
 * cargas completas seguidas, con la sesión de Firebase todavía escribiéndose,
 * dejan a la segunda sin sesión y la aplicación la manda al login.
 */
async function ir(page: Page, url: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.goto(url);
}

const menu = (page: Page) => page.getByRole('navigation', { name: 'Navegación principal' });
const pestanas = (page: Page) => page.locator('nav[aria-label^="Secciones de"]');

test.describe('una sola ficha de camión', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('desde Flota se llega a una ficha, y las direcciones anteriores llevan a ella', async ({
    page,
  }) => {
    await loginRutClave(page, DUENA);
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
    await expect(page.getByTestId('menu-cuenta')).toBeVisible();

    // En Flota, la patente abre la ficha del camión; ya no hay una ficha aparte de Booster Fleet.
    await ir(page, '/app/flota');
    const fila = page.getByRole('link', { name: `Ver el detalle de ${PATENTE}` });
    await expect(fila).toBeVisible();
    await expect(page.locator('a[href*="/app/booster-fleet/vehiculos/"]')).toHaveCount(0);
    await fila.click();
    await page.waitForURL(/\/app\/vehiculos\/[0-9a-f-]{36}$/);
    const id = new URL(page.url()).pathname.split('/').pop() ?? '';

    // La ficha: la patente, la parte de Booster Fleet y la configuración, en una página.
    await expect(page.getByRole('heading', { level: 1 })).toContainText('UV');
    const flota = page.getByRole('region', { name: 'Combustible, documentos y mantención' });
    await expect(flota).toBeVisible();
    await expect(flota.getByRole('heading', { name: 'Documentos', exact: true })).toBeVisible();
    await expect(menu(page).getByRole('link', { name: 'Flota' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(pestanas(page)).toHaveCount(0);

    // Los documentos se resuelven en la misma ficha: el enlace abre la configuración.
    const config = page.getByTestId('configuracion-vehiculo');
    await expect(config).not.toHaveAttribute('open', '');
    await flota.getByTestId('ficha-subir-documentos').click();
    await expect(config).toHaveAttribute('open', '');
    await expect(config.getByRole('heading', { name: 'Datos' })).toBeVisible();

    // La dirección de la ficha de Booster Fleet lleva a la ficha única.
    await ir(page, `/app/booster-fleet/vehiculos/${id}`);
    await page.waitForURL(new RegExp(`/app/vehiculos/${id}$`));
    await expect(flota).toBeVisible();

    // Los trayectos son una subpágina del camión; la dirección anterior lleva ahí.
    await ir(page, `/app/trayectos?vehiculo=${id}`);
    await page.waitForURL(new RegExp(`/app/vehiculos/${id}/trayectos$`));
    await expect(
      page.getByRole('heading', { level: 1, name: 'Trayectos del camión' }),
    ).toBeVisible();
    await expect(menu(page).getByRole('link', { name: 'Flota' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await page.getByRole('link', { name: 'Ficha del camión' }).click();
    await page.waitForURL(new RegExp(`/app/vehiculos/${id}$`));

    // Ya no hay lista de trayectos de toda la flota: se elige un camión.
    await ir(page, '/app/trayectos');
    await page.waitForURL(/\/app\/vehiculos$/);
    await expect(page.getByText('Sin permisos')).toHaveCount(0);
  });
});
