import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, type Page, type Request, expect, test } from '@playwright/test';
import { revisarPantalla } from './a11y.js';
import { datetimeLocal } from './flujos.js';
import { loginRutClave } from './helpers.js';

/**
 * «Pido ofertas» de punta a punta (`.specs/asignacion-el-generador-elige`,
 * frente 6, criterio 7; ADR-095 §3). Un generador y dos transportistas:
 *
 *   1. el generador publica una carga sin precio, con la forma «Pido ofertas»
 *      y un máximo;
 *   2. cada transportista ve hasta cuánto puede pedir y postula con su precio;
 *      una oferta sobre el tope no sale del formulario;
 *   3. el generador ve el precio del viaje de cada oferta, nunca lo que pidió
 *      el transportista, las ordena por precio y elige la más barata;
 *   4. la carga queda con ese precio y el elegido tiene el viaje.
 *
 * Siembra: `apps/api/scripts/seed-elijo-yo-e2e.ts` (las tres empresas, sin
 * carga). La forma existe solo con `pido_ofertas` en
 * `ASIGNACION_FORMAS_ACTIVAS` y `PRICING_V3_ACTIVATED=true`: donde el api no
 * la ofrece, la prueba se salta.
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

const MAXIMO_CLP = 200_000;

const pesos = (n: number) => `$ ${n.toLocaleString('es-CL')}`;
/** El monto escrito con o sin espacio tras el signo, como lo pinta cada pantalla. */
const comoMonto = (n: number) =>
  // Los miles van como grupos de dígitos unidos por un punto literal.
  new RegExp(`\\$\\s?${n.toLocaleString('es-CL').split('.').join('[.]')}(?!\\d)`);

/** Lee un monto «$ 160.000» de un texto. */
function monto(texto: string): number {
  const m = /\$\s?([\d.]+)/.exec(texto);
  if (!m?.[1]) {
    throw new Error(`sin monto en «${texto}»`);
  }
  return Number(m[1].replace(/\./g, ''));
}

/** Llena el formulario hasta «Cómo se asigna». Devuelve si el api ofrece «Pido ofertas». */
async function llenarCarga(page: Page): Promise<boolean> {
  await page.goto('/app/cargas/nueva');
  await expect(page.getByRole('heading', { name: 'Nueva carga' })).toBeVisible();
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
  // El retiro es en tres días: hay tiempo para elegir.
  await page.getByLabel('Desde').fill(datetimeLocal(new Date(Date.now() + 72 * 3_600_000)));
  await page.getByLabel('Hasta').fill(datetimeLocal(new Date(Date.now() + 76 * 3_600_000)));

  const formas = page.getByRole('group', { name: 'Cómo se asigna' });
  await expect(formas.getByRole('radio', { name: /Automática/ })).toBeVisible();
  return (await formas.getByRole('radio', { name: /Pido ofertas/ }).count()) > 0;
}

/** Publica con «Pido ofertas» y el máximo. Devuelve el código y lo que salió al API. */
async function publicarPidiendoOfertas(
  page: Page,
): Promise<{ codigo: string; cuerpo: Record<string, unknown> }> {
  await page
    .getByRole('group', { name: 'Cómo se asigna' })
    .getByRole('radio', { name: /Pido ofertas/ })
    .check();
  // La carga va sin precio: el campo desaparece y la pantalla lo dice.
  await expect(page.getByLabel('Precio sugerido (CLP)')).toHaveCount(0);
  await expect(page.getByTestId('precio-por-ofertas')).toContainText('Esta carga va sin precio');
  await page.getByLabel(/Precio máximo/).fill(MAXIMO_CLP.toLocaleString('es-CL'));
  await expect(page.getByLabel('Plazo para elegir')).toBeVisible();
  await revisarPantalla(page, '/app/cargas/nueva (pido ofertas)');

  const [peticion] = await Promise.all([
    page.waitForRequest(esPublicacion),
    page.getByRole('button', { name: 'Publicar carga' }).click(),
  ]);
  const respuesta = await peticion.response();
  expect(respuesta?.status(), 'la publicación responde 201').toBe(201);
  await page.waitForURL(/\/app\/cargas\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  await expect(page.getByText('Ofertas enviadas').first()).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^BOO-/);
  const codigo = (await page.getByRole('heading', { level: 1 }).innerText()).trim();
  return { codigo, cuerpo: peticion.postDataJSON() as Record<string, unknown> };
}

