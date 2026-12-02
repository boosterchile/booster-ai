import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { onboardEmpresa } from '../../src/services/onboarding.js';
import { type TestDbHandle, createTestDb } from '../helpers/test-db.js';

/**
 * `.specs/frente4-alta-primer-viaje` §6 (decisión del PO del 2026-12-02): la
 * empresa que se crea con el enlace de una solicitud aprobada nace `activa`.
 * La aprobación de alguien de Booster es la verificación, como en
 * `POST /admin/empresas`. Sin esto la empresa nueva no puede crear su primer
 * viaje (`empresa_not_active`) hasta que alguien la active a mano.
 *
 * El autoservicio viejo (apagado por SEC-001) sigue naciendo
 * `pendiente_verificacion`.
 */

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

function rutAleatorio(): string {
  const cuerpo = 20_000_000 + Math.floor(Math.random() * 9_000_000);
  return `${cuerpo}-${digitoVerificador(cuerpo)}`;
}

function entrada(sufijo: string) {
  return {
    user: {
      full_name: 'Dueña Alta Activa',
      phone: '+56912345678',
      whatsapp_e164: '+56912345678',
      rut: rutAleatorio(),
      clave_numerica: '482915',
    },
    empresa: {
      legal_name: `Transportes Alta Activa ${sufijo}`,
      rut: rutAleatorio(),
      contact_email: `alta-activa-${sufijo}@empresa.invalid`,
      contact_phone: '+56912345678',
      address: {
        street: 'Av. Apoquindo',
        number: '5550',
        commune: 'Las Condes',
        city: 'Santiago',
        region: 'XIII',
        country: 'CL',
      },
      is_generador_carga: false,
      is_transportista: true,
    },
    plan_slug: 'gratis',
  } as const;
}

async function estadoEmpresa(h: TestDbHandle, empresaId: string): Promise<string | undefined> {
  const [fila] = await h.db
    .select({ estado: schema.empresas.status })
    .from(schema.empresas)
    .where(eq(schema.empresas.id, empresaId));
  return fila?.estado;
}

let h: TestDbHandle;

beforeAll(() => {
  h = createTestDb();
});

afterAll(async () => {
  await h?.pool.end();
});

describe('frente 4 §6: la empresa del alta por enlace nace activa', () => {
  test('con el token de una solicitud aprobada, la empresa queda activa', async () => {
    const sufijo = randomUUID().slice(0, 8);
    const tokenHash = 'f'.repeat(56) + sufijo;
    const [solicitud] = await h.db
      .insert(schema.solicitudesRegistro)
      .values({
        email: `alta-activa-${sufijo}@cliente.invalid`,
        nombreCompleto: 'Dueña Alta Activa',
        estado: 'aprobado',
        aprobadoPor: 'admin@boosterchile.com',
        aprobadoEn: new Date(),
        tokenHash,
        expiraEn: new Date(Date.now() + 60 * 60 * 1000),
        firebaseUid: `fb-alta-activa-${sufijo}`,
      })
      .returning({ id: schema.solicitudesRegistro.id });
    if (!solicitud) {
      throw new Error('sin solicitud');
    }

    const r = await onboardEmpresa({
      db: h.db,
      logger,
      input: entrada(sufijo),
      authorizedBy: 'admin_provisioned',
      selfServiceEnabled: false,
      platformAdminEmails: [],
      onboardingTokenConsumption: { solicitudId: solicitud.id, tokenHash },
    });

    expect(await estadoEmpresa(h, r.empresa.id)).toBe('activa');
  });

  test('el autoservicio viejo sigue naciendo pendiente_verificacion', async () => {
    const sufijo = randomUUID().slice(0, 8);
    const r = await onboardEmpresa({
      db: h.db,
      logger,
      firebaseUid: `fb-auto-${sufijo}`,
      firebaseEmail: `auto-${sufijo}@cliente.invalid`,
      input: entrada(`auto-${sufijo}`),
      authorizedBy: 'self_service',
      selfServiceEnabled: true,
      platformAdminEmails: [],
    });

    expect(await estadoEmpresa(h, r.empresa.id)).toBe('pendiente_verificacion');
  });
});
