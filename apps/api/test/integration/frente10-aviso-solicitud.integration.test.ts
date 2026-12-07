import { randomUUID } from 'node:crypto';
import { like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { createSignupRequestRoutes } from '../../src/routes/signup-request.js';
import type { EmailMessage, EmailSender } from '../../src/services/notifications/email-sender.js';
import { EmailSignupRequestNotifier } from '../../src/services/notifications/signup-request-email.js';
import { pendientesPanel } from '../../src/services/pendientes-panel.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * `.specs/frente10-panel-pendientes` criterio 4, contra Postgres real: una
 * solicitud nueva genera un aviso que llega a los administradores en menos de
 * cinco minutos.
 *
 * El aviso sale dentro de la misma petición que guarda la solicitud, así que
 * cuando `POST /signup-request` responde ya está en el buzón de cada persona
 * con acceso al panel. La prueba mide el tiempo entre el envío del formulario
 * y la entrega de cada aviso al proveedor de correo, y comprueba además que la
 * solicitud ya cuenta en los pendientes del Inicio del panel.
 */

const CINCO_MINUTOS_MS = 5 * 60_000;

const { LISTA } = vi.hoisted(() => ({ LISTA: ['frente10-lista@boosterchile.com'] }));
vi.mock('../../src/config.js', () => ({ config: { BOOSTER_PLATFORM_ADMIN_EMAILS: LISTA } }));

const noop = (): void => undefined;
const logger = {
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => logger,
} as never;

let h: TestDbHandle;

beforeAll(() => {
  h = createTestDb();
});
afterAll(async () => {
  await h?.pool.end();
});
beforeEach(async () => {
  await h.db
    .delete(schema.solicitudesRegistro)
    .where(like(schema.solicitudesRegistro.email, 'frente10-%'));
  await h.db.delete(schema.users).where(like(schema.users.email, 'frente10-%'));
  await h.db.insert(schema.users).values({
    firebaseUid: `fb-${randomUUID()}`,
    email: 'frente10-marcada@boosterchile.com',
    fullName: 'Marcada',
    status: 'activo',
    isPlatformAdmin: true,
  });
});

describe('frente 10: el aviso de una solicitud nueva llega en menos de cinco minutos', () => {
  test('cada administrador tiene el aviso en su buzón antes de que la petición responda', async () => {
    const entregas: Array<{ correo: EmailMessage; recibidoEn: number }> = [];
    const sender: EmailSender = {
      send: async (correo) => {
        entregas.push({ correo, recibidoEn: Date.now() });
        return { enviado: true, id: 'x' };
      },
    };
    const notifier = new EmailSignupRequestNotifier({
      sender,
      logger,
      webAppUrl: 'https://app.frente10.test',
      ttlHoras: 72,
    });
    const app = createSignupRequestRoutes({ db: h.db, logger, notifier, pisoRespuestaMs: 0 });
    const antes = await pendientesPanel({ db: h.db });

    const enviadoEn = Date.now();
    const res = await app.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'frente10-nueva@cliente.cl',
        nombreCompleto: 'Rosa Díaz',
        empresa: 'Transportes Díaz',
        tipoSolicitante: 'transporta_carga',
      }),
    });
    const respondioEn = Date.now();

    expect(res.status).toBe(202);
    // Un aviso por persona con acceso al panel: la marcada y la de la lista.
    // Puede haber personal marcado de otras suites en la misma base: se
    // comprueba lo propio de esta prueba.
    const propias = entregas.filter((e) => e.correo.to.startsWith('frente10-'));
    expect(propias.map((e) => e.correo.to).sort()).toEqual([
      'frente10-lista@boosterchile.com',
      'frente10-marcada@boosterchile.com',
    ]);
    for (const { correo, recibidoEn } of entregas) {
      expect(correo.subject).toBe('Nueva solicitud de acceso: Rosa Díaz (Transportes Díaz)');
      expect(correo.text).toContain('https://app.frente10.test/app/platform-admin/signup-requests');
      // Llegó antes de la respuesta, y en menos de cinco minutos desde el envío.
      expect(recibidoEn).toBeLessThanOrEqual(respondioEn);
      expect(recibidoEn - enviadoEn).toBeLessThan(CINCO_MINUTOS_MS);
    }
    expect(respondioEn - enviadoEn).toBeLessThan(CINCO_MINUTOS_MS);

    // Y ya cuenta en los pendientes del Inicio del panel.
    const despues = await pendientesPanel({ db: h.db });
    const solicitudes = (r: typeof antes) =>
      r.pendientes.find((p) => p.tipo === 'solicitudes_acceso')?.cantidad ?? 0;
    expect(solicitudes(despues) - solicitudes(antes)).toBe(1);
  });
});
