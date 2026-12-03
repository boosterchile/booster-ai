import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import { loginCorreoClave } from './helpers.js';

/**
 * Frente 4 del rediseño (`.specs/frente4-alta-primer-viaje`, criterio 1): una
 * empresa nueva pasa de la solicitud de acceso a su primer viaje cerrado con
 * certificado sin que nadie de Booster le entregue un código o un enlace.
 *
 * Todo por la interfaz. Los correos se leen del buzón en disco del API del E2E
 * (`EMAIL_OUTBOX_DIR`): la prueba nunca lee un enlace ni un código del panel.
 *
 *   1. Una persona pide acceso como transportista.
 *   2. El administrador recibe el aviso por correo, entra al panel y aprueba;
 *      el panel dice que el enlace fue enviado.
 *   3. La persona abre el enlace de su correo, crea su empresa, su RUT y su
 *      clave, y entra. El Inicio muestra «Tu primer viaje» con todo pendiente.
 *   4. Registra un camión y suma a quien conduce.
 *   5. Quien conduce pide un código nuevo en `/activar`; el primero deja de
 *      servir y activa con el del correo nuevo.
 *   6. La dueña crea un viaje propio y lo asigna; quien conduce retira y
 *      entrega.
 *   7. El certificado queda a nombre de la empresa nueva y el Inicio ya no
 *      muestra «Tu primer viaje».
 *
 * Cada corrida usa RUT, correos y patente nuevos. Siembra solo el admin:
 * `apps/api/scripts/seed-alta-e2e.ts`.
 */

const ADMIN = {
  email: 'admin-alta@booster-e2e.test',
  password: 'E2eAlta99',
  tipo: 'booster',
} as const;
const OUTBOX = process.env.EMAIL_OUTBOX_DIR ?? '/tmp/booster-e2e-correos';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

interface Correo {
  archivo: string;
  to: string;
  subject: string;
  text: string;
}

/** Dígito verificador de un RUT chileno (módulo 11). */
function digitoVerificador(cuerpo: number): string {
  let suma = 0;
  let factor = 2;
  for (const d of String(cuerpo).split('').reverse()) {
    suma += Number(d) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const resto = 11 - (suma % 11);
  return resto === 11 ? '0' : resto === 10 ? 'K' : String(resto);
}

/** RUT válido y distinto en cada corrida (rango 30–39 millones, libre en los seeds). */
function rutNuevo(desplazamiento: number): string {
  const cuerpo = 30_000_000 + ((Date.now() / 1000 + desplazamiento) % 9_000_000);
  const entero = Math.floor(cuerpo);
  return `${entero}-${digitoVerificador(entero)}`;
}

/** Patente nueva con formato AAAA00 (sin vocales, como las de Chile). */
function patenteNueva(): string {
  const letras = 'BCDFGHJKLPRSTVWXYZ';
  const n = Date.now();
  const l = (i: number) => letras[Math.floor(n / 18 ** i) % letras.length];
  return `${l(1)}${l(2)}${l(3)}${l(4)}${String(n % 100).padStart(2, '0')}`;
}

function sembrar(): void {
  execFileSync('pnpm', ['--filter', '@booster-ai/api', 'seed:alta-e2e'], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099',
      FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'booster-ai-dev',
    },
  });
}

function leerBuzon(): Correo[] {
  if (!existsSync(OUTBOX)) {
    return [];
  }
  return readdirSync(OUTBOX)
    .filter((a) => a.endsWith('.json'))
    .sort()
    .map((archivo) => {
      const c = JSON.parse(readFileSync(path.join(OUTBOX, archivo), 'utf8')) as Omit<
        Correo,
        'archivo'
      >;
      return { ...c, archivo };
    });
}

/** Espera el correo más reciente para `to` que no estaba en `vistos`. */
async function esperarCorreo(to: string, vistos: ReadonlySet<string>): Promise<Correo> {
  let encontrado: Correo | undefined;
  await expect
    .poll(
      () => {
        encontrado = leerBuzon()
          .filter((c) => c.to === to && !vistos.has(c.archivo))
          .at(-1);
        return encontrado !== undefined;
      },
      { message: `correo para ${to}`, timeout: 20_000 },
    )
    .toBe(true);
  if (!encontrado) {
    throw new Error(`no llegó correo para ${to}`);
  }
  return encontrado;
}

function archivosDelBuzon(): Set<string> {
  return new Set(leerBuzon().map((c) => c.archivo));
}

