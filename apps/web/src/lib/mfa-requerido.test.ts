import { describe, expect, it, vi } from 'vitest';
import { RUTA_ENROLAMIENTO_MFA, esMfaRequerido, llevarAEnrolamientoMfa } from './mfa-requerido.js';

/** `.specs/mfa-admin-plataforma` SC12 — qué respuesta del api lleva al enrolamiento. */

describe('esMfaRequerido', () => {
  it('403 mfa_requerido → true', () => {
    expect(esMfaRequerido(403, 'mfa_requerido')).toBe(true);
  });

  it.each([
    [403, 'forbidden_platform_admin'],
    [403, undefined],
    [401, 'mfa_requerido'],
    [500, 'mfa_requerido'],
  ])('%s %s → false', (status, code) => {
    expect(esMfaRequerido(status, code)).toBe(false);
  });
});

describe('llevarAEnrolamientoMfa', () => {
  it('lleva a /app/perfil?mfa=requerido', () => {
    const asignar = vi.fn();
    llevarAEnrolamientoMfa({ asignar, rutaActual: '/app/admin/personal' });
    expect(RUTA_ENROLAMIENTO_MFA).toBe('/app/perfil?mfa=requerido');
    expect(asignar).toHaveBeenCalledWith('/app/perfil?mfa=requerido');
  });

  it('ya en /app/perfil no vuelve a navegar', () => {
    const asignar = vi.fn();
    llevarAEnrolamientoMfa({ asignar, rutaActual: '/app/perfil' });
    llevarAEnrolamientoMfa({ asignar, rutaActual: '/app/perfil/' });
    expect(asignar).not.toHaveBeenCalled();
  });
});
