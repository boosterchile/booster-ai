import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
  expect,
  test,
} from '@playwright/test';
import { revisarPantalla } from './a11y.js';
import {
  CREDENCIAL_T2,
  PIN_ACTIVACION_T2,
  activarConductor,
  loginRutClave,
  reseedConductorE2e,
} from './helpers.js';

/**
 * El viaje por fases, de punta a punta (rediseño, frente 3;
 * `.specs/viaje-por-fases/` criterio 6).
 *
 * Un mismo viaje visto por quien conduce, la empresa de transporte, quien
 * genera la carga y quien la recibe (enlace público, sin sesión). En cada fase
 * —próximo, en camino, entregado— comprueba que el bloque de la fase es el
 * primer bloque visible del contenido, que su fase es la esperada y que su
 * texto cambió respecto de la fase anterior.
 *
 * El primer viaje se entrega en el destino; el segundo, lejos: queda marcado
 * como sin evidencia de posición para los cuatro y en el API.
 *
 * Datos: seed T2 (`apps/api/scripts/seed-conductor-e2e.ts`). Origen en la
 * Alameda, destino geocodificado en Colina, camión sin Teltonika: la posición
 * la reporta el teléfono del conductor (geolocalización simulada).
 */
const API_URL = process.env.VITE_API_URL ?? 'http://localhost:8080';
/** PNG válido de 1×1 px, para la foto de la entrega. */
const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const CAPTURAS_DIR = process.env.CAPTURAS_FASES_DIR;
const ORIGEN = { latitude: -33.4372, longitude: -70.6506 };
const DESTINO = { latitude: -33.201, longitude: -70.675 };

type Fase = 'proximo' | 'en_camino' | 'entregado';
type Usuario = 'conductor' | 'transportista' | 'generador' | 'publico';

/** Lo que cada usuario leyó en el bloque, por fase. */
type Lecturas = Record<Usuario, Partial<Record<Fase, string>>>;

/**
 * El bloque de la fase es el primer bloque visible del contenido: ningún otro
 * bloque (sección, tarjeta, aviso, formulario o tabla) empieza más arriba. La
 * cabecera y la navegación no son contenido del viaje.
 */
async function esPrimerBloqueVisible(page: Page): Promise<{ ok: boolean; antes: string[] }> {
  return await page.evaluate(() => {
    const bloque = document.querySelector<HTMLElement>('[data-testid="bloque-fase"]');
    if (!bloque) {
      return { ok: false, antes: ['(no hay bloque de fase)'] };
    }
    const raiz = document.querySelector('main') ?? document.body;
    const visibles = Array.from(
      raiz.querySelectorAll<HTMLElement>(
        'section, article, form, table, output, [role="note"], [role="alert"], [role="region"]',
      ),
    ).filter((el) => {
      if (el === bloque || el.contains(bloque) || bloque.contains(el)) {
        return false;
      }
      if (el.closest('header, nav')) {
        return false;
      }
      const caja = el.getBoundingClientRect();
      const estilo = getComputedStyle(el);
      return (
        caja.height > 0 &&
        caja.width > 0 &&
        estilo.visibility !== 'hidden' &&
        estilo.display !== 'none'
      );
    });
    const arriba = bloque.getBoundingClientRect().top;
    const antes = visibles
      .filter((el) => el.getBoundingClientRect().top < arriba - 1)
      .map((el) => `${el.tagName.toLowerCase()}: ${(el.textContent ?? '').trim().slice(0, 60)}`);
    return { ok: antes.length === 0, antes };
  });
}

async function comprobarFase(
  page: Page,
  usuario: Usuario,
  fase: Fase,
  lecturas: Lecturas,
): Promise<string> {
  const bloque = page.getByTestId('bloque-fase');
  await expect(bloque, `${usuario}: bloque de la fase «${fase}»`).toHaveAttribute(
    'data-fase',
    fase,
    { timeout: 30_000 },
  );
  await expect(bloque).toBeVisible();
  const primero = await esPrimerBloqueVisible(page);
  expect(
    primero.antes,
    `${usuario} en «${fase}»: hay bloques visibles antes del bloque de la fase`,
  ).toEqual([]);
  // El rótulo y el título; lo que cuelga debajo (resultado, cifras) no entra.
  const texto = [
    (await bloque.locator('p').first().innerText()).trim(),
    (await bloque.locator('h2').first().innerText()).trim(),
  ].join(' | ');
  for (const [otra, anterior] of Object.entries(lecturas[usuario])) {
    expect(texto, `${usuario}: el bloque de «${fase}» repite el de «${otra}»`).not.toBe(anterior);
  }
  lecturas[usuario][fase] = texto;
  // Capturas para la evidencia del PR: solo si se pide una carpeta.
  if (CAPTURAS_DIR) {
    await page.screenshot({
      path: `${CAPTURAS_DIR}/${usuario}-${fase}-${Object.keys(lecturas[usuario]).length}.png`,
    });
  }
  return texto;
}

