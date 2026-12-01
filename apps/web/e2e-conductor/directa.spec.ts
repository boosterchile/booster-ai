import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, type Page, type Request, expect, test } from '@playwright/test';
import { revisarPantalla } from './a11y.js';
import { datetimeLocal } from './flujos.js';
import { loginRutClave } from './helpers.js';

/**
 * La forma «Directa», de punta a punta (`.specs/asignacion-el-generador-elige`,
 * frente 5; ADR-095 §1 y decisión 5). Un generador y dos transportistas:
 *
 *   1. el generador publica una carga e invita a un transportista con el que
 *      ya tuvo un viaje entregado;
 *   2. la carga se le ofrece solo a él: el otro transportista no la ve;
 *   3. el invitado rechaza y la carga pasa a la forma que el generador fijó;
 *   4. el otro transportista la recibe, la acepta y queda asignado.
 *
 * Siembra: `apps/api/scripts/seed-elijo-yo-e2e.ts` (deja a «Uno» como
 * transportista conocido de la generadora). Necesita `directa` en
 * `ASIGNACION_FORMAS_ACTIVAS`: si el api del entorno no ofrece la forma, la
 * prueba se salta y lo dice.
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

test.describe('«Directa»: el generador invita a un transportista conocido', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('invita, el invitado rechaza y la carga pasa a otro transportista', async ({ browser }) => {
    test.setTimeout(180_000);
    const generador = await sesion(browser, GENERADORA);

    // 1. Publica invitando a «Uno».
    await generador.goto('/app/cargas/nueva');
    await expect(generador.getByRole('heading', { name: 'Nueva carga' })).toBeVisible();
    await generador.waitForLoadState('networkidle');
    for (const extremo of ['Retiro', 'Entrega']) {
      const otra = generador
        .getByRole('group', { name: extremo })
        .getByRole('radio', { name: /Otra dirección/ });
      if ((await otra.count()) > 0) {
        await otra.check();
      }
    }
    const regiones = generador.getByRole('combobox', { name: 'Región' });
    const comunas = generador.getByRole('combobox', { name: 'Comuna' });
    await generador.getByLabel('Dirección de recogida').fill('Miraflores 475, Coquimbo');
    await regiones.nth(0).selectOption('IV');
    await comunas.nth(0).selectOption('04102');
    await generador.getByLabel('Dirección de entrega').fill('Av. Balmaceda 1111, La Serena');
    await regiones.nth(1).selectOption('IV');
    await comunas.nth(1).selectOption('04101');
    await generador.getByLabel('Peso (kg)').fill('10000');
    await generador.getByLabel('Desde').fill(datetimeLocal(new Date(Date.now() + 72 * 3_600_000)));
    await generador.getByLabel('Hasta').fill(datetimeLocal(new Date(Date.now() + 76 * 3_600_000)));
    await generador.getByLabel('Precio sugerido (CLP)').fill('180000');

    const formas = generador.getByRole('group', { name: 'Cómo se asigna' });
    await expect(formas.getByRole('radio', { name: /Automática/ })).toBeVisible();
    const directa = formas.getByRole('radio', { name: /Directa/ });
    test.skip(
      (await directa.count()) === 0,
      'el api de este entorno no tiene `directa` en ASIGNACION_FORMAS_ACTIVAS',
    );
    await directa.check();
    const quien = generador.getByLabel(/A quién invitas/);
    await expect(quien).toContainText(UNO.empresa);
    await quien.selectOption({ label: await opcionDe(generador, UNO.empresa) });
    await generador
      .getByRole('combobox', { name: 'Si no acepta, la carga pasa a' })
      .selectOption('automatica');
    await revisarPantalla(generador, '/app/cargas/nueva (directa)');

    const [peticion] = await Promise.all([
      generador.waitForRequest(esPublicacion),
      generador.getByRole('button', { name: 'Publicar carga' }).click(),
    ]);
    expect((await peticion.response())?.status(), 'la publicación responde 201').toBe(201);
    const enviado = (peticion.postDataJSON() as { asignacion?: Record<string, unknown> })
      .asignacion;
    expect(enviado).toMatchObject({ forma: 'directa', si_no_acepta: 'automatica' });
    await generador.waitForURL(/\/app\/cargas\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    const cargaUrl = new URL(generador.url()).pathname;
    // El título muestra «Carga» mientras llega el detalle: se espera al código.
    await expect(generador.getByRole('heading', { level: 1 })).toHaveText(/^BOO-/);
    const codigo = (await generador.getByRole('heading', { level: 1 }).innerText()).trim();
    const invitacion = generador.getByTestId('invitacion-directa');
    await expect(invitacion).toContainText(`Invitaste a ${UNO.empresa}`);
    await expect(invitacion).toContainText('Si no acepta, la carga pasa a la forma Automática');
    await revisarPantalla(generador, '/app/cargas/:id (invitación directa)');
    const informe: Record<string, unknown> = {
      carga: codigo,
      'publicada con': enviado,
      'el generador ve': (await invitacion.innerText()).replace(/\s+/g, ' ').trim(),
    };

    // 2. Solo el invitado la recibe.
    const dos = await sesion(browser, DOS.cred);
    await dos.goto('/app/ofertas');
    await expect(dos.getByRole('heading', { name: 'Ofertas de Booster Spot' })).toBeVisible();
    await expect(dos.locator('article').filter({ hasText: codigo })).toHaveCount(0);
    informe['el otro transportista'] = 'no ve la carga';

    const uno = await sesion(browser, UNO.cred);
    await uno.goto('/app/ofertas');
    const tarjeta = uno.locator('article').filter({ hasText: codigo });
    await expect(tarjeta.getByTestId('oferta-invitacion-directa')).toContainText(
      'El generador te invitó directamente a esta carga',
    );
    await revisarPantalla(uno, '/app/ofertas (invitación directa)');

    // 3. El invitado rechaza: la carga pasa a la automática.
    await tarjeta.getByRole('button', { name: 'Rechazar' }).click();
    await tarjeta.getByRole('button', { name: 'Confirmar rechazo' }).click();
    // Deja de ser una invitación para él, y no se le vuelve a ofrecer.
    await expect(uno.getByTestId('oferta-invitacion-directa')).toHaveCount(0, { timeout: 20_000 });
    await expect(
      uno
        .locator('article')
        .filter({ hasText: codigo })
        .getByRole('button', { name: 'Aceptar oferta' }),
    ).toHaveCount(0);
    await generador.goto(cargaUrl);
    await expect(generador.getByRole('heading', { level: 1 })).toHaveText(codigo);
    await expect(generador.getByText('Ofertas enviadas').first()).toBeVisible({ timeout: 20_000 });
    await expect(generador.getByTestId('invitacion-directa')).toHaveCount(0);
    informe['tras el rechazo'] = 'la carga se oferta como automática';

    // 4. El otro transportista la recibe y la acepta.
    await dos.goto('/app/ofertas');
    const paraDos = dos.locator('article').filter({ hasText: codigo });
    await expect(paraDos.getByRole('button', { name: 'Aceptar oferta' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(paraDos.getByTestId('oferta-invitacion-directa')).toHaveCount(0);
    await paraDos.getByRole('button', { name: 'Aceptar oferta' }).click();
    await dos.waitForURL(/\/app\/asignaciones\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    await generador.reload();
    await expect(generador.getByText('Asignado').first()).toBeVisible({ timeout: 20_000 });
    await expect(generador.getByText(DOS.empresa).first()).toBeVisible();
    informe['transportista final'] = DOS.empresa;

    const texto = JSON.stringify(informe, null, 2);
    await test.info().attach('directa.json', { body: texto, contentType: 'application/json' });
    process.stdout.write(`\n[directa] ${texto}\n`);
  });
});

/** El texto completo de la opción que nombra a la empresa. */
async function opcionDe(page: Page, empresa: string): Promise<string> {
  const textos = await page
    .getByLabel(/A quién invitas/)
    .locator('option')
    .allInnerTexts();
  const opcion = textos.find((t) => t.includes(empresa));
  if (!opcion) {
    throw new Error(`no hay opción para ${empresa}: ${textos.join(' | ')}`);
  }
  return opcion.trim();
}
