import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Spec fix-factoring-exposicion-y-flag §10 T5: FACTORING_V1_ACTIVATED es
 * false por default en TODOS los entornos — incluido NODE_ENV=production
 * sin env var. Un revert accidental a `booleanFlag(NODE_ENV==='production')`
 * debe romper este test (review 2026-06-10, bloqueante de cobertura).
 *
 * config.ts se evalúa al import, así que cada caso resetea el module
 * registry y setea el env ANTES del import dinámico.
 */

const BASE_ENV: Record<string, string> = {
  SERVICE_NAME: 'booster-ai-api',
  SERVICE_VERSION: '0.0.0-test',
  LOG_LEVEL: 'error',
  GOOGLE_CLOUD_PROJECT: 'test',
  DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
  REDIS_HOST: 'localhost',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  FIREBASE_PROJECT_ID: 'test',
  API_AUDIENCE: 'https://api.boosterchile.com',
  ALLOWED_CALLER_SA: 'caller@booster-ai.iam.gserviceaccount.com',
};

async function loadConfigWith(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [k, v] of Object.entries({ ...BASE_ENV, ...env })) {
    if (v === undefined) {
      vi.stubEnv(k, '');
      delete process.env[k];
    } else {
      vi.stubEnv(k, v);
    }
  }
  const { config } = await import('../../src/config.js');
  return config;
}

beforeEach(() => {
  vi.unstubAllEnvs();
});

describe('FACTORING_V1_ACTIVATED — default seguro (ADR-030 §1)', () => {
  it('false en production sin env var (opt-in explícito para mover dinero)', async () => {
    const config = await loadConfigWith({
      NODE_ENV: 'production',
      FACTORING_V1_ACTIVATED: undefined,
    });
    expect(config.FACTORING_V1_ACTIVATED).toBe(false);
  });

  it('false en development sin env var', async () => {
    const config = await loadConfigWith({
      NODE_ENV: 'development',
      FACTORING_V1_ACTIVATED: undefined,
    });
    expect(config.FACTORING_V1_ACTIVATED).toBe(false);
  });

  it('true SOLO con FACTORING_V1_ACTIVATED=true explícito', async () => {
    const config = await loadConfigWith({
      NODE_ENV: 'production',
      FACTORING_V1_ACTIVATED: 'true',
    });
    expect(config.FACTORING_V1_ACTIVATED).toBe(true);
  });

  it('el string "false" es false (anti-footgun z.coerce.boolean)', async () => {
    const config = await loadConfigWith({
      NODE_ENV: 'production',
      FACTORING_V1_ACTIVATED: 'false',
    });
    expect(config.FACTORING_V1_ACTIVATED).toBe(false);
  });
});

describe('PRICING_V3_ACTIVATED — default seguro (ADR-079 §6, Verificación 6)', () => {
  it('false en production sin env var', async () => {
    const config = await loadConfigWith({
      NODE_ENV: 'production',
      PRICING_V3_ACTIVATED: undefined,
    });
    expect(config.PRICING_V3_ACTIVATED).toBe(false);
  });

  it('true SOLO con PRICING_V3_ACTIVATED=true explícito; "false" es false', async () => {
    expect(
      (await loadConfigWith({ NODE_ENV: 'production', PRICING_V3_ACTIVATED: 'true' }))
        .PRICING_V3_ACTIVATED,
    ).toBe(true);
    expect(
      (await loadConfigWith({ NODE_ENV: 'production', PRICING_V3_ACTIVATED: 'false' }))
        .PRICING_V3_ACTIVATED,
    ).toBe(false);
  });
});

