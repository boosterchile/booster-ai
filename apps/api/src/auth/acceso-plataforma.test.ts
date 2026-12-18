import { describe, expect, it } from 'vitest';
import {
  accesoParaRespuesta,
  correoEnListaRespaldo,
  cuentaGestionadaPorBooster,
  cuentaTienePermiso,
  rolPersonalDe,
  tieneAccesoPlataforma,
} from './acceso-plataforma.js';

/**
 * `.specs/acceso-panel-plataforma/spec.md` — T1 (SC1, SC7).
 *
 * Una sola regla de acceso al panel: la cuenta marcada y activa, o el correo
 * de la lista de respaldo. La misma regla decide qué cuentas gestiona solo
 * Booster.
 */

const LISTA = ['dev@boosterchile.com', '  Respaldo@BoosterChile.com '];

describe('tieneAccesoPlataforma (SC1)', () => {
  it.each([
    { marca: true, estado: 'activo', email: 'ana@boosterchile.com', acceso: true },
    { marca: true, estado: 'suspendido', email: 'ana@boosterchile.com', acceso: false },
    { marca: true, estado: 'eliminado', email: 'ana@boosterchile.com', acceso: false },
    { marca: true, estado: 'pendiente_verificacion', email: 'ana@boosterchile.com', acceso: false },
    { marca: false, estado: 'activo', email: 'ana@boosterchile.com', acceso: false },
    { marca: false, estado: 'activo', email: 'dev@boosterchile.com', acceso: true },
    { marca: false, estado: 'pendiente_verificacion', email: 'DEV@boosterchile.com', acceso: true },
    { marca: true, estado: 'suspendido', email: 'dev@boosterchile.com', acceso: true },
  ] as const)(
    'marca=$marca estado=$estado correo=$email → $acceso',
    ({ marca, estado, email, acceso }) => {
      expect(tieneAccesoPlataforma({ isPlatformAdmin: marca, status: estado, email }, LISTA)).toBe(
        acceso,
      );
    },
  );

  it('compara la lista sin mayúsculas ni espacios', () => {
    expect(
      tieneAccesoPlataforma(
        { isPlatformAdmin: false, status: 'activo', email: 'respaldo@boosterchile.com' },
        LISTA,
      ),
    ).toBe(true);
  });

  it('sin correo y sin marca no hay acceso', () => {
    expect(
      tieneAccesoPlataforma({ isPlatformAdmin: false, status: 'activo', email: null }, LISTA),
    ).toBe(false);
    expect(
      tieneAccesoPlataforma({ isPlatformAdmin: false, status: 'activo', email: undefined }, LISTA),
    ).toBe(false);
  });

  it('una marca o un estado ausentes no dan acceso', () => {
    expect(tieneAccesoPlataforma({ email: 'ana@boosterchile.com' }, LISTA)).toBe(false);
    expect(
      tieneAccesoPlataforma({ isPlatformAdmin: true, email: 'ana@boosterchile.com' }, LISTA),
    ).toBe(false);
  });

  it('con la lista vacía decide solo la marca', () => {
    expect(
      tieneAccesoPlataforma(
        { isPlatformAdmin: true, status: 'activo', email: 'dev@boosterchile.com' },
        [],
      ),
    ).toBe(true);
    expect(
      tieneAccesoPlataforma(
        { isPlatformAdmin: false, status: 'activo', email: 'dev@boosterchile.com' },
        [],
      ),
    ).toBe(false);
  });
});

describe('correoEnListaRespaldo', () => {
  it('normaliza ambos lados y descarta entradas vacías', () => {
    expect(correoEnListaRespaldo(' Dev@BoosterChile.com ', LISTA)).toBe(true);
    expect(correoEnListaRespaldo('otra@boosterchile.com', LISTA)).toBe(false);
    expect(correoEnListaRespaldo('', ['', ' '])).toBe(false);
    expect(correoEnListaRespaldo(null, LISTA)).toBe(false);
  });
});

describe('cuentaGestionadaPorBooster (SC7)', () => {
  it('la cuenta marcada la gestiona Booster, aunque esté suspendida', () => {
    expect(
      cuentaGestionadaPorBooster({
        cuenta: { isPlatformAdmin: true, email: 'ana@boosterchile.com' },
        lista: LISTA,
      }),
    ).toBe(true);
  });

  it('la cuenta con un correo de la lista la gestiona Booster', () => {
    expect(
      cuentaGestionadaPorBooster({
        cuenta: { isPlatformAdmin: false, email: 'DEV@boosterchile.com' },
        lista: LISTA,
      }),
    ).toBe(true);
  });

  it('una cuenta de empresa con su correo de empresa la gestiona la empresa', () => {
    expect(
      cuentaGestionadaPorBooster({
        cuenta: { isPlatformAdmin: false, email: 'juan@empresa.cl' },
        lista: LISTA,
      }),
    ).toBe(false);
    expect(cuentaGestionadaPorBooster({ cuenta: null, lista: LISTA })).toBe(false);
  });
});

/**
 * `.specs/roles-personal-booster/spec.md`, criterios 2 y 12 (ADR-102). La
 * referencia es la regla escrita en D3 y D5: la lista de respaldo es siempre
 * administrador; la cuenta marcada y activa tiene su rol, u operaciones si no
 * tiene; cualquier otra no es del personal.
 */
