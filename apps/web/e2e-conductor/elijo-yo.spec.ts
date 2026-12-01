import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, type Page, type Request, expect, test } from '@playwright/test';
import { revisarPantalla } from './a11y.js';
import { datetimeLocal } from './flujos.js';
import { loginRutClave } from './helpers.js';

/**
 * «Elijo yo» de punta a punta (`.specs/asignacion-el-generador-elige`,
 * criterio 12; ADR-095 §2). Un generador y dos transportistas:
 *
 *   1. el generador publica una carga con la forma «Elijo yo» y el matching
 *      invita a los dos transportistas;
 *   2. los dos postulan a la misma carga, y ninguno queda asignado por postular;
 *   3. el generador ve a los dos postulantes en el orden del matching y elige
 *      al segundo;
 *   4. el elegido tiene el viaje; el otro ve que no fue elegido;
 *   5. el viaje sigue como cualquier otro hasta la entrega.
 *
 * Siembra: `apps/api/scripts/seed-elijo-yo-e2e.ts` (las tres empresas, sin
 * carga). El api del E2E corre con `ASIGNACION_FORMAS_ACTIVAS=elijo_yo`.
 */
const GENERADORA = { rut: '56565656-2', clave: '482913', tipo: 'carga' } as const;
const UNO = {
  cred: { rut: '55555555-5', clave: '482913', tipo: 'transporte' } as const,
  empresa: 'Transportes Elijo Uno E2E SpA',
};
const DOS = {
  cred: { rut: '54545454-8', clave: '482913', tipo: 'transporte' } as const,
  empresa: 'Transportes Elijo Dos E2E SpA',
};

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function sembrar(): void {
  execFileSync('pnpm', ['--filter', '@booster-ai/api', 'seed:elijo-yo-e2e'], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099',
      FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'booster-ai-dev',
    },
  });
}

async function sesion(browser: Browser, cred: Parameters<typeof loginRutClave>[1]): Promise<Page> {
  const contexto = await browser.newContext();
  const page = await contexto.newPage();
  await loginRutClave(page, cred);
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
  return page;
}

const esPublicacion = (req: Request) =>
  req.method() === 'POST' && new URL(req.url()).pathname === '/trip-requests-v2';

