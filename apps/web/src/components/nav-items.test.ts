import { describe, expect, it } from 'vitest';
import type { MeResponse } from '../hooks/use-me.js';
import { grupoActivo, itemActivo, navGroupsForMe, navSectionsForMe } from './nav-items.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;
type Role = MeOnboarded['memberships'][number]['role'];

function buildMe(opts: {
  role?: Role;
  transportista?: boolean;
  generador?: boolean;
  stakeholder?: boolean;
  /** Ficha propia: usuario_id de la sesión y el mismo RUT. */
  fichaPropia?: boolean;
  /** Señal vieja de #814, solo por usuario_id, sin comprobar el RUT. */
  tieneFichaConductor?: boolean;
  /** servicios-por-empresa: `false` = empresa sin ofertas de carga. */
  recibeOfertasCarga?: boolean;
}): MeOnboarded {
  const membership = opts.stakeholder
    ? {
        id: 'm-1',
        role: 'stakeholder_sostenibilidad' as const,
        status: 'activa' as const,
        joined_at: null,
        empresa: null,
      }
    : {
        id: 'm-1',
        role: (opts.role ?? 'dueno') as Role,
        status: 'activa' as const,
        joined_at: null,
        empresa: {
          id: 'e-1',
          legal_name: 'ACME',
          rut: '1-9',
          is_generador_carga: opts.generador ?? false,
          is_transportista: opts.transportista ?? false,
          ...(opts.recibeOfertasCarga === undefined
            ? {}
            : { recibe_ofertas_carga: opts.recibeOfertasCarga }),
          status: 'activa' as const,
        },
      };
  return {
    needs_onboarding: false,
    user: { id: 'u', email: 'a@b.cl', full_name: 'X', is_platform_admin: false, status: 'activo' },
    memberships: [membership],
    active_membership: membership,
    ...(opts.fichaPropia === undefined ? {} : { ficha_conductor_mismo_rut: opts.fichaPropia }),
    ...(opts.tieneFichaConductor === undefined
      ? {}
      : { tiene_ficha_conductor: opts.tieneFichaConductor }),
  } as MeOnboarded;
}

function labels(sections: ReturnType<typeof navSectionsForMe>): string[] {
  return sections.flatMap((s) => s.items.map((i) => i.label));
}

