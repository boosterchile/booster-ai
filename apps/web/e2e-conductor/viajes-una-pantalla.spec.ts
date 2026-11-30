import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import { loginRutClave } from './helpers.js';

/**
 * Viajes en una sola pantalla (`.specs/frente5-fusion-pantallas` §3 y §5,
 * segunda entrega). Con la dueña de las tres empresas de
 * `seed-dos-servicios-e2e.ts` comprueba que Viajes no tiene fila de pestañas
 * de navegación, que cada vista tiene dirección propia, que las direcciones
 * anteriores llevan a su vista y que Booster Fleet solo no llega a Pagos.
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
const vistas = (page: Page) => page.getByRole('navigation', { name: 'Vistas de Viajes' });

async function nombresDeVistas(page: Page): Promise<string[]> {
  await expect(vistas(page).getByRole('link').first()).toBeVisible();
  const textos = await vistas(page).getByRole('link').allInnerTexts();
  return textos.map((t) => t.replace(/\s*·\s*\d+$/, '').trim());
}

async function sinPantallaVedada(page: Page): Promise<void> {
  await expect(page.getByText('Sin permisos')).toHaveCount(0);
  await expect(page.getByTestId('servicio-no-activo')).toHaveCount(0);
}

test.describe('Viajes en una sola pantalla', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('una pantalla con vistas, y las direcciones anteriores llevan a su vista', async ({
    page,
  }) => {
    await loginRutClave(page, DUENA);
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
    await expect(page.getByTestId('menu-cuenta')).toBeVisible();

    // Servicio completo: la entrada Viajes abre una pantalla, sin fila de pestañas.
    await cambiarA(page, COMPLETO);
    await page
      .getByRole('navigation', { name: 'Navegación principal' })
      .getByRole('link', { name: 'Viajes' })
      .click();
    await page.waitForURL(/\/app\/viajes$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Viajes' })).toBeVisible();
    await expect(pestanas(page)).toHaveCount(0);
    expect(await nombresDeVistas(page)).toEqual(['Hoy', 'Próximos', 'Entregados', 'Pagos']);
    await expect(page.getByTestId('viajes-vista-hoy')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('viajes-nuevo-propio')).toBeVisible();

    // Cada vista tiene su dirección: se elige, se recarga y sigue ahí.
    await page.getByTestId('viajes-vista-entregados').click();
    await page.waitForURL(/\/app\/viajes\?vista=entregados$/);
    await expect(page.getByText('Todavía no tienes viajes entregados')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.reload();
    await expect(page.getByTestId('viajes-vista-entregados')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByText('Todavía no tienes viajes entregados')).toBeVisible();

    // Las direcciones de antes redirigen a su vista.
    await ir(page, '/app/servicios');
    await page.waitForURL(/\/app\/viajes$/);
    await expect(page.getByTestId('viajes-en-curso')).toBeVisible();
    await ir(page, '/app/liquidaciones');
    await page.waitForURL(/\/app\/viajes\?vista=pagos$/);
    await expect(page.getByTestId('viajes-vista-pagos')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('viajes-pagos')).toBeVisible();
    await expect(page.getByTestId('viajes-cobra-hoy')).toBeVisible();
    await sinPantallaVedada(page);

    // Las pantallas que quedaron dentro de Viajes marcan la entrada Viajes.
    await page.getByTestId('viajes-cobra-hoy').click();
    await page.waitForURL(/\/app\/cobra-hoy\/historial$/);
    await expect(
      page
        .getByRole('navigation', { name: 'Navegación principal' })
        .getByRole('link', { name: 'Viajes' }),
    ).toHaveAttribute('aria-current', 'page');
    await expect(pestanas(page)).toHaveCount(0);

    // Booster Fleet solo: sin Pagos; pedirla por dirección cae en Hoy.
    await cambiarA(page, FLEET);
    await ir(page, '/app/liquidaciones');
    await page.waitForURL(/\/app\/viajes/);
    expect(await nombresDeVistas(page)).toEqual(['Hoy', 'Próximos', 'Entregados']);
    await expect(page.getByTestId('viajes-vista-hoy')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('viajes-pagos')).toHaveCount(0);
    await expect(page.getByText('Tus viajes propios, en una sola lista.')).toBeVisible();
    await expect(pestanas(page)).toHaveCount(0);
    await sinPantallaVedada(page);
  });
});
