import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import { loginRutClave } from './helpers.js';

/**
 * Retornos vacíos del mes (`.specs/retornos-vacios`, criterios 4, 5 y 6). Con
 * la dueña de `seed-dos-servicios-e2e.ts` comprueba que:
 *
 *   1. sin viajes entregados, la invitación sale sin cifra y «0 veces» no
 *      aparece en ninguna pantalla (contra el API real, con la siembra vacía);
 *   2. con retornos vacíos, Empresa y el Inicio de Booster Fleet solo
 *      muestran la misma cifra de retornos y de kilómetros, con «Estimado»;
 *   3. con servicio completo, Empresa y el pie de Ofertas muestran los mismos
 *      retornos con carga.
 *
 * Las cifras de los pasos 2 y 3 son una respuesta fija de
 * `GET /assignments/retornos-mes`: un retorno solo cierra 48 horas después de
 * la entrega, así que con viajes sembrados la prueba dependería del día del
 * mes. El cálculo y la lectura se prueban en `retornos.test.ts` y
 * `resumen-retornos.integration.test.ts`.
 */
const DUENA = { rut: '63636363-4', clave: '482913', tipo: 'transporte' } as const;
const FLEET = 'Flota Sola Dos Servicios E2E SpA';
const COMPLETO = 'Transportes Dos Servicios E2E SpA';

const RESPUESTA = {
  mes: '2026-11',
  viajes_entregados: 12,
  sin_ubicacion: 0,
  retornos: { con_carga: 4, vacios: 7, por_resolver: 1 },
  km_vacios: 1840,
  km_evitados: 310,
  km_evitados_spot: 120,
  ventana_horas: 48,
};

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

/** Carga una dirección cuando la página actual ya terminó sus pedidos. */
async function ir(page: Page, url: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.goto(url);
}

async function cambiarA(page: Page, empresa: string): Promise<void> {
  if ((await page.getByTestId('menu-cuenta').innerText()).includes(empresa)) {
    return;
  }
  await page.getByTestId('menu-cuenta').click();
  await page
    .getByRole('region', { name: 'Cambiar de empresa' })
    .getByRole('button', { name: new RegExp(empresa) })
    .click();
  await expect(page.getByTestId('menu-cuenta')).toHaveText(new RegExp(empresa));
}

async function responderRetornos(page: Page): Promise<void> {
  await page.route('**/assignments/retornos-mes', (ruta) =>
    ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(RESPUESTA) }),
  );
}

test.describe.configure({ mode: 'serial' });

test.describe('retornos vacíos del mes', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('sin viajes entregados la invitación no trae cifra y nunca dice «0 veces»', async ({
    page,
  }) => {
    await loginRutClave(page, DUENA);
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
    await cambiarA(page, FLEET);

    const leido = page.waitForResponse((r) => r.url().includes('/assignments/retornos-mes'));
    await ir(page, '/app/empresa');
    expect((await leido).status()).toBe(200);
    const spot = page.getByTestId('servicio-spot');
    await expect(spot).toHaveAttribute('data-contratado', 'false');
    await expect(spot.getByRole('link', { name: 'Escríbenos para sumarlo' })).toBeVisible();
    await expect(page.getByTestId('retornos-invitacion')).toHaveCount(0);
    await expect(page.getByText(/0 veces/)).toHaveCount(0);

    await ir(page, '/app/booster-fleet');
    await expect(page.getByRole('heading', { name: 'Booster Fleet' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId('inicio-invitacion-spot')).toHaveCount(0);
    await expect(page.getByText(/0 veces/)).toHaveCount(0);
  });

  test('con retornos vacíos, Empresa y el Inicio de Booster Fleet muestran la misma cifra', async ({
    page,
  }) => {
    await responderRetornos(page);
    await loginRutClave(page, DUENA);
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
    await cambiarA(page, FLEET);

    await ir(page, '/app/booster-fleet');
    const tarjeta = page.getByTestId('inicio-invitacion-spot');
    await expect(tarjeta).toContainText(
      'Según los viajes registrados en Booster, tus camiones volvieron vacíos 7 veces este mes',
    );
    await expect(tarjeta).toContainText('Estimado');
    await expect(tarjeta).not.toContainText('Medido');
    const enInicio = {
      veces: await page.getByTestId('retornos-vacios').innerText(),
      km: await page.getByTestId('retornos-km-vacios').innerText(),
    };
    expect(enInicio).toEqual({ veces: '7 veces', km: 'unos 1.840 km' });

    await ir(page, '/app/empresa');
    const spot = page.getByTestId('servicio-spot');
    await expect(spot.getByTestId('retornos-invitacion')).toContainText('Estimado');
    const enEmpresa = {
      veces: await spot.getByTestId('retornos-vacios').innerText(),
      km: await spot.getByTestId('retornos-km-vacios').innerText(),
    };
    expect(enEmpresa, 'la cifra difiere entre el Inicio y Empresa').toEqual(enInicio);
    await expect(spot.getByRole('link', { name: 'Escríbenos para sumarlo' })).toBeVisible();
  });

  test('con servicio completo, Empresa y el pie de Ofertas muestran los retornos con carga', async ({
    page,
  }) => {
    await responderRetornos(page);
    await loginRutClave(page, DUENA);
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
    await cambiarA(page, COMPLETO);

    await ir(page, '/app/ofertas');
    const pie = page.getByTestId('ofertas-retornos');
    await expect(pie).toContainText('Este mes 4 de tus viajes fueron retornos con carga');
    await expect(pie).toContainText('Estimado');
    const enOfertas = {
      km: await pie.getByTestId('retornos-km-evitados').innerText(),
      spot: await pie.getByTestId('retornos-km-evitados-spot').innerText(),
    };
    expect(enOfertas).toEqual({ km: 'unos 310 km', spot: 'unos 120 km' });

    await ir(page, '/app/empresa');
    const spot = page.getByTestId('servicio-spot');
    await expect(spot).toHaveAttribute('data-contratado', 'true');
    const enEmpresa = {
      km: await spot.getByTestId('retornos-km-evitados').innerText(),
      spot: await spot.getByTestId('retornos-km-evitados-spot').innerText(),
    };
    expect(enEmpresa, 'la cifra difiere entre Ofertas y Empresa').toEqual(enOfertas);
    // Quien tiene Booster Spot no ve la invitación.
    await expect(page.getByTestId('retornos-invitacion')).toHaveCount(0);
  });
});