describe('navSectionsForMe', () => {
  it('generador → Inicio + Empresa + Crear carga/Mis cargas/Sucursales/Certificados', () => {
    const l = labels(navSectionsForMe(buildMe({ generador: true })));
    expect(l).toEqual([
      'Inicio',
      'Empresa',
      'Crear carga',
      'Mis cargas',
      'Sucursales',
      'Certificados',
    ]);
  });

  it('el dueño ve «Mi viaje» solo si la ficha es suya (usuario_id y RUT)', () => {
    const propia = labels(
      navSectionsForMe(buildMe({ transportista: true, role: 'dueno', fichaPropia: true })),
    );
    expect(propia).toContain('Mi viaje');

    const deOtro = labels(
      navSectionsForMe(
        buildMe({
          transportista: true,
          role: 'dueno',
          fichaPropia: false,
          tieneFichaConductor: true,
        }),
      ),
    );
    expect(deOtro).not.toContain('Mi viaje');
  });

  it('transportista dueño → Inicio + transporte + Dispositivos; Zonas vive en Empresa', () => {
    const l = labels(navSectionsForMe(buildMe({ transportista: true, role: 'dueno' })));
    expect(l).toContain('Ofertas');
    expect(l).toContain('Liquidaciones');
    expect(l).not.toContain('Zonas de matching');
    expect(l).toContain('Dispositivos'); // admin
    expect(l).toContain('Trayectos');
    expect(l).toContain('Booster Fleet');
    expect(l.indexOf('Booster Fleet')).toBeLessThan(l.indexOf('Seguimiento de flota'));
    expect(l).not.toContain('Mis cargas'); // no es generador
  });

  it('empresa solo de flota, dueño → menú de Booster Fleet, sin nada del marketplace', () => {
    const me = buildMe({ transportista: true, role: 'dueno', recibeOfertasCarga: false });
    const secciones = navSectionsForMe(me, { rutas: true });
    expect(secciones.map((s) => s.heading)).toEqual([undefined, 'Flota', 'Viajes propios']);
    expect(secciones.map((s) => s.items.map((i) => i.label))).toEqual([
      ['Panel de flota', 'Empresa'],
      [
        'Seguimiento de flota',
        'Trayectos',
        'Vehículos',
        'Conductores',
        'Cumplimiento',
        'Dispositivos',
      ],
      ['Servicios', 'Rutas'],
    ]);
    expect(secciones[0]?.items[0]?.to).toBe('/app/booster-fleet');
    const l = labels(secciones);
    for (const oculto of ['Inicio', 'Ofertas', 'Cobra hoy', 'Liquidaciones', 'Zonas de matching']) {
      expect(l).not.toContain(oculto);
    }
  });

  it('empresa solo de flota, despachador → Inicio y la flota, sin lo de dueño y admin', () => {
    const me = buildMe({ transportista: true, role: 'despachador', recibeOfertasCarga: false });
    expect(navSectionsForMe(me).map((s) => s.items.map((i) => i.label))).toEqual([
      ['Inicio', 'Empresa'],
      ['Seguimiento de flota', 'Vehículos', 'Conductores', 'Cumplimiento'],
      ['Servicios'],
    ]);
  });

  it('empresa solo de flota: el dueño con ficha propia conserva «Mi viaje» y el conductor solo ve su viaje', () => {
    const dueno = buildMe({
      transportista: true,
      role: 'dueno',
      recibeOfertasCarga: false,
      fichaPropia: true,
    });
    expect(labels(navSectionsForMe(dueno))).toContain('Mi viaje');
    const conductor = buildMe({
      transportista: true,
      role: 'conductor',
      recibeOfertasCarga: false,
    });
    expect(labels(navSectionsForMe(conductor))).toEqual(['Mi viaje']);
  });

  it('empresa con los dos roles y sin ofertas de carga sigue en la interfaz de Booster', () => {
    const me = buildMe({
      transportista: true,
      generador: true,
      role: 'dueno',
      recibeOfertasCarga: false,
    });
    const secciones = navSectionsForMe(me);
    expect(secciones.map((s) => s.heading)).toEqual([undefined, 'Transporte', 'Generador']);
    expect(labels(secciones)).not.toContain('Ofertas');
  });

  it('con la bandera en true o ausente el menú del transportista no cambia', () => {
    const sinDato = labels(navSectionsForMe(buildMe({ transportista: true, role: 'dueno' })));
    const encendida = labels(
      navSectionsForMe(buildMe({ transportista: true, role: 'dueno', recibeOfertasCarga: true })),
    );
    expect(encendida).toEqual(sinDato);
    expect(sinDato).toEqual(expect.arrayContaining(['Ofertas', 'Cobra hoy', 'Liquidaciones']));
  });

  // El despachador no tenía dónde ver las cargas que ya aceptó: la pantalla
  // que asigna conductor solo se alcanzaba desde Cobra Hoy y Liquidaciones.
  // En prod eso dejó 0 asignaciones con conductor (medido 2026-08-03).
  it('transportista → "Servicios" está en el menú, justo después de Ofertas', () => {
    const l = labels(navSectionsForMe(buildMe({ transportista: true, role: 'despachador' })));
    expect(l).toContain('Servicios');
    expect(l.indexOf('Servicios')).toBe(l.indexOf('Ofertas') + 1);
  });

  it('generador puro NO ve Servicios (no despacha nada)', () => {
    const l = labels(navSectionsForMe(buildMe({ generador: true })));
    expect(l).not.toContain('Servicios');
  });

  // frente5-fusion-pantallas §4: Empresa es una pantalla para todo operador;
  // quien no administra la ve en solo lectura.
  it('todo operador ve Empresa', () => {
    for (const role of ['dueno', 'admin', 'despachador', 'visualizador'] as const) {
      expect(labels(navSectionsForMe(buildMe({ generador: true, role }))), role).toContain(
        'Empresa',
      );
    }
  });

  it('transportista NO admin (despachador) → sin Dispositivos ni Zonas de matching', () => {
    const l = labels(navSectionsForMe(buildMe({ transportista: true, role: 'despachador' })));
    expect(l).toContain('Ofertas');
    expect(l).not.toContain('Dispositivos');
    expect(l).not.toContain('Trayectos');
    expect(l).not.toContain('Booster Fleet');
    expect(l).not.toContain('Zonas de matching');
  });

  it('empresa dual (transportista + generador) → ambas secciones', () => {
    const sections = navSectionsForMe(buildMe({ transportista: true, generador: true }));
    const l = labels(sections);
    expect(l).toContain('Ofertas');
    expect(l).toContain('Mis cargas');
    expect(sections.some((s) => s.heading === 'Transporte')).toBe(true);
    expect(sections.some((s) => s.heading === 'Generador')).toBe(true);
  });

  // equipo-generador SC1: la gente de la empresa no depende del rol de la
  // empresa. Desde frente5-fusion-pantallas Equipo es una sección de Empresa.
  it.each([
    ['generador puro', { generador: true }],
    ['transportista', { transportista: true }],
    ['empresa dual', { transportista: true, generador: true }],
  ] as const)('%s llega a Equipo por «Empresa», una sola entrada', (_caso, flags) => {
    for (const role of ['dueno', 'admin', 'despachador', 'visualizador'] as const) {
      const sections = navSectionsForMe(buildMe({ ...flags, role }));
      const l = labels(sections);
      expect(l, role).not.toContain('Equipo');
      expect(
        l.filter((x) => x === 'Empresa'),
        role,
      ).toHaveLength(1);
    }
  });

  it('stakeholder → solo Inicio + Zonas', () => {
    const l = labels(navSectionsForMe(buildMe({ stakeholder: true })));
    expect(l).toEqual(['Inicio', 'Zonas']);
  });

  it('«Rutas» aparece después de Servicios solo con la API de rutas encendida', () => {
    const me = buildMe({ transportista: true, role: 'despachador' });
    expect(labels(navSectionsForMe(me))).not.toContain('Rutas');
    const con = labels(navSectionsForMe(me, { rutas: true }));
    expect(con.slice(con.indexOf('Servicios'), con.indexOf('Servicios') + 2)).toEqual([
      'Servicios',
      'Rutas',
    ]);
    // Una empresa que solo genera carga no la ve aunque esté encendida.
    expect(labels(navSectionsForMe(buildMe({ generador: true }), { rutas: true }))).not.toContain(
      'Rutas',
    );
  });
});

