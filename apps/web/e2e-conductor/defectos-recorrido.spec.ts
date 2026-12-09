import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import { loginRutClave } from './helpers.js';

/**
 * Defectos del recorrido de prod del 2026-12-08
 * (`.specs/defectos-recorrido-2026-12-08`), los dos que solo se ven en un
 * navegador:
 *
 *   SC1. el panel de Booster, con una cuenta que no es de Booster, muestra un
 *        aviso y no el código de error del API ni sus tarjetas;
 *   SC2. en pantalla angosta, «Regla pendiente» no tapa «Huella …» en el
 *        Inicio del generador.
 *
 * Siembra: la dueña de tres empresas de `seed-dos-servicios-e2e.ts`.
 */
const DUENA = { rut: '63636363-4', clave: '482913', tipo: 'transporte' } as const;
const GENERADORA = 'Generadora Dos Servicios E2E SpA';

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

async function entrar(page: Page): Promise<void> {
  await loginRutClave(page, DUENA);
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
  await expect(page.getByTestId('menu-cuenta')).toBeVisible();
}

test.describe('defectos del recorrido del 2026-12-08', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('el panel de Booster no se dibuja para quien no es de Booster', async ({ page }) => {
    await entrar(page);
    await page.goto('/app/platform-admin');
    await expect(page.getByTestId('panel-solo-booster')).toContainText(
      'Esta sección es del personal de Booster.',
    );
    await expect(page.getByText('forbidden_platform_admin')).toHaveCount(0);
    await expect(page.getByTestId('pendientes-panel')).toHaveCount(0);
    await expect(page.getByTestId('impersonar-link')).toHaveCount(0);
  });

  test('en 320 px «Regla pendiente» no tapa el rótulo de la huella', async ({ page }) => {
    await entrar(page);
    if (!(await page.getByTestId('menu-cuenta').innerText()).includes(GENERADORA)) {
      await page.getByTestId('menu-cuenta').click();
      await page
        .getByRole('region', { name: 'Cambiar de empresa' })
        .getByRole('button', { name: new RegExp(GENERADORA) })
        .click();
      await expect(page.getByTestId('menu-cuenta')).toHaveText(new RegExp(GENERADORA));
    }
    await page.setViewportSize({ width: 320, height: 800 });
    const bloque = page.getByTestId('inicio-gasto-huella');
    await expect(bloque).toBeVisible();
    const distintivo = await bloque.getByText('regla pendiente').first().boundingBox();
    const rotulo = await bloque.getByText(/^Huella /).boundingBox();
    expect(distintivo, 'distintivo «regla pendiente»').not.toBeNull();
    expect(rotulo, 'rótulo «Huella …»').not.toBeNull();
    if (distintivo && rotulo) {
      const seTocan =
        distintivo.x < rotulo.x + rotulo.width &&
        rotulo.x < distintivo.x + distintivo.width &&
        distintivo.y < rotulo.y + rotulo.height &&
        rotulo.y < distintivo.y + distintivo.height;
      expect(seTocan, 'el distintivo se monta sobre el rótulo de la huella').toBe(false);
    }
  });
});
