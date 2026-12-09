import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import {
  CREDENCIAL_T2,
  PIN_ACTIVACION_T2,
  activarConductor,
  loginRutClave,
  reseedConductorE2e,
} from './helpers.js';

/**
 * Cambio de cuenta en un mismo navegador (`.specs/cambio-de-cuenta-mismo-navegador`).
 *
 * La empresa activa se guarda una vez por navegador. Dos pestañas del mismo
 * contexto comparten ese valor y la sesión, como en el navegador de una
 * persona real:
 *
 *   1. cambiar de empresa en una pestaña lleva a la otra a esa empresa y a su
 *      Inicio (SC5);
 *   2. un conductor que activa su cuenta sin que nadie pulse «Salir» entra a
 *      su pantalla, no al registro de empresa (SC1, SC2).
 *
 * Siembra: la dueña de tres empresas de `seed-dos-servicios-e2e.ts` y el
 * conductor por activar de `seed-conductor-e2e.ts`.
 */
const DUENA = { rut: '63636363-4', clave: '482913', tipo: 'transporte' } as const;
const COMPLETO = 'Transportes Dos Servicios E2E SpA';
const GENERADORA = 'Generadora Dos Servicios E2E SpA';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function sembrarDuena(): void {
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
  await page.getByTestId('menu-cuenta').click();
  await page
    .getByRole('region', { name: 'Cambiar de empresa' })
    .getByRole('button', { name: new RegExp(empresa) })
    .click();
  await expect(page.getByTestId('menu-cuenta')).toHaveText(new RegExp(empresa));
}

test.describe.configure({ mode: 'serial' });

test.describe('cambio de cuenta en un mismo navegador', () => {
  test.beforeAll(() => {
    sembrarDuena();
  });

  test('cambiar de empresa en una pestaña lleva a la otra a esa empresa', async ({ context }) => {
    const primera = await context.newPage();
    await loginRutClave(primera, DUENA);
    await primera.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
    await expect(primera.getByTestId('menu-cuenta')).toBeVisible();
    await cambiarA(primera, COMPLETO);
    await primera.goto('/app/empresa');
    await expect(primera.getByTestId('menu-cuenta')).toHaveText(new RegExp(COMPLETO));

    const segunda = await context.newPage();
    await segunda.goto('/app');
    await expect(segunda.getByTestId('menu-cuenta')).toHaveText(new RegExp(COMPLETO));
    await cambiarA(segunda, GENERADORA);

    // La primera pestaña no hizo nada: sigue sola a la empresa nueva.
    await expect(primera.getByTestId('menu-cuenta')).toHaveText(new RegExp(GENERADORA));
    await expect(primera).toHaveURL(/\/app\/?$/);
    await expect(primera.getByText('Sin permisos')).toHaveCount(0);
  });

  test('un conductor activa su cuenta con otra sesión abierta y entra a su pantalla', async ({
    context,
  }) => {
    reseedConductorE2e();

    // La dueña deja una empresa elegida y no pulsa «Salir».
    const primera = await context.newPage();
    await loginRutClave(primera, DUENA);
    await primera.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
    await expect(primera.getByTestId('menu-cuenta')).toBeVisible();
    await cambiarA(primera, GENERADORA);
    expect(
      await primera.evaluate(() => window.localStorage.getItem('booster.activeEmpresaId')),
    ).not.toBeNull();

    // En otra pestaña del mismo navegador, el conductor canjea su PIN.
    const segunda = await context.newPage();
    const rechazos: string[] = [];
    segunda.on('response', (res) => {
      if (res.status() === 403) {
        rechazos.push(res.url());
      }
    });
    await activarConductor(segunda, CREDENCIAL_T2.cond, PIN_ACTIVACION_T2);
    await expect(segunda).toHaveURL(/\/app\/conductor/, { timeout: 20_000 });
    await expect(segunda.getByTestId('confirmar-recogida')).toBeVisible();
    expect(
      await segunda.evaluate(() => window.localStorage.getItem('booster.activeEmpresaId')),
      'la empresa de la dueña no puede quedar guardada para el conductor',
    ).toBeNull();
    expect(rechazos, 'pedidos del conductor rechazados con 403').toEqual([]);
  });
});
