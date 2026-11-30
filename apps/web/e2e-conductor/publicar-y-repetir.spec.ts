import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Page, type Request, expect, test } from '@playwright/test';
import { revisarPantalla } from './a11y.js';
import { loginRutClave } from './helpers.js';

/**
 * Publicar y repetir (`.specs/frente6-publicar-repetir`, criterio 5; frente 6
 * del rediseño). Una generadora con una sucursal y una carga entregada
 * comprueba que:
 *
 *   1. publica una carga desde su sucursal hacia un destino ya usado sin
 *      escribir ninguna dirección: el campo de dirección nunca está en
 *      pantalla y nada se teclea fuera del peso;
 *   2. repite la carga entregada cambiando solo la fecha del retiro, y la
 *      carga nueva lleva el mismo origen, destino, tipo, peso y precio.
 *
 * Siembra: `apps/api/scripts/seed-frente6-e2e.ts`.
 */
const DUENA = { rut: '60606060-2', clave: '482913', tipo: 'carga' } as const;
const CODIGO_ENTREGADA = 'BOO-F6E2E1';
const SUCURSAL = { nombre: 'Bodega Coquimbo', direccion: 'Miraflores 475, Coquimbo' };
const DESTINO = 'Av. Balmaceda 1111, La Serena';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function sembrar(): void {
  execFileSync('pnpm', ['--filter', '@booster-ai/api', 'seed:frente6-e2e'], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099',
      FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'booster-ai-dev',
    },
  });
}

interface CuerpoCarga {
  origin: { address_raw: string; region_code: string; latitude?: number; longitude?: number };
  destination: { address_raw: string; region_code: string; latitude?: number; longitude?: number };
  cargo: { cargo_type: string; weight_kg: number };
  pickup_window: { start_at: string; end_at: string };
  proposed_price_clp: number | null;
  reference?: string;
}

const esPublicacion = (req: Request) =>
  req.method() === 'POST' && new URL(req.url()).pathname === '/trip-requests-v2';

/** Pulsa «Publicar carga» y devuelve lo que salió hacia el API y la carga creada. */
async function publicar(page: Page): Promise<{ cuerpo: CuerpoCarga; id: string; codigo: string }> {
  const [peticion] = await Promise.all([
    page.waitForRequest(esPublicacion),
    page.getByRole('button', { name: 'Publicar carga' }).click(),
  ]);
  const respuesta = await peticion.response();
  expect(respuesta?.status(), 'la publicación responde 201').toBe(201);
  const creada = (await respuesta?.json()) as {
    trip_request: { id: string; tracking_code: string };
  };
  await page.waitForURL(new RegExp(`/app/cargas/${creada.trip_request.id}$`), { timeout: 20_000 });
  return {
    cuerpo: peticion.postDataJSON() as CuerpoCarga,
    id: creada.trip_request.id,
    codigo: creada.trip_request.tracking_code,
  };
}

/** Los campos donde se escribe una dirección: no deben existir si se eligió de la lista. */
async function camposDeDireccion(page: Page): Promise<number> {
  return (
    (await page.getByLabel('Dirección de recogida').count()) +
    (await page.getByLabel('Dirección de entrega').count())
  );
}