/** El generador publica la carga con «Elijo yo». Devuelve su código y lo que salió al API. */
async function publicarConElijoYo(
  page: Page,
): Promise<{ codigo: string; asignacion: Record<string, unknown> | undefined }> {
  await page.goto('/app/cargas/nueva');
  await expect(page.getByRole('heading', { name: 'Nueva carga' })).toBeVisible();
  // Con cargas de una corrida anterior aparecen los lugares guardados: esta
  // prueba escribe las direcciones.
  await page.waitForLoadState('networkidle');
  for (const extremo of ['Retiro', 'Entrega']) {
    const otra = page
      .getByRole('group', { name: extremo })
      .getByRole('radio', { name: /Otra dirección/ });
    if ((await otra.count()) > 0) {
      await otra.check();
    }
  }
  const regiones = page.getByRole('combobox', { name: 'Región' });
  const comunas = page.getByRole('combobox', { name: 'Comuna' });
  await page.getByLabel('Dirección de recogida').fill('Miraflores 475, Coquimbo');
  await regiones.nth(0).selectOption('IV');
  await comunas.nth(0).selectOption('04102');
  await page.getByLabel('Dirección de entrega').fill('Av. Balmaceda 1111, La Serena');
  await regiones.nth(1).selectOption('IV');
  await comunas.nth(1).selectOption('04101');
  await page.getByLabel('Peso (kg)').fill('10000');
  // El retiro es en tres días: hay tiempo para elegir, y el api ofrece la forma.
  await page.getByLabel('Desde').fill(datetimeLocal(new Date(Date.now() + 72 * 3_600_000)));
  await page.getByLabel('Hasta').fill(datetimeLocal(new Date(Date.now() + 76 * 3_600_000)));
  await page.getByLabel('Precio sugerido (CLP)').fill('180000');

  const formas = page.getByRole('group', { name: 'Cómo se asigna' });
  await expect(formas.getByRole('radio', { name: /Automática/ })).toBeChecked();
  await formas.getByRole('radio', { name: /Elijo yo/ }).check();
  await expect(page.getByLabel('Plazo para elegir')).toBeVisible();
  await expect(page.getByLabel('A cuántos transportistas invitar')).toBeVisible();
  await revisarPantalla(page, '/app/cargas/nueva (cómo se asigna)');

  const [peticion] = await Promise.all([
    page.waitForRequest(esPublicacion),
    page.getByRole('button', { name: 'Publicar carga' }).click(),
  ]);
  const respuesta = await peticion.response();
  expect(respuesta?.status(), 'la publicación responde 201').toBe(201);
  await page.waitForURL(/\/app\/cargas\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  await expect(page.getByText('Ofertas enviadas').first()).toBeVisible();
  const codigo = (await page.getByRole('heading', { level: 1 }).innerText()).trim();
  const cuerpo = peticion.postDataJSON() as { asignacion?: Record<string, unknown> };
  return { codigo, asignacion: cuerpo.asignacion };
}

/** El transportista postula a la carga desde Ofertas y la ve entre sus postulaciones. */
async function postular(page: Page, codigo: string): Promise<void> {
  await page.goto('/app/ofertas');
  const tarjeta = page.locator('article').filter({ hasText: codigo });
  await expect(tarjeta.getByTestId('oferta-elige-generador')).toBeVisible({ timeout: 20_000 });
  await expect(tarjeta.getByRole('button', { name: 'Aceptar oferta' })).toHaveCount(0);
  await tarjeta.getByRole('button', { name: 'Postular' }).click();
  const postulacion = page.getByTestId('postulacion').filter({ hasText: codigo });
  await expect(postulacion).toContainText('Postulaste. El generador todavía no elige');
  // Postular no asigna: la página sigue en Ofertas.
  expect(new URL(page.url()).pathname).toBe('/app/ofertas');
}

test.describe.configure({ mode: 'serial' });

test.describe('«Elijo yo»: el generador publica, dos transportistas postulan y él elige', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('publica con «Elijo yo», postulan los dos, elige a uno y el viaje sigue hasta la entrega', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    // 1. El generador publica con «Elijo yo»; el matching invita a los dos.
    const generador = await sesion(browser, GENERADORA);
    const { codigo, asignacion } = await publicarConElijoYo(generador);
    expect(codigo).not.toBe('');
    expect(asignacion, 'la forma viaja en la publicación').toMatchObject({ forma: 'elijo_yo' });
    const informe: Record<string, unknown> = { carga: codigo, 'publicada con': asignacion };

    // 2. Los dos transportistas postulan.
    const uno = await sesion(browser, UNO.cred);
    await postular(uno, codigo);
    await revisarPantalla(uno, '/app/ofertas (con una postulación)');
    const dos = await sesion(browser, DOS.cred);
    await postular(dos, codigo);

    // 3. El generador ve a los dos, en el orden del matching, y nadie está asignado.
    //    Mis cargas lo dice sin abrir la carga: va primera, «Te toca a ti»
    //    (frente 7 de la spec).
    await generador.goto('/app/cargas');
    await expect(generador.getByTestId('resumen-cargas')).toContainText(
      'espera que elijas transportista',
    );
    const fila = generador.getByTestId('carga-activa').first();
    await expect(fila).toContainText(codigo);
    await expect(fila.getByTestId('carga-etiqueta')).toHaveText('Te toca a ti');
    await expect(fila).toContainText('2 transportistas postularon. Puedes elegir hasta');
    await expect(fila).toContainText('Por elegir');
    informe['Mis cargas dice'] = (await fila.innerText()).replace(/\s+/g, ' ').trim();
    await revisarPantalla(generador, '/app/cargas (una carga espera elección)');
    await test.info().attach('mis-cargas.png', {
      body: await generador.screenshot(),
      contentType: 'image/png',
    });
    await fila.getByRole('link', { name: `Elegir transportista: ${codigo}` }).click();
    await expect(generador.getByRole('heading', { level: 1 })).toHaveText(codigo);
    await expect(generador.getByText('Esperando tu elección').first()).toBeVisible();
    const panel = generador.getByTestId('elegir-transportista');
    await expect(panel).toContainText('2 transportistas postularon');
    const postulantes = panel.getByTestId('postulante');
    await expect(postulantes).toHaveCount(2);
    const orden = await postulantes.evaluateAll((filas) =>
      filas.map((f) => f.querySelector('p')?.textContent?.trim() ?? ''),
    );
    expect(orden).toEqual([UNO.empresa, DOS.empresa]);
    informe['postulantes en el orden del matching'] = orden;
    await expect(panel).not.toContainText('$');
    await revisarPantalla(generador, '/app/cargas/:id (elegir transportista)');

    // 4. Elige al segundo: decide el generador, no el orden.
    await panel.getByRole('button', { name: `Elegir a ${DOS.empresa}` }).click();
    await expect(panel).toContainText(`el viaje queda asignado a ${DOS.empresa}`);
    await panel.getByRole('button', { name: 'Sí, elegir' }).click();
    await expect(generador.getByText('Asignado').first()).toBeVisible({ timeout: 20_000 });
    await expect(generador.getByTestId('elegir-transportista')).toHaveCount(0);
    await expect(generador.getByText(DOS.empresa).first()).toBeVisible();
    informe.elegido = DOS.empresa;

    // 5. El que no fue elegido lo ve; el elegido ya no tiene una postulación pendiente.
    await uno.goto('/app/ofertas');
    const noElegida = uno.getByTestId('postulacion-no-elegida').filter({ hasText: codigo });
    await expect(noElegida).toContainText('El generador eligió a otro transportista');
    await expect(uno.getByTestId('postulacion').filter({ hasText: codigo })).toHaveCount(0);
    informe['el no elegido ve'] = (await noElegida.innerText()).replace(/\s+/g, ' ').trim();

    await dos.goto('/app/ofertas');
    await expect(dos.getByTestId('postulacion').filter({ hasText: codigo })).toHaveCount(0);
    await expect(dos.getByTestId('postulacion-no-elegida').filter({ hasText: codigo })).toHaveCount(
      0,
    );
    // El retiro es en tres días: el viaje asignado está en «Próximos», no en «Hoy».
    await dos.goto('/app/viajes?vista=proximos');
    await expect(dos.getByText(codigo).first()).toBeVisible({ timeout: 20_000 });
    informe['el elegido tiene el viaje en'] = 'Viajes · Próximos';

    // 6. El viaje sigue como cualquier otro: el generador confirma la recepción.
    await generador.reload();
    await generador.getByRole('button', { name: 'Confirmar recepción' }).click();
    await expect(generador.getByText('Entregado').first()).toBeVisible({ timeout: 20_000 });
    informe['estado final'] = 'Entregado';

    const texto = JSON.stringify(informe, null, 2);
    await test.info().attach('elijo-yo.json', { body: texto, contentType: 'application/json' });
    process.stdout.write(`\n[elijo-yo] ${texto}\n`);
  });
});