/** La tarjeta de la invitación y el tope que le muestra al transportista. */
async function invitacion(page: Page, codigo: string) {
  await page.goto('/app/ofertas');
  const tarjeta = page.locator('article').filter({ hasText: codigo });
  await expect(tarjeta.getByTestId('oferta-sin-precio')).toContainText('Tú pones el precio', {
    timeout: 20_000,
  });
  const tope = monto(await tarjeta.getByTestId('oferta-sin-precio').innerText());
  return { tarjeta, tope };
}

/** El transportista postula con su precio y lo ve entre sus postulaciones. */
async function ofertar(page: Page, codigo: string, netoClp: number): Promise<void> {
  const { tarjeta } = await invitacion(page, codigo);
  await tarjeta.getByLabel(/Lo que quieres recibir/).fill(String(netoClp));
  await tarjeta.getByRole('button', { name: 'Postular' }).click();
  const postulacion = page.getByTestId('postulacion').filter({ hasText: codigo });
  await expect(postulacion).toContainText('Postulaste. El generador todavía no elige');
  await expect(postulacion).toContainText('lo que ofreciste recibir');
  expect(monto(await postulacion.innerText())).toBe(netoClp);
  expect(new URL(page.url()).pathname).toBe('/app/ofertas');
}

test.describe.configure({ mode: 'serial' });