/** `YYYY-MM-DDTHH:MM` con otra fecha y las mismas horas. */
function conOtraFecha(valor: string, dias: number): string {
  const [fecha = '', hora = ''] = valor.split('T');
  const [anio = 0, mes = 1, dia = 1] = fecha.split('-').map(Number);
  const nueva = new Date(anio, mes - 1, dia + dias);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${nueva.getFullYear()}-${p(nueva.getMonth() + 1)}-${p(nueva.getDate())}T${hora}`;
}

test.describe.configure({ mode: 'serial' });

test.describe('frente 6: publicar desde lugares guardados y repetir una carga', () => {
  test.beforeAll(() => {
    sembrar();
  });

  test('publica hacia un destino ya usado sin escribir ninguna dirección', async ({ page }) => {
    // Todo lo que se teclea en la pantalla de publicar queda registrado.
    const tecleado: Array<{ campo: string; valor: string }> = [];
    await page.exposeFunction('__registrarTecleo', (campo: string, valor: string) => {
      tecleado.push({ campo, valor });
    });

    await loginRutClave(page, DUENA);
    await page.waitForURL(/\/app\/?$/, { timeout: 20_000 });

    await page.goto('/app/cargas/nueva');
    await expect(page.getByRole('heading', { name: 'Nueva carga' })).toBeVisible();
    await page.evaluate(() => {
      document.addEventListener(
        'input',
        (evento) => {
          const el = evento.target;
          if (el instanceof HTMLInputElement && el.type !== 'radio') {
            const registrar = (window as unknown as Record<string, unknown>).__registrarTecleo as (
              campo: string,
              valor: string,
            ) => void;
            registrar(el.labels?.[0]?.innerText ?? el.name, el.value);
          }
        },
        true,
      );
    });

    const retiro = page.getByRole('group', { name: 'Retiro' });
    const entrega = page.getByRole('group', { name: 'Entrega' });
    await expect(retiro.getByRole('radio', { name: new RegExp(SUCURSAL.nombre) })).toBeVisible();
    await expect(entrega.getByRole('radio', { name: new RegExp(DESTINO) })).toBeVisible();
    expect(await camposDeDireccion(page), 'campos de dirección al abrir').toBe(0);
    await revisarPantalla(page, '/app/cargas/nueva (lugares guardados)');

    await retiro.getByRole('radio', { name: new RegExp(SUCURSAL.nombre) }).check();
    await entrega.getByRole('radio', { name: new RegExp(DESTINO) }).check();
    await page.getByLabel('Peso (kg)').fill('12000');
    const desde = new Date(Date.now() + 26 * 3_600_000);
    const hasta = new Date(desde.getTime() + 2 * 3_600_000);
    const local = (f: Date) => {
      const p = (n: number) => String(n).padStart(2, '0');
      return `${f.getFullYear()}-${p(f.getMonth() + 1)}-${p(f.getDate())}T${p(f.getHours())}:${p(f.getMinutes())}`;
    };
    await page.getByLabel('Desde').fill(local(desde));
    await page.getByLabel('Hasta').fill(local(hasta));
    await expect(page.getByTestId('antes-de-publicar')).toContainText('Coquimbo → La Serena');
    expect(await camposDeDireccion(page), 'campos de dirección antes de publicar').toBe(0);
    await test.info().attach('publicar-desde-lugares-guardados.png', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    const { cuerpo, codigo } = await publicar(page);

    expect(cuerpo.origin).toMatchObject({
      address_raw: SUCURSAL.direccion,
      region_code: 'IV',
      latitude: -29.9533,
      longitude: -71.3436,
    });
    expect(cuerpo.destination).toMatchObject({
      address_raw: DESTINO,
      region_code: 'IV',
      latitude: -29.912,
      longitude: -71.251,
    });
    const camposTecleados = [...new Set(tecleado.map((t) => t.campo.replace(/\s*\*$/, '').trim()))];
    expect(camposTecleados.sort(), 'solo se teclean el peso y las fechas').toEqual(
      ['Desde', 'Hasta', 'Peso (kg)'].sort(),
    );
    expect(
      tecleado.filter((t) => /direcci|calle|origin|destination/i.test(t.campo)),
      'nada se teclea en un campo de dirección',
    ).toEqual([]);

    // La carga creada muestra las dos direcciones que nadie escribió.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(codigo);
    await expect(page.getByText(SUCURSAL.direccion).first()).toBeVisible();
    await expect(page.getByText(DESTINO).first()).toBeVisible();

    const informe = {
      prueba: 'publicar sin escribir ninguna dirección',
      carga_creada: codigo,
      origen_enviado: cuerpo.origin,
      destino_enviado: cuerpo.destination,
      campos_de_direccion_en_pantalla: 0,
      campos_tecleados: camposTecleados,
    };
    const texto = JSON.stringify(informe, null, 2);
    await test.info().attach('publicar-sin-direccion.json', {
      body: texto,
      contentType: 'application/json',
    });
    process.stdout.write(`\n[frente6] ${texto}\n`);
  });

  test('repite una carga entregada cambiando solo la fecha', async ({ page }) => {
    await loginRutClave(page, DUENA);
    await page.waitForURL(/\/app\/?$/, { timeout: 20_000 });

    // El Inicio ofrece repetir el recorrido entregado.
    const bloque = page.getByTestId('inicio-repetir-carga');
    await expect(bloque).toBeVisible();
    const enlaceInicio = bloque.getByRole('link', { name: /^Repetir / }).first();
    await expect(enlaceInicio).toHaveAttribute(
      'href',
      /\/app\/cargas\/nueva\?repetir=[0-9a-f-]{36}/,
    );

    // Desde la carga entregada.
    await page.goto('/app/cargas');
    await page
      .getByRole('row', { name: new RegExp(CODIGO_ENTREGADA) })
      .getByRole('link', { name: /Ver/ })
      .click();
    await page.waitForURL(/\/app\/cargas\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    const idOriginal = new URL(page.url()).pathname.split('/').pop() ?? '';
    await page.getByRole('link', { name: 'Repetir esta carga' }).click();
    await page.waitForURL(new RegExp(`/app/cargas/nueva\\?repetir=${idOriginal}`), {
      timeout: 20_000,
    });
    await expect(page.getByRole('heading', { name: `Repetir ${CODIGO_ENTREGADA}` })).toBeVisible();
    await expect(page.getByTestId('aviso-repetir')).toBeVisible();
    await expect(
      page.getByRole('group', { name: 'Retiro' }).getByRole('radio', { name: /Bodega Coquimbo/ }),
    ).toBeChecked();
    await expect(
      page
        .getByRole('group', { name: 'Entrega' })
        .getByRole('radio', { name: new RegExp(DESTINO) }),
    ).toBeChecked();
    await expect(page.getByLabel('Peso (kg)')).toHaveValue('10000');
    expect(await camposDeDireccion(page), 'campos de dirección al repetir').toBe(0);
    await revisarPantalla(page, '/app/cargas/nueva?repetir (formulario copiado)');
    await test.info().attach('repetir-carga.png', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    // Lo único que se toca: la fecha de la ventana, tres días más allá de la propuesta.
    const desdePropuesto = await page.getByLabel('Desde').inputValue();
    const hastaPropuesto = await page.getByLabel('Hasta').inputValue();
    expect(desdePropuesto, 'la ventana viene propuesta').toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    const desde = conOtraFecha(desdePropuesto, 3);
    const hasta = conOtraFecha(hastaPropuesto, 3);
    await page.getByLabel('Desde').fill(desde);
    await page.getByLabel('Hasta').fill(hasta);

    const { cuerpo, id, codigo } = await publicar(page);

    expect(id, 'es una carga nueva').not.toBe(idOriginal);
    expect(codigo).not.toBe(CODIGO_ENTREGADA);
    expect(cuerpo.origin).toMatchObject({
      address_raw: SUCURSAL.direccion,
      region_code: 'IV',
      latitude: -29.9533,
      longitude: -71.3436,
    });
    expect(cuerpo.destination).toMatchObject({
      address_raw: DESTINO,
      region_code: 'IV',
      latitude: -29.912,
      longitude: -71.251,
    });
    expect(cuerpo.cargo).toMatchObject({ cargo_type: 'carga_seca', weight_kg: 10000 });
    expect(cuerpo.proposed_price_clp).toBe(60000);
    expect(cuerpo.reference, 'la referencia de la original no se copia').toBeUndefined();
    expect(cuerpo.pickup_window.start_at).toBe(new Date(desde).toISOString());
    expect(cuerpo.pickup_window.end_at).toBe(new Date(hasta).toISOString());

    // La original sigue entregada y sin cambios.
    await page.goto(`/app/cargas/${idOriginal}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(CODIGO_ENTREGADA);
    await expect(page.getByText('Entregado').first()).toBeVisible();

    const informe = {
      prueba: 'repetir cambiando solo la fecha',
      carga_original: CODIGO_ENTREGADA,
      carga_nueva: codigo,
      campos_cambiados: ['Desde', 'Hasta'],
      ventana_propuesta: { desde: desdePropuesto, hasta: hastaPropuesto },
      ventana_publicada: cuerpo.pickup_window,
      mismo_origen: cuerpo.origin.address_raw,
      mismo_destino: cuerpo.destination.address_raw,
      misma_carga: cuerpo.cargo,
      mismo_precio: cuerpo.proposed_price_clp,
    };
    const texto = JSON.stringify(informe, null, 2);
    await test
      .info()
      .attach('repetir-carga.json', { body: texto, contentType: 'application/json' });
    process.stdout.write(`\n[frente6] ${texto}\n`);
  });
});
