import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import { loginRutClave } from './helpers.js';

/**
 * Flota en una sola pantalla (`.specs/frente5-fusion-pantallas` §1 y §5,
 * tercera entrega). Con la dueña de las tres empresas de
 * `seed-dos-servicios-e2e.ts` comprueba que Flota no tiene fila de pestañas
 * de navegación, que cada vista tiene dirección propia, que las direcciones
 * anteriores llevan a su vista y que, con Booster Fleet solo, el Inicio y
 * Flota son la misma pantalla en dos direcciones.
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

/** La cabecera del panel por severidad: está en todas las vistas de quien lo ve. */
const panel = (page: Page) => page.getByRole('heading', { level: 1, name: 'Booster Fleet' });
const pestanas = (page: Page) => page.locator('nav[aria-label^="Secciones de"]');
const menu = (page: Page) => page.getByRole('navigation', { name: 'Navegación principal' });
const vistas = (page: Page) => page.getByRole('navigation', { name: 'Vistas de Flota' });

async function nombresDeVistas(page: Page): Promise<string[]> {
  await expect(vistas(page).getByRole('link').first()).toBeVisible();
  return (await vistas(page).getByRole('link').allInnerTexts()).map((t) => t.trim());
}

async function sinPantallaVedada(page: Page): Promise<void> {
  await expect(page.getByText('Sin permisos')).toHaveCount(0);
  await expect(page.getByTestId('servicio-no-activo')).toHaveCount(0);
}

test.describe('Flota en una sola pantalla', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('una pantalla con vistas, y las direcciones anteriores llevan a su vista', async ({
    page,
  }) => {
    await loginRutClave(page, DUENA);
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
    await expect(page.getByTestId('menu-cuenta')).toBeVisible();

    // Servicio completo: la entrada Flota abre una pantalla, sin fila de pestañas.
    await cambiarA(page, COMPLETO);
    await page.waitForURL(/\/app\/?$/);
    await menu(page).getByRole('link', { name: 'Flota' }).click();
    await page.waitForURL(/\/app\/flota$/);
    await expect(panel(page)).toBeVisible();
    await expect(pestanas(page)).toHaveCount(0);
    expect(await nombresDeVistas(page)).toEqual([
      'Combustible',
      'Documentos',
      'Mantenciones',
      'Mapa',
    ]);
    await expect(page.getByTestId('flota-vista-combustible')).toHaveAttribute(
      'aria-current',
      'page',
    );

    // Cada vista tiene su dirección: se elige, se recarga y sigue ahí.
    await page.getByTestId('flota-vista-documentos').click();
    await page.waitForURL(/\/app\/flota\?vista=documentos$/);
    await expect(page.getByTestId('flota-documentos')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.reload();
    await expect(page.getByTestId('flota-vista-documentos')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByTestId('flota-documentos')).toBeVisible();
    // Las cifras de la cabecera siguen arriba en todas las vistas.
    await expect(panel(page)).toBeVisible();

    await page.getByTestId('flota-vista-en-vivo').click();
    await page.waitForURL(/\/app\/flota\?vista=mapa$/);
    await expect(page.getByTestId('flota-mapa')).toBeVisible();
    await page.getByTestId('flota-vista-mantenciones').click();
    await page.waitForURL(/\/app\/flota\?vista=mantenciones$/);
    await expect(page.getByTestId('flota-vista-mantenciones-contenido')).toBeVisible();

    // Las direcciones de antes redirigen a su vista.
    await ir(page, '/app/booster-fleet');
    await page.waitForURL(/\/app\/flota$/);
    await expect(panel(page)).toBeVisible();
    await ir(page, '/app/cumplimiento');
    await page.waitForURL(/\/app\/flota\?vista=documentos$/);
    await expect(page.getByTestId('flota-documentos')).toBeVisible();
    await sinPantallaVedada(page);

    // Vehículos y Conductores se abren desde Flota y la mantienen marcada.
    await page.getByTestId('flota-listas').getByRole('link', { name: 'Ver camiones' }).click();
    await page.waitForURL(/\/app\/vehiculos$/);
    await expect(menu(page).getByRole('link', { name: 'Flota' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(pestanas(page)).toHaveCount(0);

    // El equipo Teltonika se gestiona en la ficha de cada camión
    // (`.specs/frente7-flota-diaria` §5): Empresa lleva a la lista de camiones
    // y la dirección de la pantalla anterior también.
    await ir(page, '/app/empresa');
    await page.getByTestId('empresa-dispositivos').click();
    await page.waitForURL(/\/app\/vehiculos$/);
    await expect(menu(page).getByRole('link', { name: 'Flota' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await sinPantallaVedada(page);
    await ir(page, '/app/admin/dispositivos');
    await page.waitForURL(/\/app\/vehiculos$/);
    await sinPantallaVedada(page);

    // Booster Fleet solo: el Inicio es la misma pantalla, en su dirección.
    await cambiarA(page, FLEET);
    await page.waitForURL(/\/app\/booster-fleet$/);
    await expect(panel(page)).toBeVisible();
    expect(await nombresDeVistas(page)).toEqual([
      'Combustible',
      'Documentos',
      'Mantenciones',
      'Mapa',
    ]);
    await expect(menu(page).getByRole('link', { name: 'Inicio' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await page.getByTestId('flota-vista-en-vivo').click();
    await page.waitForURL(/\/app\/booster-fleet\?vista=mapa$/);
    await expect(page.getByTestId('flota-mapa')).toBeVisible();
    await menu(page).getByRole('link', { name: 'Flota' }).click();
    await page.waitForURL(/\/app\/flota$/);
    await expect(menu(page).getByRole('link', { name: 'Flota' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(pestanas(page)).toHaveCount(0);
    await sinPantallaVedada(page);
  });
});
