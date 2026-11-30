import { expect, test } from '@playwright/test';
import { revisarPantalla } from './a11y.js';
import {
  CREDENCIAL_T2,
  PIN_ACTIVACION_T2,
  activarConductor,
  loginRutClave,
  reseedConductorE2e,
} from './helpers.js';

/**
 * Mensajes cortos hacia quien conduce (`.specs/mensajes-cortos-conductor`,
 * criterio 6; rediseño, frente 3).
 *
 * Quien recibe (enlace público, sin sesión) y quien genera la carga eligen
 * una frase de la lista cerrada; el conductor la ve en su pantalla con el
 * texto del catálogo y el rol de quien la mandó. No hay texto libre.
 */
test.describe('mensajes cortos hacia quien conduce', () => {
  test.beforeEach(() => {
    reseedConductorE2e();
  });

  test('quien recibe y el generador avisan; el conductor ve los dos mensajes', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const baseURL = testInfo.project.use.baseURL;
    const conductorCtx = await browser.newContext({ baseURL });
    const generadorCtx = await browser.newContext({ baseURL });
    const publicoCtx = await browser.newContext({ baseURL });
    try {
      const conductor = await conductorCtx.newPage();
      await activarConductor(conductor, CREDENCIAL_T2.cond, PIN_ACTIVACION_T2);
      await expect(conductor).toHaveURL(/\/app\/conductor/, { timeout: 20_000 });
      const tarjeta = conductor.locator('[data-testid^="assignment-card-"]').first();
      await expect(tarjeta).toBeVisible({ timeout: 20_000 });
      const tracking = (
        await tarjeta
          .getByText(/^E2E[A-Z0-9]+$/)
          .first()
          .innerText()
      ).trim();
      // Sin mensajes, la sección no existe.
      await expect(conductor.getByTestId('mensajes-cortos')).toHaveCount(0);

      // El generador avisa desde el detalle de su carga.
      const generador = await generadorCtx.newPage();
      await loginRutClave(generador, CREDENCIAL_T2.gen);
      await generador.waitForURL(/\/app\/?$/, { timeout: 20_000 });
      await generador.goto('/app/cargas');
      await generador
        .getByRole('row', { name: new RegExp(tracking) })
        .getByRole('link', { name: 'Ver' })
        .click();
      await generador.waitForURL(/\/app\/cargas\/[0-9a-f-]{36}$/, { timeout: 20_000 });
      // datos-guia-despacho: con el viaje asignado, el generador ya tiene los
      // datos de transporte para su guía.
      const guia = generador.getByTestId('datos-guia');
      await expect(guia).toBeVisible();
      await expect(guia).toContainText('Resolución Exenta SII N.º 144 de 2026');
      await expect(guia.getByTestId('guia-rut-transportista')).toContainText('Transportes E2E SpA');
      await expect(guia.getByTestId('guia-patente')).toContainText('E2EC01');
      await expect(guia.getByTestId('guia-cedula-conductor')).toContainText(/7\.?1\.?717\.?171-3/);
      await expect(guia.getByTestId('guia-destino')).toContainText('Colina');

      const avisoGenerador = generador.getByTestId('avisar-al-conductor');
      await expect(avisoGenerador).toBeVisible();
      await expect(avisoGenerador.getByRole('textbox')).toHaveCount(0);
      await avisoGenerador.getByTestId('mensaje-corto-hora-recibo_hasta').selectOption('17:30');
      await avisoGenerador.getByTestId('mensaje-corto-recibo_hasta').click();
      await expect(avisoGenerador.getByTestId('mensaje-corto-enviado-recibo_hasta')).toBeVisible();
      await revisarPantalla(generador, '/app/cargas/:id (avisar al conductor)');

      // Quien recibe avisa desde el enlace público, sin sesión.
      const enlace = generador.getByRole('link', { name: 'Enlace de seguimiento público' });
      const rutaPublica = new URL((await enlace.getAttribute('href')) ?? '').pathname;
      const publico = await publicoCtx.newPage();
      await publico.goto(rutaPublica);
      const avisoPublico = publico.getByTestId('avisar-al-conductor');
      await expect(avisoPublico).toBeVisible({ timeout: 20_000 });
      await expect(avisoPublico.getByRole('textbox')).toHaveCount(0);
      await avisoPublico.getByTestId('mensaje-corto-porton_trasero').click();
      await expect(avisoPublico.getByTestId('mensaje-corto-enviado-porton_trasero')).toBeVisible();
      // El mismo mensaje enseguida: límite, explicado.
      await avisoPublico.getByTestId('mensaje-corto-porton_trasero').click();
      await expect(avisoPublico.getByRole('alert')).toContainText('Espera unos minutos');
      await revisarPantalla(publico, '/tracking/:token (avisar al conductor)');

      // El conductor ve los dos, con el texto del catálogo y quién lo mandó.
      const mensajes = conductor.getByTestId('mensajes-cortos');
      await expect(mensajes).toBeVisible({ timeout: 40_000 });
      await expect(mensajes.getByTestId('mensaje-corto')).toHaveCount(2, { timeout: 40_000 });
      await expect(mensajes).toContainText('Hoy recibimos hasta las 17:30.');
      await expect(mensajes).toContainText('Quien envía la carga');
      await expect(mensajes).toContainText('Recibo por el portón de atrás.');
      await expect(mensajes).toContainText('Quien recibe');
      await expect(mensajes.getByRole('button', { name: /Repetir/ })).toHaveCount(2);
      await revisarPantalla(conductor, '/app/conductor (mensajes cortos)');

      // El enlace público no recibe nada del conductor: ni mensajes ni lectura.
      await publico.reload();
      await expect(publico.getByTestId('mensajes-cortos')).toHaveCount(0);
      await expect(publico.getByText(/leído|Quien envía la carga/i)).toHaveCount(0);
    } finally {
      await Promise.all([conductorCtx.close(), generadorCtx.close(), publicoCtx.close()]);
    }
  });
});