interface Sesiones {
  conductor: Page;
  transportista: Page;
  generador: Page;
  publico: Page;
  contextos: BrowserContext[];
  conductorCtx: BrowserContext;
}

async function abrirSesiones(browser: Browser, baseURL: string | undefined): Promise<Sesiones> {
  const nuevo = async (extra: Parameters<Browser['newContext']>[0] = {}) =>
    await browser.newContext({ baseURL, ...extra });
  const conductorCtx = await nuevo({ geolocation: ORIGEN, permissions: ['geolocation'] });
  const transportistaCtx = await nuevo();
  const generadorCtx = await nuevo();
  const publicoCtx = await nuevo();
  return {
    conductor: await conductorCtx.newPage(),
    transportista: await transportistaCtx.newPage(),
    generador: await generadorCtx.newPage(),
    publico: await publicoCtx.newPage(),
    contextos: [conductorCtx, transportistaCtx, generadorCtx, publicoCtx],
    conductorCtx,
  };
}

/**
 * Deja a los cuatro mirando el viaje recién sembrado, en la fase «próximo».
 * Devuelve el código de seguimiento, la asignación y el enlace público.
 */
async function abrirViaje(
  s: Sesiones,
  lecturas: Lecturas,
): Promise<{ tracking: string; assignmentId: string; rutaPublica: string }> {
  // Conductor: activa su cuenta y ve su próximo viaje.
  await activarConductor(s.conductor, CREDENCIAL_T2.cond, PIN_ACTIVACION_T2);
  await expect(s.conductor).toHaveURL(/\/app\/conductor/, { timeout: 20_000 });
  const tarjeta = s.conductor.locator('[data-testid^="assignment-card-"]').first();
  await expect(tarjeta).toBeVisible({ timeout: 20_000 });
  const assignmentId = ((await tarjeta.getAttribute('data-testid')) ?? '').replace(
    'assignment-card-',
    '',
  );
  expect(assignmentId).toMatch(/^[0-9a-f-]{36}$/);
  const tracking = (
    await tarjeta
      .getByText(/^E2E[A-Z0-9]+$/)
      .first()
      .innerText()
  ).trim();
  await comprobarFase(s.conductor, 'conductor', 'proximo', lecturas);
  await expect(s.conductor.getByRole('button', { name: 'Confirmar retiro' })).toBeVisible();

  // Transportista: el detalle de la asignación.
  await loginRutClave(s.transportista, CREDENCIAL_T2.tra);
  await s.transportista.waitForURL(/\/app\/?$/, { timeout: 20_000 });
  await s.transportista.goto(`/app/asignaciones/${assignmentId}`);
  await expect(s.transportista.getByText(tracking).first()).toBeVisible({ timeout: 20_000 });
  await comprobarFase(s.transportista, 'transportista', 'proximo', lecturas);

  // Generador: el detalle de su carga, desde «Mis cargas».
  await loginRutClave(s.generador, CREDENCIAL_T2.gen);
  await s.generador.waitForURL(/\/app\/?$/, { timeout: 20_000 });
  await s.generador.goto('/app/cargas');
  await s.generador
    .getByRole('row', { name: new RegExp(tracking) })
    .getByRole('link', { name: 'Ver' })
    .click();
  await s.generador.waitForURL(/\/app\/cargas\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  await comprobarFase(s.generador, 'generador', 'proximo', lecturas);

  // Quien recibe: el enlace público que el generador comparte, sin sesión.
  const enlace = s.generador.getByRole('link', { name: 'Enlace de seguimiento público' });
  await expect(enlace).toBeVisible();
  const rutaPublica = new URL((await enlace.getAttribute('href')) ?? '').pathname;
  expect(rutaPublica).toMatch(/^\/tracking\/[0-9a-f-]{36}$/);
  await s.publico.goto(rutaPublica);
  await comprobarFase(s.publico, 'publico', 'proximo', lecturas);

  return { tracking, assignmentId, rutaPublica };
}

/** Confirma el retiro y comprueba «en camino» para los cuatro. */
async function retirar(s: Sesiones, lecturas: Lecturas): Promise<void> {
  await s.conductor.getByTestId('confirmar-recogida').click();
  await s.conductor
    .getByTestId('confirmacion-inline')
    .getByRole('button', { name: 'Sí, confirmar' })
    .click();
  await comprobarFase(s.conductor, 'conductor', 'en_camino', lecturas);
  // «Incidente» sigue disponible durante el trayecto.
  await expect(s.conductor.getByRole('button', { name: 'Incidente' })).toBeVisible();

  for (const usuario of ['transportista', 'generador', 'publico'] as const) {
    await s[usuario].reload();
    await comprobarFase(s[usuario], usuario, 'en_camino', lecturas);
  }
}

/** Tras la entrega: «entregado» para los cuatro. */
async function comprobarEntregado(s: Sesiones, lecturas: Lecturas): Promise<void> {
  await comprobarFase(s.conductor, 'conductor', 'entregado', lecturas);
  // Al entregar, el resultado ocupa el lugar del viaje.
  await expect(s.conductor.getByTestId('bloque-fase').getByTestId('resultado-viaje')).toBeVisible();
  for (const usuario of ['transportista', 'generador', 'publico'] as const) {
    await s[usuario].reload();
    await comprobarFase(s[usuario], usuario, 'entregado', lecturas);
  }
}

async function entregaPublica(
  request: APIRequestContext,
  rutaPublica: string,
): Promise<{ con_evidencia_posicion: boolean | null } | null> {
  const token = rutaPublica.replace('/tracking/', '');
  const res = await request.get(`${API_URL}/public/tracking/${token}`);
  expect(res.status()).toBe(200);
  const cuerpo = (await res.json()) as {
    entrega: { con_evidencia_posicion: boolean | null } | null;
  };
  return cuerpo.entrega;
}

const lecturasVacias = (): Lecturas => ({
  conductor: {},
  transportista: {},
  generador: {},
  publico: {},
});

test.describe('el viaje por fases, para los cuatro usuarios', () => {
  test.beforeEach(() => {
    reseedConductorE2e();
  });

  test('viaje completo: el primer bloque cambia en cada fase y la entrega en el destino tiene evidencia', async ({
    browser,
    request,
  }, testInfo) => {
    test.setTimeout(240_000);
    const lecturas = lecturasVacias();
    const s = await abrirSesiones(browser, testInfo.project.use.baseURL);
    try {
      const { rutaPublica } = await abrirViaje(s, lecturas);
      await retirar(s, lecturas);
      await revisarPantalla(s.conductor, '/app/conductor (en camino, por fases)');

      // Lejos del destino la entrega todavía no se activa.
      await expect(s.conductor.getByTestId('confirmar-entrega')).toBeDisabled({ timeout: 30_000 });
      await expect(s.conductor.getByTestId('entrega-espera-llegada')).toContainText(
        'Se activa cuando llegues y el camión esté detenido.',
      );

      // El camión llega al destino y se detiene: la entrega se activa sola.
      await s.conductorCtx.setGeolocation(DESTINO);
      await expect(s.conductor.getByTestId('confirmar-entrega')).toBeEnabled({ timeout: 60_000 });
      await s.conductor.getByTestId('confirmar-entrega').click();
      await s.conductor.getByTestId('receptor-entrega').fill('Marta Rojas');
      // foto-entrega: el conductor adjunta una foto al confirmar.
      await s.conductor.getByTestId('foto-entrega').setInputFiles({
        name: 'entrega.png',
        mimeType: 'image/png',
        buffer: Buffer.from(PNG_1X1_BASE64, 'base64'),
      });
      await s.conductor
        .getByTestId('confirmacion-inline')
        .getByRole('button', { name: 'Sí, confirmar' })
        .click();

      await comprobarEntregado(s, lecturas);
      testInfo.annotations.push({ type: 'bloques', description: JSON.stringify(lecturas) });
      await testInfo.attach('bloques-por-usuario-y-fase.json', {
        body: JSON.stringify(lecturas, null, 2),
        contentType: 'application/json',
      });

      // Con evidencia de posición, para los cuatro y en el API.
      for (const usuario of ['conductor', 'transportista', 'generador'] as const) {
        const detalle = s[usuario].getByTestId('bloque-fase-detalle');
        await expect(detalle, `${usuario}: evidencia`).toContainText('del destino', {
          timeout: 30_000,
        });
        await expect(detalle).toContainText('Recibió Marta Rojas.');
        await expect(detalle).not.toContainText('sin evidencia de posición');
        await expect(detalle, `${usuario}: foto de la entrega`).toContainText('con foto');
      }
      await expect(s.conductor.getByTestId('foto-no-subida')).toHaveCount(0);
      // Transportista y generador pueden ver la foto; quien recibe, no.
      for (const usuario of ['transportista', 'generador'] as const) {
        const vista = s[usuario].getByTestId('foto-entrega-vista');
        await vista.getByRole('button', { name: 'Ver foto' }).click();
        const imagen = vista.getByRole('img');
        await expect(imagen, `${usuario}: imagen de la entrega`).toBeVisible();
        expect(
          await imagen.evaluate((img) => (img as HTMLImageElement).naturalWidth),
          `${usuario}: la imagen cargó`,
        ).toBeGreaterThan(0);
      }
      await expect(s.publico.getByTestId('foto-entrega-vista')).toHaveCount(0);
      await expect(s.publico.getByText(/foto/i)).toHaveCount(0);
      await expect(s.publico.getByTestId('bloque-fase-detalle')).toContainText(
        'La entrega se confirmó en el destino.',
      );
      // Quien recibe ve la huella del viaje con su sello, y no el nombre anotado.
      await expect(s.publico.getByTestId('huella-publica')).toContainText('kg CO₂e');
      await expect(s.publico.getByTestId('huella-publica')).toContainText(/Estimado|Medido|medida/);
      await expect(s.publico.getByText('Marta Rojas')).toHaveCount(0);
      expect(await entregaPublica(request, rutaPublica)).toMatchObject({
        con_evidencia_posicion: true,
      });
      await revisarPantalla(s.publico, '/tracking/:token (entregada, por fases)');
      await revisarPantalla(s.generador, '/app/cargas/:id (entregada, por fases)');
    } finally {
      await Promise.all(s.contextos.map((c) => c.close()));
    }
  });

  test('una entrega confirmada lejos del destino queda sin evidencia de posición', async ({
    browser,
    request,
  }, testInfo) => {
    test.setTimeout(240_000);
    const lecturas = lecturasVacias();
    const s = await abrirSesiones(browser, testInfo.project.use.baseURL);
    try {
      const { rutaPublica } = await abrirViaje(s, lecturas);
      await retirar(s, lecturas);

      // El camión sigue en el origen, a unos 26 km del destino.
      await expect(s.conductor.getByTestId('confirmar-entrega')).toBeDisabled({ timeout: 30_000 });
      await s.conductor.getByTestId('entregar-sin-destino').click();
      await expect(s.conductor.getByTestId('confirmacion-inline')).toContainText(
        'Quedará sin evidencia de posición',
      );
      await s.conductor
        .getByTestId('confirmacion-inline')
        .getByRole('button', { name: 'Sí, confirmar' })
        .click();

      await comprobarEntregado(s, lecturas);

      for (const usuario of ['conductor', 'transportista', 'generador', 'publico'] as const) {
        await expect(
          s[usuario].getByTestId('bloque-fase-detalle'),
          `${usuario}: entrega sin evidencia`,
        ).toContainText('sin evidencia de posición', { timeout: 30_000 });
      }
      expect(await entregaPublica(request, rutaPublica)).toMatchObject({
        con_evidencia_posicion: false,
      });
      // Sin foto adjunta, nadie la menciona.
      await expect(s.generador.getByTestId('foto-entrega-vista')).toHaveCount(0);
    } finally {
      await Promise.all(s.contextos.map((c) => c.close()));
    }
  });
});
