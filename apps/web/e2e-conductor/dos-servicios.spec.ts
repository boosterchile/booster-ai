import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import { loginRutClave } from './helpers.js';

/**
 * Dos servicios, una aplicación (`.specs/frente5-dos-servicios`, criterio 4;
 * frente 5 del rediseño). Una dueña de tres empresas —Booster Fleet solo,
 * servicio completo y generadora— comprueba que:
 *
 *   1. con Booster Fleet solo, el menú no tiene ninguna entrada de Booster Spot;
 *   2. con servicio completo, el menú tiene las cinco entradas;
 *   3. cambiar de empresa desde una pantalla que la otra no tiene termina en
 *      el Inicio, nunca en «Sin permisos» ni en el aviso de servicio no activo.
 *
 * Siembra: `apps/api/scripts/seed-dos-servicios-e2e.ts`.
 */
const DUENA = { rut: '63636363-4', clave: '482913', tipo: 'transporte' } as const;
const FLEET = 'Flota Sola Dos Servicios E2E SpA';
const COMPLETO = 'Transportes Dos Servicios E2E SpA';
const GENERADORA = 'Generadora Dos Servicios E2E SpA';

/** Pantallas de Booster Spot: no pueden estar en el menú de Booster Fleet solo. */
const RUTAS_SPOT = ['/app/ofertas', '/app/cobra-hoy', '/app/liquidaciones', '/app/zonas'];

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

const menu = (page: Page) => page.getByRole('navigation', { name: 'Navegación principal' });

async function entradasDelMenu(page: Page): Promise<string[]> {
  await expect(menu(page).getByRole('link').first()).toBeVisible();
  const textos = await menu(page).getByRole('link').allInnerTexts();
  // Una entrada puede llevar un contador de pendientes al lado del nombre.
  return textos.map((t) => t.replace(/\s*\d+\s*(pendientes)?\s*$/, '').trim());
}

/** Los destinos de todos los enlaces de navegación visibles: menú y pestañas. */
async function destinosDeNavegacion(page: Page): Promise<string[]> {
  return page
    .locator('header nav a, nav[aria-label^="Secciones de"] a')
    .evaluateAll((enlaces) => enlaces.map((a) => a.getAttribute('href') ?? ''));
}

async function empresaActiva(page: Page): Promise<string> {
  return (await page.getByTestId('menu-cuenta').innerText()).trim();
}

async function cambiarA(page: Page, empresa: string): Promise<void> {
  await page.getByTestId('menu-cuenta').click();
  await page
    .getByRole('region', { name: 'Cambiar de empresa' })
    .getByRole('button', { name: new RegExp(empresa) })
    .click();
  await expect(page.getByTestId('menu-cuenta')).toHaveText(new RegExp(empresa));
}

/** El Inicio de cada empresa: el panel de flota para Booster Fleet solo. */
function inicioDe(empresa: string): RegExp {
  return empresa === FLEET ? /\/app\/booster-fleet$/ : /\/app\/?$/;
}

async function sinPantallaVedada(page: Page, contexto: string): Promise<void> {
  await expect(page.getByText('Sin permisos'), `«Sin permisos» ${contexto}`).toHaveCount(0);
  await expect(
    page.getByTestId('servicio-no-activo'),
    `aviso de servicio no activo ${contexto}`,
  ).toHaveCount(0);
}

test.describe.configure({ mode: 'serial' });