test.describe('«Pido ofertas»: el generador publica sin precio, dos transportistas ofertan y él elige', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('publica con máximo, llegan dos ofertas, ve el precio del viaje de cada una y elige', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    // 1. El generador publica sin precio, con máximo.
    const generador = await sesion(browser, GENERADORA);
    const ofrecida = await llenarCarga(generador);
    test.skip(
      !ofrecida,
      'el api de este entorno no ofrece «Pido ofertas» (falta la forma o PRICING_V3_ACTIVATED)',
    );
    const { codigo, cuerpo } = await publicarPidiendoOfertas(generador);
    expect(cuerpo.proposed_price_clp, 'la carga sale sin precio').toBeNull();
    expect(cuerpo.asignacion).toMatchObject({
      forma: 'pido_ofertas',
      precio_maximo_clp: MAXIMO_CLP,
    });
    const informe: Record<string, unknown> = { carga: codigo, 'publicada con': cuerpo.asignacion };

    // 2. Cada transportista ve su tope, que es menos que el máximo del
    //    generador, y nunca el máximo.
    const uno = await sesion(browser, UNO.cred);
    const { tarjeta, tope } = await invitacion(uno, codigo);
    expect(tope).toBeGreaterThan(0);
    expect(tope).toBeLessThan(MAXIMO_CLP);
    await expect(uno.locator('body')).not.toContainText(comoMonto(MAXIMO_CLP));
    informe['máximo del generador'] = MAXIMO_CLP;
    informe['tope que ve el transportista'] = tope;

    // Una oferta sobre el tope no sale del formulario.
    await tarjeta.getByLabel(/Lo que quieres recibir/).fill(String(tope + 1));
    await tarjeta.getByRole('button', { name: 'Postular' }).click();
    await expect(tarjeta.getByRole('alert')).toContainText('El máximo que puedes pedir');
    await revisarPantalla(uno, '/app/ofertas (pido ofertas, sobre el tope)');

    // «Uno» pide el tope; «Dos», 8.000 menos.
    const netoUno = tope;
    const netoDos = tope - 8_000;
    await ofertar(uno, codigo, netoUno);
    const dos = await sesion(browser, DOS.cred);
    await ofertar(dos, codigo, netoDos);
    // Cada uno ve solo su oferta.
    await expect(dos.locator('body')).not.toContainText(comoMonto(netoUno));
    informe['lo que pidió cada uno'] = { [UNO.empresa]: netoUno, [DOS.empresa]: netoDos };

    // 3. El generador ve el precio del viaje de cada oferta, no lo que pidieron.
    await generador.goto('/app/cargas');
    await generador
      .getByRole('row', { name: new RegExp(codigo) })
      .getByRole('link', { name: `Elegir transportista: ${codigo}` })
      .click();
    await expect(generador.getByRole('heading', { level: 1 })).toHaveText(codigo);
    const panel = generador.getByTestId('elegir-transportista');
    await expect(panel).toContainText('2 transportistas hicieron su oferta');
    const filas = panel.getByTestId('postulante');
    await expect(filas).toHaveCount(2);
    const leer = async () =>
      await filas.evaluateAll((lis) =>
        lis.map((li) => ({
          empresa: li.querySelector('p')?.textContent?.trim() ?? '',
          precio: li.querySelector('[data-testid="postulante-precio"]')?.textContent ?? '',
        })),
      );
    const enOrden = await leer();
    expect(enOrden.map((f) => f.empresa)).toEqual([UNO.empresa, DOS.empresa]);
    const precioUno = monto(enOrden[0]?.precio ?? '');
    const precioDos = monto(enOrden[1]?.precio ?? '');
    // El precio del viaje incluye la comisión: es más que lo que pidió cada
    // uno, y el de quien pidió el tope es el máximo del generador.
    expect(precioUno).toBe(MAXIMO_CLP);
    expect(precioDos).toBeGreaterThan(netoDos);
    expect(precioDos).toBeLessThan(precioUno);
    await expect(generador.locator('body')).not.toContainText(comoMonto(netoUno));
    await expect(generador.locator('body')).not.toContainText(comoMonto(netoDos));
    informe['precio del viaje que ve el generador'] = {
      [UNO.empresa]: precioUno,
      [DOS.empresa]: precioDos,
    };

    // Ordena por precio: la más barata primero.
    await panel.getByRole('checkbox', { name: /Ordenar por precio/ }).check();
    expect((await leer()).map((f) => f.empresa)).toEqual([DOS.empresa, UNO.empresa]);
    await revisarPantalla(generador, '/app/cargas/:id (elegir entre ofertas de precio)');

    // 4. Elige la más barata; la carga queda con ese precio.
    await panel.getByRole('button', { name: `Elegir a ${DOS.empresa}` }).click();
    await expect(panel).toContainText(
      `el viaje queda asignado a ${DOS.empresa} por ${pesos(precioDos)} más IVA`,
    );
    await panel.getByRole('button', { name: 'Sí, elegir' }).click();
    await expect(generador.getByText('Asignado').first()).toBeVisible({ timeout: 20_000 });
    await expect(generador.getByTestId('elegir-transportista')).toHaveCount(0);
    await expect(generador.getByText(comoMonto(precioDos)).first()).toBeVisible();
    // Asignada la carga, el generador sigue sin ver lo que recibe el transportista.
    await expect(generador.locator('body')).not.toContainText(comoMonto(netoDos));
    informe.elegido = DOS.empresa;
    informe['precio del viaje acordado'] = precioDos;

    // 5. El elegido tiene el viaje; el otro ve que no fue elegido.
    await uno.goto('/app/ofertas');
    await expect(
      uno.getByTestId('postulacion-no-elegida').filter({ hasText: codigo }),
    ).toContainText('El generador eligió a otro transportista');
    await dos.goto('/app/viajes?vista=proximos');
    await expect(dos.getByText(codigo).first()).toBeVisible({ timeout: 20_000 });
    // El transportista nunca ve el precio del viaje.
    await expect(dos.locator('body')).not.toContainText(comoMonto(precioDos));
    informe['el elegido tiene el viaje en'] = 'Viajes · Próximos';

    const texto = JSON.stringify(informe, null, 2);
    await test.info().attach('pido-ofertas.json', { body: texto, contentType: 'application/json' });
    process.stdout.write(`\n[pido-ofertas] ${texto}\n`);
  });
});