describe('MANDATO_COBRO_ACTIVATED — default seguro (ADR-080 §5, Verificación 1)', () => {
  it('false en production sin env var; true solo con "true" explícito', async () => {
    expect(
      (await loadConfigWith({ NODE_ENV: 'production', MANDATO_COBRO_ACTIVATED: undefined }))
        .MANDATO_COBRO_ACTIVATED,
    ).toBe(false);
    expect(
      (await loadConfigWith({ NODE_ENV: 'production', MANDATO_COBRO_ACTIVATED: 'true' }))
        .MANDATO_COBRO_ACTIVATED,
    ).toBe(true);
    expect(
      (await loadConfigWith({ NODE_ENV: 'production', MANDATO_COBRO_ACTIVATED: 'false' }))
        .MANDATO_COBRO_ACTIVATED,
    ).toBe(false);
  });

  it('el tope del float es 0 por omisión: sin decisión del PO no hay caja propia (§6.3)', async () => {
    expect(
      (await loadConfigWith({ MANDATO_COBRO_FLOAT_MAXIMO_CLP: undefined }))
        .MANDATO_COBRO_FLOAT_MAXIMO_CLP,
    ).toBe(0);
    expect(
      (await loadConfigWith({ MANDATO_COBRO_FLOAT_MAXIMO_CLP: '' })).MANDATO_COBRO_FLOAT_MAXIMO_CLP,
    ).toBe(0);
    expect(
      (await loadConfigWith({ MANDATO_COBRO_FLOAT_MAXIMO_CLP: '50000000' }))
        .MANDATO_COBRO_FLOAT_MAXIMO_CLP,
    ).toBe(50_000_000);
  });
});

describe('CMF_API_KEY — clave de la API UF (ADR-079 §4)', () => {
  it('ausente, vacía o con el placeholder de Terraform → undefined (solo SII)', async () => {
    for (const valor of [undefined, '', 'ROTATE_ME_CMF_API_KEY_PLACEHOLDER']) {
      const config = await loadConfigWith({ CMF_API_KEY: valor });
      expect(config.CMF_API_KEY).toBeUndefined();
    }
  });

  it('valor real → se usa', async () => {
    const config = await loadConfigWith({ CMF_API_KEY: 'a1b2c3d4e5f6' });
    expect(config.CMF_API_KEY).toBe('a1b2c3d4e5f6');
  });
});

describe('EMAIL_OUTBOX_DIR — buzón en disco del E2E (frente 4, criterio 7)', () => {
  it('fuera de producción se lee tal cual', async () => {
    expect(
      (await loadConfigWith({ NODE_ENV: 'development', EMAIL_OUTBOX_DIR: '/tmp/buzon' }))
        .EMAIL_OUTBOX_DIR,
    ).toBe('/tmp/buzon');
  });

  it('en producción el esquema lo rechaza (el arranque no sigue)', async () => {
    await loadConfigWith({ NODE_ENV: 'development' });
    const { apiEnvSchema } = await import('../../src/config.js');
    const prod = { ...BASE_ENV, NODE_ENV: 'production' };
    // El entorno de prueba no trae todo lo que exige producción: se compara
    // con y sin la variable, y solo con ella aparece su error.
    const sin = apiEnvSchema.safeParse(prod);
    expect(JSON.stringify(sin.error?.issues ?? [])).not.toContain('EMAIL_OUTBOX_DIR');
    const con = apiEnvSchema.safeParse({ ...prod, EMAIL_OUTBOX_DIR: '/tmp/buzon' });
    expect(con.success).toBe(false);
    expect(JSON.stringify(con.error?.issues)).toContain('EMAIL_OUTBOX_DIR');
  });
});

describe('MFA_ADMIN_PLATAFORMA_OBLIGATORIO — default seguro (.specs/mfa-admin-plataforma SC8)', () => {
  it('false en production sin env var (se enciende tras enrolar a los admins)', async () => {
    const config = await loadConfigWith({
      NODE_ENV: 'production',
      MFA_ADMIN_PLATAFORMA_OBLIGATORIO: undefined,
    });
    expect(config.MFA_ADMIN_PLATAFORMA_OBLIGATORIO).toBe(false);
  });

  it('true SOLO con MFA_ADMIN_PLATAFORMA_OBLIGATORIO=true explícito', async () => {
    const config = await loadConfigWith({
      NODE_ENV: 'production',
      MFA_ADMIN_PLATAFORMA_OBLIGATORIO: 'true',
    });
    expect(config.MFA_ADMIN_PLATAFORMA_OBLIGATORIO).toBe(true);
  });

  it('el string "false" es false (anti-footgun z.coerce.boolean)', async () => {
    const config = await loadConfigWith({
      NODE_ENV: 'production',
      MFA_ADMIN_PLATAFORMA_OBLIGATORIO: 'false',
    });
    expect(config.MFA_ADMIN_PLATAFORMA_OBLIGATORIO).toBe(false);
  });
});