/** Ruta y consulta de un enlace del correo, para abrirlo en el web del E2E. */
function rutaDelEnlace(texto: string, patron: RegExp): string {
  const enlace = texto.match(patron)?.[0];
  expect(enlace, `enlace ${patron} en el correo`).toBeTruthy();
  const url = new URL(enlace ?? '');
  return `${url.pathname}${url.search}`;
}

function codigoDelCorreo(texto: string): string {
  const codigo = texto.match(/(?:código de activación|PIN de activación): (\d{6})/)?.[1];
  expect(codigo, 'código de 6 dígitos en el correo').toBeTruthy();
  return codigo ?? '';
}

async function pasos(page: Page): Promise<Record<string, string | null>> {
  const bloque = page.getByTestId('primer-viaje');
  await expect(bloque).toBeVisible({ timeout: 20_000 });
  const filas = bloque.locator('[data-testid^="primer-viaje-paso-"]');
  const resultado: Record<string, string | null> = {};
  for (const fila of await filas.all()) {
    const id = (await fila.getAttribute('data-testid')) ?? '';
    resultado[id.replace('primer-viaje-paso-', '')] = await fila.getAttribute('data-hecho');
  }
  return resultado;
}

test.describe.configure({ mode: 'serial' });

test.describe('frente 4: del alta al primer viaje, sin entrega a mano', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('solicitud → aprobación → empresa → camión y conductor → viaje → certificado', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(360_000);
    const baseURL = testInfo.project.use.baseURL;
    const sufijo = Date.now().toString(36);
    const solicitante = {
      nombre: 'Rosa Alta E2E',
      empresa: `Transportes Alta E2E ${sufijo}`,
      correo: `alta-${sufijo}@cliente-e2e.test`,
      telefono: '+56 9 8765 4321',
    };
    const RUT_DUENA = rutNuevo(0);
    const RUT_EMPRESA = rutNuevo(1);
    const RUT_CONDUCTOR = rutNuevo(2);
    const CORREO_CONDUCTOR = `conductor-${sufijo}@cliente-e2e.test`;
    const CLAVE_DUENA = '482913';
    const CLAVE_CONDUCTOR = '135790';
    const PATENTE = patenteNueva();

    // 1. Pide acceso.
    const antesSolicitud = archivosDelBuzon();
    await page.goto('/solicitar-acceso');
    await page.getByLabel('Transporto carga').check();
    await page.getByLabel('Tu nombre').fill(solicitante.nombre);
    await page.getByLabel('Empresa').fill(solicitante.empresa);
    await page.getByLabel('Correo').fill(solicitante.correo);
    await page.getByLabel('Teléfono').fill(solicitante.telefono);
    await page.getByRole('button', { name: 'Pedir acceso' }).click();
    await expect(page.getByText(/Recibimos tu solicitud/)).toBeVisible({ timeout: 20_000 });

    // 2. El aviso llega al administrador, con los datos de la solicitud.
    const aviso = await esperarCorreo(ADMIN.email, antesSolicitud);
    expect(aviso.subject).toBe(
      `Nueva solicitud de acceso: ${solicitante.nombre} (${solicitante.empresa})`,
    );
    expect(aviso.text).toContain(`Correo: ${solicitante.correo}`);
    expect(aviso.text).toContain('Qué hace: Transporta carga');
    expect(aviso.text).toContain('Teléfono: +56987654321');
    const panel = rutaDelEnlace(aviso.text, /https?:\/\/\S+\/app\/platform-admin\/signup-requests/);

    const contextoAdmin = await browser.newContext(baseURL ? { baseURL } : {});
    const antesAprobacion = archivosDelBuzon();
    try {
      const admin = await contextoAdmin.newPage();
      await loginCorreoClave(admin, ADMIN);
      await admin.waitForURL(/\/app\/platform-admin/, { timeout: 20_000 });
      await admin.goto(panel);
      const fila = admin.getByRole('row').filter({ hasText: solicitante.correo });
      await expect(fila).toContainText(solicitante.empresa);
      admin.once('dialog', (d) => void d.accept());
      await fila.getByRole('button', { name: /Aprobar/ }).click();
      await expect(admin.getByTestId('enlace-enviado')).toContainText(
        `Le enviamos el enlace a ${solicitante.correo}.`,
      );
    } finally {
      await contextoAdmin.close();
    }

    // 3. La persona abre el enlace de su correo y crea su empresa.
    const bienvenida = await esperarCorreo(solicitante.correo, antesAprobacion);
    expect(bienvenida.subject).toBe('Tu acceso a Booster');
    await page.goto(rutaDelEnlace(bienvenida.text, /https?:\/\/\S+\/onboarding-admin\?token=\S+/));
    await expect(page.getByRole('heading', { name: 'Bienvenido a Booster' })).toBeVisible();

    await page.waitForLoadState('networkidle');
    const datos: Array<[string, string]> = [
      ['Nombre completo', solicitante.nombre],
      ['Teléfono celular', '+56987654321'],
      ['WhatsApp', '+56987654321'],
      ['RUT', RUT_DUENA],
      ['Clave numérica', CLAVE_DUENA],
      ['Repite tu clave', CLAVE_DUENA],
    ];
    for (const [campo, valor] of datos) {
      const input = page.getByLabel(campo, { exact: true });
      await input.fill(valor);
      await expect(input).toHaveValue(valor);
    }
    await page.getByRole('button', { name: 'Siguiente' }).click();

    await page.getByLabel('Razón social').fill(solicitante.empresa);
    await page.getByLabel('RUT empresa').fill(RUT_EMPRESA);
    await page.getByLabel('Email de contacto').fill(solicitante.correo);
    await page.getByLabel('Teléfono de contacto').fill('+56987654321');
    await page.getByLabel('Dirección').fill('Av. Apoquindo 5550');
    await page.getByLabel('Comuna').fill('Las Condes');
    await page.getByLabel('Ciudad').fill('Santiago');
    await page.getByLabel('Región').selectOption('XIII');
    await page.getByRole('button', { name: 'Siguiente' }).click();

    await page.getByRole('button', { name: /^Transportista/ }).click();
    await expect(page.getByRole('button', { name: /^Transportista/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Con el plan ya fijado, el último paso crea la empresa; si el formulario
    // muestra el paso del plan, se confirma con «Crear empresa».
    await page.getByRole('button', { name: /^(Siguiente|Crear empresa)$/ }).click();
    const crear = page.getByRole('button', { name: 'Crear empresa' });
    await expect(crear.or(page.getByTestId('primer-viaje'))).toBeVisible({ timeout: 30_000 });
    if (await crear.isVisible()) {
      await crear.click();
    }
    await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });

    // El Inicio muestra los cuatro pasos pendientes.
    await page.goto('/app');
    expect(await pasos(page)).toEqual({
      camion: 'false',
      conductor: 'false',
      viaje: 'false',
      certificado: 'false',
    });

    // 4. Registra un camión.
    await page.goto('/app/vehiculos/nuevo');
    await page.getByLabel('Patente').fill(PATENTE);
    await page.getByLabel('Tipo de vehículo').selectOption({ index: 1 });
    await page.getByLabel('Carrocería').selectOption({ index: 1 });
    await page.getByLabel('Capacidad (kg)').fill('12000');
    await page.getByLabel('Combustible').selectOption('diesel');
    await page.getByRole('button', { name: 'Crear vehículo' }).click();
    await page.waitForURL(/\/app\/vehiculos$/, { timeout: 20_000 });
    await expect(page.getByText(PATENTE).first()).toBeVisible();

    // Suma a quien conduce: el PIN le llega por correo.
    const antesConductor = archivosDelBuzon();
    await page.goto('/app/conductores/nuevo');
    await page.getByRole('textbox', { name: /^RUT/ }).fill(RUT_CONDUCTOR);
    await page.getByRole('textbox', { name: /^Nombre completo/ }).fill('Conductor Alta E2E');
    await page.getByRole('textbox', { name: /^Email/ }).fill(CORREO_CONDUCTOR);
    await page.getByRole('textbox', { name: /^Teléfono/ }).fill('+56912340000');
    await page.getByRole('combobox', { name: /^Clase de licencia/ }).selectOption({ index: 1 });
    await page.getByRole('textbox', { name: /^Número de licencia/ }).fill(`LIC${sufijo}`);
    await page.getByLabel(/^Vencimiento de licencia/).fill('2030-12-31');
    await page.getByRole('button', { name: /Crear|Registrar|Sumar/ }).click();
    const primerCorreoConductor = await esperarCorreo(CORREO_CONDUCTOR, antesConductor);
    const primerCodigo = codigoDelCorreo(primerCorreoConductor.text);

    await page.goto('/app');
    expect(await pasos(page)).toMatchObject({ camion: 'true', conductor: 'true', viaje: 'false' });

    // 5. Quien conduce no encuentra el código y pide uno nuevo en /activar.
    const contextoConductor = await browser.newContext({
      ...(baseURL ? { baseURL } : {}),
      geolocation: { latitude: -33.4089, longitude: -70.5676 },
      permissions: ['geolocation'],
    });
    try {
      const conductor = await contextoConductor.newPage();
      const antesCodigoNuevo = archivosDelBuzon();
      await conductor.goto('/activar');
      await conductor.getByRole('button', { name: /pedir uno nuevo/ }).click();
      await expect(conductor.getByRole('heading', { name: 'Pide un código nuevo' })).toBeVisible();
      await conductor.getByLabel('RUT').fill(RUT_CONDUCTOR);
      await conductor.getByRole('button', { name: 'Pedir un código nuevo' }).click();
      await expect(
        conductor.getByText(
          'Si tu RUT tiene una activación pendiente, te enviamos un código nuevo.',
        ),
      ).toBeVisible();
      const codigoNuevo = codigoDelCorreo(
        (await esperarCorreo(CORREO_CONDUCTOR, antesCodigoNuevo)).text,
      );
      expect(codigoNuevo).not.toBe(primerCodigo);

      // El primero ya no sirve; el nuevo sí.
      const activar = async (codigo: string) => {
        await conductor.goto('/login/conductor');
        await conductor.getByLabel('RUT').fill(RUT_CONDUCTOR);
        await conductor.getByLabel('PIN de activación').fill(codigo);
        await conductor.getByLabel('Clave numérica').fill(CLAVE_CONDUCTOR);
        await conductor.getByLabel('Repite tu clave').fill(CLAVE_CONDUCTOR);
        await conductor.getByRole('button', { name: 'Activar mi cuenta' }).click();
      };
      await activar(primerCodigo);
      await expect(conductor.getByRole('alert')).toBeVisible();
      await expect(conductor).not.toHaveURL(/\/app\/conductor/);
      await activar(codigoNuevo);
      await expect(conductor).toHaveURL(/\/app\/conductor/, { timeout: 20_000 });
      await expect(
        conductor.getByText(
          'No tienes viajes asignados. Cuando tu empresa te pase uno, aparece aquí y Booster te avisa.',
        ),
      ).toBeVisible();

      // 6. La dueña crea un viaje propio y lo asigna.
      const assignmentId = await crearYAsignarViaje(page, PATENTE);

      await conductor.reload();
      const tracking = await retirarYEntregar(conductor);

      // 7. El certificado queda a nombre de la empresa nueva.
      await page.goto(`/app/asignaciones/${assignmentId}`);
      const tarjeta = page.getByTestId('certificado-servicio');
      await expect(
        tarjeta.getByRole('heading', { name: 'Viaje propio entregado y certificado' }),
      ).toBeVisible({ timeout: 60_000 });
      expect(titularDelPdf(tracking)).toBe(await empresaActiva(page));

      await page.goto('/app');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByTestId('primer-viaje')).toHaveCount(0);
    } finally {
      await contextoConductor.close();
    }
  });
});

