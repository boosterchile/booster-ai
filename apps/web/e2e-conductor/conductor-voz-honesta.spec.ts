import { type Page, expect, test } from '@playwright/test';
import { revisarPantalla } from './a11y.js';
import {
  CREDENCIAL_T2,
  PIN_ACTIVACION_T2,
  activarConductor,
  loginRutClave,
  reseedConductorE2e,
} from './helpers.js';

/**
 * El conductor: voz honesta y «Tu Booster» (rediseño, frente 9;
 * `.specs/frente9-conductor/` criterios 1, 2 y 4).
 *
 * La activación por voz está apagada (la bandera `wake_word_voice_activated`
 * no se enciende en el E2E, como en producción). Con ella apagada el Inicio
 * no nombra «Oye Booster», empieza por el saludo y sigue con el viaje, y el
 * tamaño de letra elegido en «Tu Booster» sigue ahí al volver a entrar.
 */

/** Orden en el documento de los bloques del Inicio que tienen `data-testid`. */
async function bloquesDelInicio(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const raiz = document.querySelector('#root') ?? document.body;
    return Array.from(raiz.querySelectorAll<HTMLElement>('h1, main > *, main > * > *'))
      .filter((el) => el.offsetParent !== null)
      .map((el) => el.dataset.testid ?? el.tagName.toLowerCase());
  });
}

async function letraDeLaPagina(page: Page): Promise<string> {
  return page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
}

test.describe('conductor: voz honesta y «Tu Booster»', () => {
  test.beforeEach(() => {
    reseedConductorE2e();
  });

  test('sin activación por voz el Inicio no la nombra, empieza por el saludo y conserva la letra', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await activarConductor(page, CREDENCIAL_T2.cond, PIN_ACTIVACION_T2);
    await expect(page).toHaveURL(/\/app\/conductor/, { timeout: 20_000 });
    const viaje = page.locator('[data-testid^="assignment-card-"]').first();
    await expect(viaje).toBeVisible({ timeout: 20_000 });

    // 1. La frase de activación no aparece en ninguna parte de la pantalla.
    await expect(page.getByTestId('wake-word-banner')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(/oye,? booster/i);
    // La voz que sí existe es la de tocar y hablar, o no hay tarjeta de voz.
    const voz = page.getByTestId('voz-conductor');
    if ((await voz.count()) > 0) {
      await expect(voz).toContainText('Toca y dilo con la voz');
    }

    // 2. Primero el saludo; enseguida, el viaje.
    const saludo = page.getByTestId('saludo-conductor');
    await expect(saludo).toHaveText(/^(Buenos días|Buenas tardes|Buenas noches), .+/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    const orden = await bloquesDelInicio(page);
    expect(orden[0], `orden del Inicio: ${orden.join(' → ')}`).toBe('saludo-conductor');
    const idViaje = await viaje.getAttribute('data-testid');
    const posViaje = orden.indexOf(idViaje ?? '');
    expect(posViaje, `orden del Inicio: ${orden.join(' → ')}`).toBeGreaterThan(0);
    // Entre el saludo y el viaje no hay ninguna tarjeta: solo contenedores.
    expect(
      orden.slice(1, posViaje).filter((b) => b !== 'section' && b !== 'div' && b !== 'ul'),
      `orden del Inicio: ${orden.join(' → ')}`,
    ).toEqual([]);
    await expect(page.getByTestId('pie-seguridad')).toBeVisible();
    await revisarPantalla(page, '/app/conductor (voz apagada)');

    // 3. «Tu Booster»: letra muy grande.
    expect(await letraDeLaPagina(page)).toBe('16px');
    await page.getByRole('link', { name: 'Letra, color y voz' }).click();
    await expect(page).toHaveURL(/\/app\/conductor\/configuracion/);
    await expect(page.getByRole('heading', { level: 1, name: 'Tu Booster' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/oye,? booster/i);
    // El radio va oculto bajo su etiqueta: se toca la etiqueta, como en el teléfono.
    await page.getByTestId('letra-card').getByText('Muy grande', { exact: true }).click();
    await expect(page.getByTestId('letra-muy-grande')).toBeChecked();
    await expect.poll(() => letraDeLaPagina(page)).toBe('20px');
    await revisarPantalla(page, '/app/conductor/configuracion (letra muy grande)');

    // La letra vale también en el Inicio.
    await page.getByRole('link', { name: 'Volver a tu viaje' }).click();
    await expect(saludo).toBeVisible();
    await expect.poll(() => letraDeLaPagina(page)).toBe('20px');
    await revisarPantalla(page, '/app/conductor (letra muy grande)');

    // 4. Sale de la cuenta y vuelve a entrar: la letra sigue elegida.
    await page.getByRole('link', { name: 'Letra, color y voz' }).click();
    await page.getByTestId('salir-de-la-cuenta').click();
    await expect(page).toHaveURL(/\/login/, { timeout: 20_000 });
    // Fuera de las pantallas del conductor la letra es la de siempre.
    await expect.poll(() => letraDeLaPagina(page)).toBe('16px');

    await loginRutClave(page, CREDENCIAL_T2.cond);
    await expect(page).toHaveURL(/\/app\/conductor/, { timeout: 20_000 });
    await expect(saludo).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => letraDeLaPagina(page)).toBe('20px');
    await page.getByRole('link', { name: 'Letra, color y voz' }).click();
    await expect(page.getByTestId('letra-muy-grande')).toBeChecked();
    await expect(page.locator('body')).not.toContainText(/oye,? booster/i);
  });
});
