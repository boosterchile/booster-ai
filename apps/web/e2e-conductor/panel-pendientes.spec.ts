import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { loginCorreoClave } from './helpers.js';

/**
 * Frente 10 del rediseño (`.specs/frente10-panel-pendientes`, criterio 6): el
 * Inicio del panel muestra un contador por cada tipo de pendiente con su
 * antigüedad, y una solicitud nueva genera un aviso que llega a los
 * administradores en menos de cinco minutos.
 *
 * Todo por la interfaz, con el Inicio del panel abierto y sin recargarlo:
 *
 *   1. El administrador entra al panel; el Inicio muestra los siete contadores.
 *   2. Una persona envía el formulario de Solicitar acceso.
 *   3. El aviso llega al buzón del administrador; se mide el tiempo entre el
 *      envío del formulario y el correo escrito en el buzón del API del E2E
 *      (`EMAIL_OUTBOX_DIR`).
 *   4. El contador «solicitudes de acceso» del Inicio sube en uno sin recargar,
 *      con su antigüedad, y su enlace lleva a la solicitud.
 *
 * Siembra solo el admin: `apps/api/scripts/seed-alta-e2e.ts`.
 */

const ADMIN = {
  email: 'admin-alta@booster-e2e.test',
  password: 'E2eAlta99',
  tipo: 'booster',
} as const;
const OUTBOX = process.env.EMAIL_OUTBOX_DIR ?? '/tmp/booster-e2e-correos';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CINCO_MINUTOS_MS = 5 * 60_000;

const TIPOS = [
  'solicitudes_acceso',
  'invitaciones_por_vencer',
  'camiones_sin_lectura',
  'equipos_sin_vehiculo',
  'solicitudes_booster',
  'desistimientos_por_resolver',
  'desviaciones_por_revisar',
] as const;

interface Correo {
  archivo: string;
  escritoEn: number;
  to: string;
  subject: string;
  text: string;
}

function leerBuzon(): Correo[] {
  if (!existsSync(OUTBOX)) {
    return [];
  }
  return readdirSync(OUTBOX)
    .filter((a) => a.endsWith('.json'))
    .sort()
    .map((archivo) => {
      const ruta = path.join(OUTBOX, archivo);
      const c = JSON.parse(readFileSync(ruta, 'utf8')) as Pick<Correo, 'to' | 'subject' | 'text'>;
      return { ...c, archivo, escritoEn: statSync(ruta).mtimeMs };
    });
}

test.describe('frente 10: lo pendiente en el Inicio del panel', () => {
  test.beforeAll(() => {
    execFileSync('pnpm', ['--filter', '@booster-ai/api', 'seed:alta-e2e'], {
      cwd: repoRoot,
      stdio: 'inherit',
      env: {
        ...process.env,
        FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099',
        FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'booster-ai-dev',
      },
    });
  });

  test('una solicitud nueva avisa al administrador y sube su contador en menos de cinco minutos', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const baseURL = testInfo.project.use.baseURL;
    const sufijo = Date.now().toString(36);
    const solicitante = {
      nombre: 'Marta Pendiente E2E',
      empresa: `Cargas Pendiente E2E ${sufijo}`,
      correo: `pendiente-${sufijo}@cliente-e2e.test`,
    };

    // 1. El Inicio del panel muestra un contador por cada tipo de pendiente.
    await loginCorreoClave(page, ADMIN);
    await page.waitForURL(/\/app\/platform-admin/, { timeout: 20_000 });
    await page.goto('/app/platform-admin');
    const seccion = page.getByTestId('pendientes-panel');
    await expect(seccion.getByRole('heading', { name: 'Por atender' })).toBeVisible();
    await expect(page.getByTestId('pendientes-resumen')).toBeVisible({ timeout: 20_000 });
    for (const tipo of TIPOS) {
      const tarjeta = page.getByTestId(`pendiente-${tipo}`);
      await expect(tarjeta).toBeVisible();
      const cantidad = Number(await tarjeta.getAttribute('data-cantidad'));
      // Con pendientes, la antigüedad; sin ellos, «Ninguna.» o «Ninguno.».
      await expect(page.getByTestId(`pendiente-${tipo}-antiguedad`)).toHaveText(
        cantidad > 0 ? /(hace|en) (menos de una hora|\d+ (hora|día)s?)|Sin fecha/ : /Ningun[ao]\./,
      );
    }
    const solicitudes = page.getByTestId('pendiente-solicitudes_acceso');
    const antes = Number(await solicitudes.getAttribute('data-cantidad'));

    // 2. Una persona pide acceso, en otra sesión.
    const vistos = new Set(leerBuzon().map((c) => c.archivo));
    const contexto = await browser.newContext(baseURL ? { baseURL } : {});
    let enviadoEn = 0;
    try {
      const publico = await contexto.newPage();
      await publico.goto('/solicitar-acceso');
      await publico.getByLabel('Envío carga').check();
      await publico.getByLabel('Tu nombre').fill(solicitante.nombre);
      await publico.getByLabel('Empresa').fill(solicitante.empresa);
      await publico.getByLabel('Correo').fill(solicitante.correo);
      await publico.getByLabel('Teléfono').fill('+56 9 8765 4321');
      enviadoEn = Date.now();
      await publico.getByRole('button', { name: 'Pedir acceso' }).click();
      await expect(publico.getByText(/Recibimos tu solicitud/)).toBeVisible({ timeout: 20_000 });
    } finally {
      await contexto.close();
    }

    // 3. El aviso llega al administrador en menos de cinco minutos.
    let aviso: Correo | undefined;
    await expect
      .poll(
        () => {
          aviso = leerBuzon()
            .filter((c) => c.to === ADMIN.email && !vistos.has(c.archivo))
            .at(-1);
          return aviso !== undefined;
        },
        { message: `aviso para ${ADMIN.email}`, timeout: CINCO_MINUTOS_MS / 5 },
      )
      .toBe(true);
    if (!aviso) {
      throw new Error('no llegó el aviso');
    }
    expect(aviso.subject).toBe(
      `Nueva solicitud de acceso: ${solicitante.nombre} (${solicitante.empresa})`,
    );
    expect(aviso.text).toContain(`Correo: ${solicitante.correo}`);
    const demoraMs = aviso.escritoEn - enviadoEn;
    testInfo.annotations.push({
      type: 'aviso',
      description: `el aviso llegó ${Math.max(0, Math.round(demoraMs))} ms después de enviar la solicitud`,
    });
    expect(demoraMs).toBeLessThan(CINCO_MINUTOS_MS);

    // 4. El Inicio, sin recargar, cuenta la solicitud nueva.
    await expect(solicitudes).toHaveAttribute('data-cantidad', String(antes + 1), {
      timeout: 90_000,
    });
    expect(Date.now() - enviadoEn).toBeLessThan(CINCO_MINUTOS_MS);
    await expect(solicitudes).toContainText(/\d+ solicitud(es)? de acceso/);
    await expect(page.getByTestId('pendiente-solicitudes_acceso-antiguedad')).toHaveText(
      /hace (menos de una hora|\d+ (hora|día)s?)\./,
    );
    await page.getByTestId('pendiente-solicitudes_acceso-enlace').click();
    await page.waitForURL(/\/app\/platform-admin\/signup-requests/);
    await expect(page.getByRole('row').filter({ hasText: solicitante.correo })).toContainText(
      solicitante.empresa,
    );
  });
});