async function crearYAsignarViaje(page: Page, patente: string): Promise<string> {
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
  await page.getByLabel('Cliente externo').check();
  await page.getByLabel('Nombre o razón social').fill('Viña Primer Viaje SpA');
  await page.getByRole('button', { name: 'Crear viaje propio' }).click();
  await page.waitForURL(/\/app\/rutas/, { timeout: 20_000 });

  await page.goto('/app/viajes');
  await page.getByRole('link', { name: 'Asignar conductor' }).click();
  await page.waitForURL(/\/app\/asignaciones\/[0-9a-f-]+/);
  const assignmentId = /asignaciones\/([0-9a-f-]+)/.exec(page.url())?.[1] ?? '';
  const tarjeta = page.getByTestId('driver-assignment-card');
  const camion = tarjeta.getByTestId('vehicle-assignment-select');
  await camion.selectOption({ index: 1 });
  await expect(camion.locator('option:checked')).toContainText(patente);
  await tarjeta.getByTestId('driver-assignment-select').selectOption({ index: 1 });
  await tarjeta.getByTestId('driver-assignment-submit').click();
  await expect(page.getByText('Conductor Alta E2E').first()).toBeVisible();
  return assignmentId;
}

/** Quien conduce retira y entrega. Devuelve el código de seguimiento. */
async function retirarYEntregar(page: Page): Promise<string> {
  await page.getByTestId('confirmar-recogida').click({ timeout: 30_000 });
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
  await expect(resultado).toContainText('kg CO₂e', { timeout: 30_000 });
  await expect(resultado.getByRole('button', { name: 'Descargar certificado' })).toBeVisible({
    timeout: 75_000,
  });
  const encabezado = await resultado.getByText(/^Resultado del viaje /).innerText();
  return encabezado.replace('Resultado del viaje ', '').trim();
}

/** La empresa bajo la que quedó el PDF (`CERTIFICATES_BUCKET=file:<dir>`). */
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
