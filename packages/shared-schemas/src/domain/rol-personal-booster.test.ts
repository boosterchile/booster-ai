import { describe, expect, it } from 'vitest';
import {
  ROL_PERSONAL_BOOSTER_SIN_ROL,
  permisoPersonalBoosterSchema,
  rolPersonalBoosterSchema,
  rolTienePermiso,
} from './rol-personal-booster.js';

/**
 * `.specs/roles-personal-booster/spec.md`, criterio 1. La referencia es la
 * tabla de la decisión D1 (ADR-102), copiada acá a mano: no se lee del módulo.
 */
const TABLA_D1 = [
  { rol: 'administrador', permiso: 'gestionar_personal', tiene: true },
  { rol: 'administrador', permiso: 'descargar_informe_recorrido', tiene: true },
  { rol: 'operaciones', permiso: 'gestionar_personal', tiene: false },
  { rol: 'operaciones', permiso: 'descargar_informe_recorrido', tiene: false },
] as const;

describe('rolTienePermiso (D1)', () => {
  it.each(TABLA_D1)('$rol y $permiso → $tiene', ({ rol, permiso, tiene }) => {
    expect(rolTienePermiso(rol, permiso)).toBe(tiene);
  });

  it('la tabla de D1 cubre todos los roles y todos los permisos del módulo', () => {
    const pares = TABLA_D1.map((f) => `${f.rol}|${f.permiso}`).sort();
    const delModulo = rolPersonalBoosterSchema.options
      .flatMap((rol) => permisoPersonalBoosterSchema.options.map((p) => `${rol}|${p}`))
      .sort();
    expect(delModulo).toEqual(pares);
  });
});

describe('schemas del rol y del permiso', () => {
  it('aceptan solo los roles de D1', () => {
    expect(rolPersonalBoosterSchema.options).toEqual(['administrador', 'operaciones']);
    expect(rolPersonalBoosterSchema.safeParse('consulta').success).toBe(false);
    expect(rolPersonalBoosterSchema.safeParse('Administrador').success).toBe(false);
    expect(rolPersonalBoosterSchema.safeParse(null).success).toBe(false);
  });

  it('aceptan solo los permisos de D1', () => {
    expect(permisoPersonalBoosterSchema.options).toEqual([
      'gestionar_personal',
      'descargar_informe_recorrido',
    ]);
    expect(permisoPersonalBoosterSchema.safeParse('entrar_como_usuario').success).toBe(false);
    expect(permisoPersonalBoosterSchema.safeParse('').success).toBe(false);
  });

  it('el rol de una cuenta marcada sin rol, y de un alta sin rol, es el de menos permisos (D3)', () => {
    expect(ROL_PERSONAL_BOOSTER_SIN_ROL).toBe('operaciones');
  });
});
