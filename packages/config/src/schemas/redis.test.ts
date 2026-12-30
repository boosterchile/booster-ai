import { describe, expect, it } from 'vitest';
import { almacenEfimeroEnvSchema, redisEnvSchema, resolverAlmacenEfimero } from './redis.js';

describe('redisEnvSchema', () => {
  it('parsea minimal válido y aplica defaults (port=6379, TLS=false)', () => {
    const env = redisEnvSchema.parse({ REDIS_HOST: 'localhost' });
    expect(env.REDIS_HOST).toBe('localhost');
    expect(env.REDIS_PORT).toBe(6379);
    expect(env.REDIS_TLS).toBe(false);
    expect(env.REDIS_PASSWORD).toBeUndefined();
  });

  it('coerce REDIS_PORT desde string', () => {
    const env = redisEnvSchema.parse({ REDIS_HOST: 'h', REDIS_PORT: '6380' });
    expect(env.REDIS_PORT).toBe(6380);
  });

  it('REDIS_TLS="true" → true (booleanFlag)', () => {
    const env = redisEnvSchema.parse({ REDIS_HOST: 'h', REDIS_TLS: 'true' });
    expect(env.REDIS_TLS).toBe(true);
  });

  it('REDIS_TLS="false" → false (el footgun de z.coerce.boolean lo volvía true)', () => {
    const env = redisEnvSchema.parse({ REDIS_HOST: 'h', REDIS_TLS: 'false' });
    expect(env.REDIS_TLS).toBe(false);
  });

  it('REDIS_TLS="0" → false', () => {
    const env = redisEnvSchema.parse({ REDIS_HOST: 'h', REDIS_TLS: '0' });
    expect(env.REDIS_TLS).toBe(false);
  });

  it('acepta REDIS_PASSWORD opcional', () => {
    const env = redisEnvSchema.parse({ REDIS_HOST: 'h', REDIS_PASSWORD: 'shh' });
    expect(env.REDIS_PASSWORD).toBe('shh');
  });

  it('rechaza REDIS_HOST vacío', () => {
    expect(() => redisEnvSchema.parse({ REDIS_HOST: '' })).toThrow();
  });

  it('rechaza REDIS_PORT no-positivo', () => {
    expect(() => redisEnvSchema.parse({ REDIS_HOST: 'h', REDIS_PORT: '0' })).toThrow();
  });
});

describe('almacén efímero (retiro de Memorystore)', () => {
  it('REDIS_HOST es opcional', () => {
    const env = redisEnvSchema.parse({});
    expect(env.REDIS_HOST).toBeUndefined();
  });

  it('ALMACEN_EFIMERO acepta redis y postgres, y nada más', () => {
    expect(almacenEfimeroEnvSchema.parse({ ALMACEN_EFIMERO: 'postgres' }).ALMACEN_EFIMERO).toBe(
      'postgres',
    );
    expect(almacenEfimeroEnvSchema.parse({}).ALMACEN_EFIMERO).toBeUndefined();
    expect(() => almacenEfimeroEnvSchema.parse({ ALMACEN_EFIMERO: 'memoria' })).toThrow();
  });

  it('sin valor: redis si hay REDIS_HOST, postgres si no', () => {
    expect(resolverAlmacenEfimero({ REDIS_HOST: 'h' })).toBe('redis');
    expect(resolverAlmacenEfimero({})).toBe('postgres');
  });

  it('el valor explícito manda', () => {
    expect(resolverAlmacenEfimero({ ALMACEN_EFIMERO: 'postgres', REDIS_HOST: 'h' })).toBe(
      'postgres',
    );
    expect(resolverAlmacenEfimero({ ALMACEN_EFIMERO: 'redis', REDIS_HOST: 'h' })).toBe('redis');
  });

  it('redis sin REDIS_HOST no arranca', () => {
    expect(() => resolverAlmacenEfimero({ ALMACEN_EFIMERO: 'redis' })).toThrow(/REDIS_HOST/);
  });
});