test.describe('dos servicios, una aplicación', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('el menú muestra solo lo contratado y cambiar de empresa vuelve al Inicio', async ({
    page,
  }) => {
    const informe: Record<string, unknown> = {};

    await loginRutClave(page, DUENA);
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
    await expect(page.getByTestId('menu-cuenta')).toBeVisible();

    // 1. Booster Fleet solo: cuatro entradas y nada de Booster Spot.
    if ((await empresaActiva(page)) !== FLEET) {
      await cambiarA(page, FLEET);
    }
    await page.waitForURL(inicioDe(FLEET), { timeout: 20_000 });
    const menuFleet = await entradasDelMenu(page);
    expect(menuFleet).toEqual(['Inicio', 'Flota', 'Viajes propios', 'Empresa']);
    const destinosFleet: string[] = [];
    for (let i = 0; i < menuFleet.length; i++) {
      const entrada = menu(page).getByRole('link').nth(i);
      await entrada.click();
      await expect(entrada).toHaveAttribute('aria-current', 'page');
      destinosFleet.push(...(await destinosDeNavegacion(page)));
      await expect(page.locator('header')).not.toContainText('Booster Spot');
      await expect(
        page.locator('nav[aria-label^="Secciones de"]').filter({ hasText: 'Booster Spot' }),
      ).toHaveCount(0);
    }
    const spotEnFleet = destinosFleet.filter((href) =>
      RUTAS_SPOT.some((ruta) => href.startsWith(ruta)),
    );
    expect(spotEnFleet, 'entradas de Booster Spot en el menú de Booster Fleet solo').toEqual([]);
    informe['menú con Booster Fleet solo'] = menuFleet;
    informe['destinos de navegación con Booster Fleet solo'] = [...new Set(destinosFleet)].sort();

    // En Empresa, Booster Spot aparece como invitación, no como entrada del menú.
    await page.goto('/app/empresa');
    await expect(page.getByTestId('servicio-fleet')).toHaveAttribute('data-contratado', 'true');
    await expect(page.getByTestId('servicio-spot')).toHaveAttribute('data-contratado', 'false');

    // 2. Servicio completo: las cinco entradas.
    await cambiarA(page, COMPLETO);
    await page.waitForURL(inicioDe(COMPLETO), { timeout: 20_000 });
    const menuCompleto = await entradasDelMenu(page);
    expect(menuCompleto).toEqual(['Inicio', 'Flota', 'Viajes', 'Ofertas', 'Empresa']);
    informe['menú con servicio completo'] = menuCompleto;

    // 3. Ningún cambio de empresa termina en «Sin permisos».
    const cambios: { desde: string; pantalla: string; hacia: string }[] = [
      { desde: COMPLETO, pantalla: '/app/ofertas', hacia: FLEET },
      { desde: COMPLETO, pantalla: '/app/liquidaciones', hacia: FLEET },
      { desde: COMPLETO, pantalla: '/app/zonas', hacia: FLEET },
      { desde: COMPLETO, pantalla: '/app/ofertas', hacia: GENERADORA },
      { desde: COMPLETO, pantalla: '/app/vehiculos', hacia: GENERADORA },
      { desde: GENERADORA, pantalla: '/app/cargas', hacia: FLEET },
      { desde: GENERADORA, pantalla: '/app/sucursales', hacia: COMPLETO },
      { desde: GENERADORA, pantalla: '/app/certificados', hacia: FLEET },
      { desde: FLEET, pantalla: '/app/booster-fleet', hacia: GENERADORA },
      { desde: FLEET, pantalla: '/app/cumplimiento', hacia: COMPLETO },
    ];
    const resultados: string[] = [];
    for (const cambio of cambios) {
      if ((await empresaActiva(page)) !== cambio.desde) {
        await cambiarA(page, cambio.desde);
        await page.waitForURL(inicioDe(cambio.desde), { timeout: 20_000 });
      }
      await page.goto(cambio.pantalla);
      await expect(page.getByTestId('menu-cuenta')).toHaveText(new RegExp(cambio.desde));
      await sinPantallaVedada(page, `en ${cambio.pantalla} con ${cambio.desde}`);

      await cambiarA(page, cambio.hacia);
      await page.waitForURL(inicioDe(cambio.hacia), { timeout: 20_000 });
      await expect(menu(page).getByRole('link').first()).toHaveAttribute('aria-current', 'page');
      await sinPantallaVedada(page, `al cambiar de ${cambio.desde} a ${cambio.hacia}`);
      resultados.push(
        `${cambio.pantalla} (${cambio.desde}) → ${cambio.hacia}: ${new URL(page.url()).pathname}`,
      );
    }
    informe['cambios de empresa'] = resultados;

    const texto = JSON.stringify(informe, null, 2);
    await test.info().attach('dos-servicios', { body: texto, contentType: 'application/json' });
    process.stdout.write(`Dos servicios, una aplicación:\n${texto}\n`);
  });
});