describe('rolPersonalDe (roles-personal-booster, criterio 2)', () => {
  it.each([
    {
      caso: 'marcada y activa con rol administrador',
      cuenta: { isPlatformAdmin: true, status: 'activo', rolPersonalBooster: 'administrador' },
      rol: 'administrador',
    },
    {
      caso: 'marcada y activa con rol operaciones',
      cuenta: { isPlatformAdmin: true, status: 'activo', rolPersonalBooster: 'operaciones' },
      rol: 'operaciones',
    },
    {
      caso: 'marcada y activa sin rol (la marcó la revisión anterior)',
      cuenta: { isPlatformAdmin: true, status: 'activo', rolPersonalBooster: null },
      rol: 'operaciones',
    },
    {
      caso: 'marcada y activa, rol ausente',
      cuenta: { isPlatformAdmin: true, status: 'activo' },
      rol: 'operaciones',
    },
    {
      caso: 'marcada y suspendida con rol administrador',
      cuenta: { isPlatformAdmin: true, status: 'suspendido', rolPersonalBooster: 'administrador' },
      rol: null,
    },
    {
      caso: 'sin marca, con un rol guardado',
      cuenta: { isPlatformAdmin: false, status: 'activo', rolPersonalBooster: 'administrador' },
      rol: null,
    },
    {
      caso: 'sin marca y sin rol',
      cuenta: { isPlatformAdmin: false, status: 'activo', rolPersonalBooster: null },
      rol: null,
    },
  ] as const)('$caso → $rol', ({ cuenta, rol }) => {
    expect(rolPersonalDe({ ...cuenta, email: 'ana@boosterchile.com' }, LISTA)).toBe(rol);
  });

  it.each([
    { caso: 'sin marca', cuenta: { isPlatformAdmin: false, status: 'activo' } },
    {
      caso: 'marcada con rol operaciones',
      cuenta: { isPlatformAdmin: true, status: 'activo', rolPersonalBooster: 'operaciones' },
    },
    {
      caso: 'marcada y suspendida',
      cuenta: { isPlatformAdmin: true, status: 'suspendido', rolPersonalBooster: 'operaciones' },
    },
  ] as const)('correo de la lista de respaldo, $caso → administrador', ({ cuenta }) => {
    expect(rolPersonalDe({ ...cuenta, email: ' DEV@boosterchile.com' }, LISTA)).toBe(
      'administrador',
    );
  });

  it('un rol guardado que no existe no da permisos: cuenta como operaciones', () => {
    expect(
      rolPersonalDe(
        {
          isPlatformAdmin: true,
          status: 'activo',
          email: 'ana@boosterchile.com',
          rolPersonalBooster: 'superadmin',
        },
        LISTA,
      ),
    ).toBe('operaciones');
  });

  it('tieneAccesoPlataforma es «tiene un rol» para toda la tabla de marca, estado y lista', () => {
    for (const marca of [true, false, null, undefined]) {
      for (const estado of ['activo', 'suspendido', 'eliminado', 'pendiente_verificacion', null]) {
        for (const email of ['ana@boosterchile.com', 'dev@boosterchile.com', null]) {
          for (const rol of ['administrador', 'operaciones', null]) {
            const cuenta = {
              isPlatformAdmin: marca,
              status: estado,
              email,
              rolPersonalBooster: rol,
            };
            const esperado = (marca === true && estado === 'activo') || email === LISTA[0];
            expect(tieneAccesoPlataforma(cuenta, LISTA)).toBe(esperado);
            expect(rolPersonalDe(cuenta, LISTA) !== null).toBe(esperado);
          }
        }
      }
    }
  });
});

describe('cuentaTienePermiso', () => {
  const admin = { isPlatformAdmin: true, status: 'activo', rolPersonalBooster: 'administrador' };
  const operaciones = {
    isPlatformAdmin: true,
    status: 'activo',
    rolPersonalBooster: 'operaciones',
  };

  it('un administrador tiene los dos permisos; operaciones, ninguno', () => {
    for (const permiso of ['gestionar_personal', 'descargar_informe_recorrido'] as const) {
      expect(cuentaTienePermiso({ ...admin, email: 'a@boosterchile.com' }, LISTA, permiso)).toBe(
        true,
      );
      expect(
        cuentaTienePermiso({ ...operaciones, email: 'o@boosterchile.com' }, LISTA, permiso),
      ).toBe(false);
    }
  });

  it('quien no es del personal no tiene permisos, aunque guarde un rol', () => {
    expect(
      cuentaTienePermiso(
        { ...admin, isPlatformAdmin: false, email: 'x@empresa.cl' },
        LISTA,
        'descargar_informe_recorrido',
      ),
    ).toBe(false);
    expect(
      cuentaTienePermiso(
        { ...admin, status: 'suspendido', email: 'x@boosterchile.com' },
        LISTA,
        'descargar_informe_recorrido',
      ),
    ).toBe(false);
  });

  it('un correo de la lista de respaldo tiene todos los permisos', () => {
    expect(
      cuentaTienePermiso(
        { ...operaciones, email: 'dev@boosterchile.com' },
        LISTA,
        'gestionar_personal',
      ),
    ).toBe(true);
  });
});

describe('accesoParaRespuesta (campos de `user` en GET /me)', () => {
  it('entrega is_platform_admin y rol_personal_booster con la misma regla', () => {
    expect(
      accesoParaRespuesta(
        {
          isPlatformAdmin: true,
          status: 'activo',
          email: 'ana@boosterchile.com',
          rolPersonalBooster: 'administrador',
        },
        LISTA,
      ),
    ).toEqual({ is_platform_admin: true, rol_personal_booster: 'administrador' });
    expect(
      accesoParaRespuesta(
        { isPlatformAdmin: true, status: 'activo', email: 'ana@boosterchile.com' },
        LISTA,
      ),
    ).toEqual({ is_platform_admin: true, rol_personal_booster: 'operaciones' });
    expect(
      accesoParaRespuesta(
        { isPlatformAdmin: false, status: 'activo', email: 'juan@empresa.cl' },
        LISTA,
      ),
    ).toEqual({ is_platform_admin: false, rol_personal_booster: null });
  });
});
