import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, type Page, expect, test } from '@playwright/test';
import { revisarPantalla } from './a11y.js';
import { loginRutClave } from './helpers.js';

/**
 * «Elijo yo» de punta a punta (`.specs/asignacion-el-generador-elige`,
 * criterio 12; ADR-095 §2). Un generador y dos transportistas:
 *
 *   1. los dos transportistas postulan a la misma carga, y ninguno queda
 *      asignado por postular;
 *   2. el generador ve a los dos postulantes en el orden del matching y elige
 *      al segundo;
 *   3. el elegido tiene el viaje; el otro ve que no fue elegido;
 *   4. el viaje sigue como cualquier otro hasta la entrega.
 *
 * Siembra: `apps/api/scripts/seed-elijo-yo-e2e.ts` (la carga nace ya
 * publicada con forma `elijo_yo`: la forma está apagada por defecto en el api).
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

/** Corre la siembra y devuelve el código de la carga recién creada. */
function sembrar(): string {
  const salida = execFileSync('pnpm', ['--filter', '@booster-ai/api', 'seed:elijo-yo-e2e'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...process.env,
      FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099',
      FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'booster-ai-dev',
    },
  });
  const linea = salida.split('\n').find((l) => l.startsWith('SEED_ELIJO_YO '));
  if (!linea) {
    throw new Error(`la siembra no imprimió el código de la carga:\n${salida}`);
  }
  return (JSON.parse(linea.slice('SEED_ELIJO_YO '.length)) as { codigo: string }).codigo;
}

async function sesion(browser: Browser, cred: Parameters<typeof loginRutClave>[1]): Promise<Page> {
  const contexto = await browser.newContext();
  const page = await contexto.newPage();
  await loginRutClave(page, cred);
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
  return page;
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

test.describe('«Elijo yo»: dos transportistas postulan y el generador elige', () => {
  let codigo = '';

  test.beforeAll(() => {
    codigo = sembrar();
  });

  test('postulan los dos, el generador elige a uno y el viaje sigue hasta la entrega', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const informe: Record<string, unknown> = { carga: codigo };

    // 1. Los dos transportistas postulan.
    const uno = await sesion(browser, UNO.cred);
    await postular(uno, codigo);
    await revisarPantalla(uno, '/app/ofertas (con una postulación)');
    const dos = await sesion(browser, DOS.cred);
    await postular(dos, codigo);

    // 2. El generador ve a los dos, en el orden del matching, y nadie está asignado.
    const generador = await sesion(browser, GENERADORA);
    await generador.goto('/app/cargas');
    await generador
      .getByRole('row', { name: new RegExp(codigo) })
      .getByRole('link', { name: /Ver/ })
      .click();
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

    // 3. Elige al segundo: decide el generador, no el orden.
    await panel.getByRole('button', { name: `Elegir a ${DOS.empresa}` }).click();
    await expect(panel).toContainText(`el viaje queda asignado a ${DOS.empresa}`);
    await panel.getByRole('button', { name: 'Sí, elegir' }).click();
    await expect(generador.getByText('Asignado').first()).toBeVisible({ timeout: 20_000 });
    await expect(generador.getByTestId('elegir-transportista')).toHaveCount(0);
    await expect(generador.getByText(DOS.empresa).first()).toBeVisible();
    informe.elegido = DOS.empresa;

    // 4. El que no fue elegido lo ve; el elegido ya no tiene una postulación pendiente.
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

    // 5. El viaje sigue como cualquier otro: el generador confirma la recepción.
    await generador.reload();
    await generador.getByRole('button', { name: 'Confirmar recepción' }).click();
    await expect(generador.getByText('Entregado').first()).toBeVisible({ timeout: 20_000 });
    informe['estado final'] = 'Entregado';

    const texto = JSON.stringify(informe, null, 2);
    await test.info().attach('elijo-yo.json', { body: texto, contentType: 'application/json' });
    process.stdout.write(`\n[elijo-yo] ${texto}\n`);
  });
});
