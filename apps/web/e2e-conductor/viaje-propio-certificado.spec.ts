import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, type Page, expect, test } from '@playwright/test';
import { loginRutClave } from './helpers.js';

/**
 * Frente 7 del rediseño (`.specs/frente7-flota-diaria`, criterio 4): un viaje
 * propio entregado produce su certificado, también cuando el cliente no está
 * en Booster.
 *
 * Todo por la interfaz: la dueña registra el viaje, le pone camión y
 * conductor, quien conduce retira y entrega, y el certificado queda emitido y
 * firmado. Se recorre dos veces: con un cliente externo (el certificado queda
 * a nombre de la transportista y nombra al cliente) y con un generador
 * registrado (queda a nombre del generador, que lo ve en sus certificados).
 *
 * Datos: `apps/api/scripts/seed-viaje-propio-e2e.ts`.
 */
const DUENA = { rut: '51515151-6', clave: '482913', tipo: 'transporte' } as const;
const CONDUCTOR = { rut: '50505050-9', clave: '135790', tipo: 'conductor' } as const;
const DUENA_CLIENTE = { rut: '49494949-0', clave: '482913', tipo: 'carga' } as const;
const ID_CLIENTE = '5e2e0000-0000-4000-8000-000000000052';
const PATENTE = 'VPE001';
const API_URL = process.env.VITE_API_URL ?? 'http://localhost:8080';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function sembrar(): void {
  execFileSync('pnpm', ['--filter', '@booster-ai/api', 'seed:viaje-propio-e2e'], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099',
      FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'booster-ai-dev',
    },
  });
}

type Cliente =
  | { tipo: 'externo'; nombre: string; rut: string }
  | { tipo: 'generador'; empresaId: string };

/** La dueña registra el viaje propio y le pone camión y conductor. */
async function registrarYAsignar(page: Page, cliente: Cliente): Promise<string> {
  await page.goto('/app/viajes');
  await page.getByTestId('viajes-nuevo-propio').click();
  await expect(page.getByRole('heading', { name: 'Nuevo viaje propio' })).toBeVisible();

  const regiones = page.getByRole('combobox', { name: 'Región' });
  const comunas = page.getByRole('combobox', { name: 'Comuna' });
  await page.getByLabel('Dirección de recogida').fill('Av. Apoquindo 5550, Las Condes');
  await regiones.nth(0).selectOption('XIII');
  await comunas.nth(0).selectOption('13114');
  await page.getByLabel('Dirección de entrega').fill('Av. Pajaritos 3000, Maipú');
  await regiones.nth(1).selectOption('XIII');
  await comunas.nth(1).selectOption('13119');
  await page.getByLabel('Peso (kg)').fill('1200');
  await page.getByLabel('Fecha de recogida').fill(new Date().toISOString().slice(0, 10));

  if (cliente.tipo === 'externo') {
    await page.getByLabel('Cliente externo').check();
    await page.getByLabel('Nombre o razón social').fill(cliente.nombre);
    await page.getByLabel('RUT (opcional)').fill(cliente.rut);
  } else {
    await page.getByLabel('Generador en Booster').check();
    await page.getByLabel('ID de empresa generadora').fill(cliente.empresaId);
  }
  await page.getByRole('button', { name: 'Crear viaje propio' }).click();
  await page.waitForURL(/\/app\/rutas/, { timeout: 20_000 });

  // El viaje queda en la misma lista que los demás, pidiendo conductor.
  await page.goto('/app/viajes');
  const asignar = page.getByRole('link', { name: 'Asignar conductor' });
  await expect(asignar).toHaveCount(1);
  await expect(page.getByTestId('origen-viaje')).toHaveText('Viaje propio');
  await asignar.click();
  await page.waitForURL(/\/app\/asignaciones\/[0-9a-f-]+/);
  const assignmentId = /asignaciones\/([0-9a-f-]+)/.exec(page.url())?.[1] ?? '';

  const tarjeta = page.getByTestId('driver-assignment-card');
  await expect(tarjeta).toBeVisible();
  // La empresa sembrada tiene un solo camión y un solo conductor.
  const camion = tarjeta.getByTestId('vehicle-assignment-select');
  await expect(camion.locator('option', { hasText: PATENTE })).toHaveCount(1);
  await camion.selectOption({ index: 1 });
  await expect(camion.locator('option:checked')).toContainText(PATENTE);
  await tarjeta.getByTestId('driver-assignment-select').selectOption({ index: 1 });
  await tarjeta.getByTestId('driver-assignment-submit').click();
  await expect(page.getByText('Conductor Viaje Propio E2E').first()).toBeVisible();
  return assignmentId;
}

/** Quien conduce retira y entrega. Devuelve el código de seguimiento. */
async function retirarYEntregar(browser: Browser, baseURL: string | undefined): Promise<string> {
  const contexto = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    geolocation: { latitude: -33.4089, longitude: -70.5676 },
    permissions: ['geolocation'],
  });
  try {
    const page = await contexto.newPage();
    await loginRutClave(page, CONDUCTOR);
    await expect(page).toHaveURL(/\/app\/conductor/, { timeout: 20_000 });

    await page.getByTestId('confirmar-recogida').click();
    await page
      .getByTestId('confirmacion-inline')
      .getByRole('button', { name: 'Sí, confirmar' })
      .click();
    await expect(page.getByTestId('confirmar-entrega')).toBeVisible();

    const entregar = page.getByTestId('confirmar-entrega');
    const sinDestino = page.getByTestId('entregar-sin-destino');
    await expect(entregar.and(page.locator(':enabled')).or(sinDestino)).toBeVisible({
      timeout: 60_000,
    });
    if (await entregar.isEnabled()) {
      await entregar.click();
    } else {
      await sinDestino.click();
    }
    await page
      .getByTestId('confirmacion-inline')
      .getByRole('button', { name: 'Sí, confirmar' })
      .click();

    const resultado = page.getByTestId('resultado-viaje');
    await expect(resultado).toBeVisible();
    await expect(resultado).toContainText('kg CO₂e', { timeout: 30_000 });
    await expect(resultado.getByRole('button', { name: 'Descargar certificado' })).toBeVisible({
      timeout: 75_000,
    });
    const encabezado = await resultado.getByText(/^Resultado del viaje /).innerText();
    return encabezado.replace('Resultado del viaje ', '').trim();
  } finally {
    await contexto.close();
  }
}