/** Grupos y sus pantallas, legibles. */
function grupos(me: MeOnboarded, rutas = false): Record<string, string[]> {
  return Object.fromEntries(
    navGroupsForMe(me, { rutas }).map((g) => [g.label, g.items.map((i) => i.label)]),
  );
}

describe('navGroupsForMe (frente 8, menú superior)', () => {
  it('transportista con servicio completo, admin: Inicio · Flota · Viajes · Ofertas · Empresa', () => {
    const me = buildMe({ transportista: true, role: 'admin' });
    expect(Object.keys(grupos(me))).toEqual(['Inicio', 'Flota', 'Viajes', 'Ofertas', 'Empresa']);
    expect(grupos(me, true)).toEqual({
      Inicio: ['Inicio'],
      Flota: ['Flota'],
      Viajes: ['Viajes'],
      Ofertas: ['Ofertas'],
      Empresa: ['Empresa'],
    });
  });

  it('Booster Fleet solo: Inicio · Flota · Viajes propios · Empresa, sin Ofertas ni cargas', () => {
    const me = buildMe({ transportista: true, role: 'dueno', recibeOfertasCarga: false });
    const g = grupos(me);
    expect(Object.keys(g)).toEqual(['Inicio', 'Flota', 'Viajes propios', 'Empresa']);
    expect(g.Inicio).toEqual(['Panel de flota']);
    expect(navGroupsForMe(me)[0]?.items[0]?.to).toBe('/app/booster-fleet');
  });

  it('generadora: Inicio · Mis cargas · Huella y certificados · Empresa', () => {
    const g = grupos(buildMe({ generador: true }));
    expect(g).toEqual({
      Inicio: ['Inicio'],
      'Mis cargas': ['Crear carga', 'Mis cargas', 'Sucursales'],
      'Huella y certificados': ['Certificados'],
      Empresa: ['Empresa'],
    });
  });

  it('transportista y generadora: Empresa al final', () => {
    const g = grupos(buildMe({ transportista: true, generador: true }));
    expect(Object.keys(g)).toEqual([
      'Inicio',
      'Flota',
      'Viajes',
      'Ofertas',
      'Mis cargas',
      'Huella y certificados',
      'Empresa',
    ]);
  });

  it('stakeholder: Inicio · Zonas', () => {
    expect(grupos(buildMe({ stakeholder: true }))).toEqual({
      Inicio: ['Inicio'],
      Zonas: ['Zonas'],
    });
  });

  it('conductor empleado: solo Mi viaje', () => {
    expect(grupos(buildMe({ transportista: true, role: 'conductor' }))).toEqual({
      'Mi viaje': ['Mi viaje'],
    });
  });

  it.each([
    ['dueno', true, true],
    ['admin', true, false],
    ['despachador', true, false],
    ['visualizador', false, true],
    ['dueno', false, false],
  ] as const)('no abre ni cierra accesos (%s, transportista=%s, generador=%s)', (role, t, g) => {
    for (const rutas of [false, true]) {
      const me = buildMe({ role, transportista: t, generador: g });
      // Viajes es una sola pantalla (frente5-fusion-pantallas §3): sus
      // pantallas de antes quedan dentro de `/app/viajes`, no en el menú.
      const DE_VIAJES = [
        '/app/servicios',
        '/app/rutas',
        '/app/cobra-hoy/historial',
        '/app/liquidaciones',
      ];
      const catalogo = navSectionsForMe(me, { rutas }).flatMap((s) => s.items.map((i) => i.to));
      // Flota también (§1). `/app/booster-fleet` es de Flota salvo cuando es
      // el Inicio de Booster Fleet solo, que aquí no se prueba.
      const DE_FLOTA = [
        '/app/booster-fleet',
        '/app/flota',
        '/app/trayectos',
        '/app/vehiculos',
        '/app/conductores',
        '/app/cumplimiento',
        '/app/admin/dispositivos',
      ];
      const fusionadas = [...DE_VIAJES, ...DE_FLOTA];
      const antes = [
        ...catalogo.filter((to) => !fusionadas.includes(to)),
        ...(catalogo.some((to) => DE_VIAJES.includes(to)) ? ['/app/viajes'] : []),
        ...(catalogo.some((to) => DE_FLOTA.includes(to)) ? ['/app/flota'] : []),
      ].sort();
      const despues = navGroupsForMe(me, { rutas })
        .flatMap((x) => x.items.map((i) => i.to))
        .sort();
      expect(despues).toEqual(antes);
    }
  });

  it('la pantalla activa es la de prefijo más largo, y su grupo el activo', () => {
    const groups = navGroupsForMe(buildMe({ transportista: true, generador: true, role: 'dueno' }));
    expect(itemActivo(groups, '/app/cargas/nueva')?.label).toBe('Crear carga');
    expect(itemActivo(groups, '/app/cargas/c-1')?.label).toBe('Mis cargas');
    // Las pantallas de antes de Viajes marcan la entrada Viajes.
    for (const ruta of ['/app/cobra-hoy/c-9', '/app/rutas', '/app/servicios', '/app/viajes']) {
      expect(itemActivo(groups, ruta)?.label, ruta).toBe('Viajes');
    }
    expect(grupoActivo(groups, '/app/viajes-propios/nuevo')?.label).toBe('Viajes');
    expect(grupoActivo(groups, '/app/vehiculos/v-1')?.label).toBe('Flota');
    expect(grupoActivo(groups, '/app')?.label).toBe('Inicio');
    expect(grupoActivo(groups, '/app/perfil')).toBeNull();
  });
});