/**
 * La empresa bajo la que quedó guardado el PDF: la titular del certificado.
 * El API del E2E guarda en disco (`CERTIFICATES_BUCKET=file:<dir>`), en
 * `certificates/<empresa titular>/<código>.pdf`, la misma ruta que usa en GCS.
 */
function titularDelPdf(tracking: string): string {
  const bucket = process.env.CERTIFICATES_BUCKET ?? '';
  if (!bucket.startsWith('file:')) {
    throw new Error('la prueba necesita CERTIFICATES_BUCKET=file:<dir>, como el API del E2E');
  }
  const raiz = path.join(bucket.slice('file:'.length), 'certificates');
  const titulares = readdirSync(raiz).filter((empresa) =>
    existsSync(path.join(raiz, empresa, `${tracking}.pdf`)),
  );
  expect(titulares, `el PDF de ${tracking} está bajo una sola empresa`).toHaveLength(1);
  return titulares[0] ?? '';
}

/** La empresa con la que la sesión está trabajando, según `/me`. */
async function empresaActiva(page: Page): Promise<string> {
  const [respuesta] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === '/me' && r.status() === 200),
    page.reload(),
  ]);
  const me = (await respuesta.json()) as { active_membership?: { empresa?: { id?: string } } };
  const id = me.active_membership?.empresa?.id;
  expect(id, 'la sesión tiene una empresa activa').toBeTruthy();
  return id ?? '';
}

test.describe.configure({ mode: 'serial' });

test.describe('frente 7: un viaje propio entregado produce su certificado', () => {
  test.beforeEach(() => {
    sembrar();
  });

  test('con cliente externo: certificado de la transportista, con el cliente nombrado', async ({
    page,
    browser,
    request,
  }, testInfo) => {
    test.setTimeout(240_000);
    await loginRutClave(page, DUENA);
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });

    const assignmentId = await registrarYAsignar(page, {
      tipo: 'externo',
      nombre: 'Viña Santa Clara SpA',
      rut: '76.123.456-0',
    });
    const tracking = await retirarYEntregar(browser, testInfo.project.use.baseURL);

    // La dueña ve el viaje entregado con su certificado y el cliente.
    await page.goto(`/app/asignaciones/${assignmentId}`);
    const tarjeta = page.getByTestId('certificado-servicio');
    await expect(
      tarjeta.getByRole('heading', { name: 'Viaje propio entregado y certificado' }),
    ).toBeVisible();
    await expect(tarjeta).toContainText('Cliente: Viña Santa Clara SpA');
    await expect(tarjeta.getByTestId('certificado-servicio-huella')).toContainText('kg CO₂e');
    await expect(tarjeta.getByRole('button', { name: 'Descargar certificado' })).toBeVisible();

    // Sin generador, la titular es la transportista: el PDF queda bajo ella.
    expect(titularDelPdf(tracking)).toBe(await empresaActiva(page));

    const verify = await request.get(`${API_URL}/certificates/${tracking}/verify`);
    expect(verify.status()).toBe(200);
    expect(await verify.json()).toMatchObject({ valid: true, tracking_code: tracking });

    process.stdout.write(
      `Viaje propio con cliente externo: ${tracking} certificado y verificado\n`,
    );
  });

  test('con un generador registrado: el certificado queda entre los del generador', async ({
    page,
    browser,
    request,
  }, testInfo) => {
    test.setTimeout(240_000);
    await loginRutClave(page, DUENA);
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });

    const assignmentId = await registrarYAsignar(page, {
      tipo: 'generador',
      empresaId: ID_CLIENTE,
    });
    const tracking = await retirarYEntregar(browser, testInfo.project.use.baseURL);

    await page.goto(`/app/asignaciones/${assignmentId}`);
    const tarjeta = page.getByTestId('certificado-servicio');
    await expect(tarjeta.getByRole('button', { name: 'Descargar certificado' })).toBeVisible();

    // Con generador registrado, el titular es el generador.
    expect(titularDelPdf(tracking)).toBe(ID_CLIENTE);
    expect(await empresaActiva(page)).not.toBe(ID_CLIENTE);

    const verify = await request.get(`${API_URL}/certificates/${tracking}/verify`);
    expect(verify.status()).toBe(200);
    expect(await verify.json()).toMatchObject({ valid: true, tracking_code: tracking });

    // El generador lo tiene entre sus certificados.
    const contexto = await browser.newContext({
      ...(testInfo.project.use.baseURL ? { baseURL: testInfo.project.use.baseURL } : {}),
    });
    try {
      const cliente = await contexto.newPage();
      await loginRutClave(cliente, DUENA_CLIENTE);
      await cliente.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
      await cliente.goto('/app/certificados');
      await expect(cliente.getByText(tracking).locator('visible=true').first()).toBeVisible();
    } finally {
      await contexto.close();
    }

    process.stdout.write(
      `Viaje propio con generador registrado: ${tracking} certificado y verificado\n`,
    );
  });
});
