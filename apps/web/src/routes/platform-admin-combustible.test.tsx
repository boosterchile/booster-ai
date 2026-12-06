import type { AnalisisCombustible } from '@booster-ai/shared-schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api-client.js';

/**
 * `.specs/desviacion-combustible-confiable` (plan 3b) —
 * `/app/platform-admin/combustible`: el análisis de combustible de cada camión,
 * con lo que el cliente no ve.
 */
vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: { kind: 'unmanaged' }) => ReactNode }) => (
    <>{children({ kind: 'unmanaged' })}</>
  ),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...rest }: { children: ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('../hooks/use-auth.js', () => ({ signOutUser: vi.fn(async () => undefined) }));
vi.mock('../hooks/use-me.js', () => ({ useMe: () => ({ data: undefined }) }));

const { PlatformAdminCombustibleRoute } = await import('./platform-admin-combustible.js');

function analisis(extra: Partial<AnalisisCombustible> = {}): AnalisisCombustible {
  return {
    version_metodo: 1,
    calculado_en: '2026-11-29T17:19:17.000Z',
    desde: '2026-10-30T17:19:17.000Z',
    hasta: '2026-11-29T17:19:17.000Z',
    puntos: 127958,
    fuente_combustible_can: '83',
    fuente_detectada: {
      fuente: 'contador_y_nivel',
      lecturas_recientes: 500,
      en_movimiento: true,
      dejo_de_enviar_en: null,
      contador: {
        detectado: true,
        porcentaje_recientes: 100,
        ultima_lectura_en: '2026-11-29T17:18:00.000Z',
        avance_l: 4559,
      },
      nivel: {
        detectado: true,
        porcentaje_recientes: 99.7,
        ultima_lectura_en: '2026-11-29T17:18:00.000Z',
        valores_distintos: 99,
      },
    },
    nivel_actual: { pct: 64, leido_en: '2026-11-29T17:18:00.000Z' },
    calibracion: {
      litros_por_punto: 5.28,
      origen: 'camion',
      ciclos: 13,
      capacidad_implicita_l: 528,
      capacidad_declarada_l: 560,
      revisar_capacidad: false,
      ruido_puntos: 1.5,
      sigma_puntos: 2.3,
    },
    tiene_contador_motor: true,
    desviaciones: [
      {
        desde: '2026-11-04T16:02:00.000Z',
        hasta: '2026-11-04T16:40:00.000Z',
        lat: -29.4873,
        lng: -71.2194,
        baja_puntos: 17,
        nivel_antes_pct: 60,
        nivel_despues_pct: 39,
        motor_l: 97,
        faltante_l: 13.2,
        tolerancia_l: 10.6,
        estado: 'descartada',
        motivo: 'balance_cuadra',
      },
      {
        desde: '2026-11-12T15:52:00.000Z',
        hasta: '2026-11-12T16:20:00.000Z',
        lat: -29.4875,
        lng: -71.2196,
        baja_puntos: 8,
        nivel_antes_pct: null,
        nivel_despues_pct: null,
        motor_l: null,
        faltante_l: null,
        tolerancia_l: null,
        estado: 'sin_confirmar',
        motivo: 'carga_cercana',
      },
    ],
    balance_detenciones: {
      detenciones: 158,
      neto_puntos: 26.5,
      neto_l: 139.9,
      piso_l: 407.8,
      supera: false,
      estado: 'descartada',
    },
    balance_mes: null,
    consumo_nivel: {
      tramos: 17,
      cargas: 18,
      km: 8596,
      litros: 3926,
      litros_por_100_km: 45.7,
      motor_l: 3646,
    },
    resumen: {
      km: 0,
      dias_con_reporte: 0,
      dias_con_lectura: 0,
      detenciones_detectadas: 0,
      detenciones_evaluadas: 0,
      umbral_puntos: 5,
      baja_nivel_puntos: 0,
      baja_nivel_km: 0,
      tramos_sin_dato: [],
    },
    movimientos: [],
    serie_nivel: { desde: null, paso_min: 30, valores: [] },
    lugares: [],
    cargas: [],
    ...extra,
  };
}

const fila = (extra: Record<string, unknown> = {}) => ({
  vehiculo_id: '22222222-2222-4222-8222-222222222222',
  patente: 'KFKW23',
  empresa: { id: '11111111-1111-4111-8111-111111111111', nombre: 'Transportes Uno' },
  fuente_combustible_can: '83',
  analisis: analisis(),
  ...extra,
});

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('PlatformAdminCombustibleRoute', () => {
  it('lista cada camión con su calibración, sus bajas y lo mínimo que puede ver', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ vehiculos: [fila()] });
    wrap(<PlatformAdminCombustibleRoute />);
    const filaDom = within(await screen.findByTestId('combustible-KFKW23'));
    expect(get).toHaveBeenCalledWith('/admin/plataforma/combustible');
    expect(filaDom.getByText('Transportes Uno')).toBeInTheDocument();
    expect(filaDom.getByTestId('detectada-KFKW23')).toHaveTextContent('Envía contador y nivel');
    expect(filaDom.getByText('5,28 L por punto')).toBeInTheDocument();
    expect(filaDom.getByText('medido en 13 ciclos')).toBeInTheDocument();
    expect(filaDom.getByText('0 confirmadas · 1 sin confirmar · 1 descartada')).toBeInTheDocument();
    expect(filaDom.getByText('408 L')).toBeInTheDocument();
    expect(filaDom.getByText('Sin cargas registradas')).toBeInTheDocument();
    expect(filaDom.getByText('29 nov, 14:19')).toBeInTheDocument();
  });

  it('al abrir un camión muestra cada baja con su fecha, lugar, litros y motivo', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ vehiculos: [fila()] });
    const user = userEvent.setup();
    wrap(<PlatformAdminCombustibleRoute />);
    await user.click(await screen.findByRole('button', { name: 'Ver el detalle de KFKW23' }));
    const detalle = within(screen.getByTestId('detalle-KFKW23'));
    expect(detalle.getByText('4 nov, 13:02')).toBeInTheDocument();
    expect(detalle.getByText('-29.4873, -71.2194')).toBeInTheDocument();
    expect(detalle.getByText('Descartada: el motor explica la baja')).toBeInTheDocument();
    expect(detalle.getByText('13,2 L (± 10,6 L)')).toBeInTheDocument();
    expect(detalle.getByText('Sin confirmar: hay una carga cerca')).toBeInTheDocument();
    expect(detalle.getByText(/158 detenciones/)).toBeInTheDocument();
    expect(detalle.getByText(/139,9 L/)).toBeInTheDocument();
  });

  it('el detalle dice lo que envía el equipo y por qué', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ vehiculos: [fila()] });
    const user = userEvent.setup();
    wrap(<PlatformAdminCombustibleRoute />);
    await user.click(await screen.findByRole('button', { name: 'Ver el detalle de KFKW23' }));
    const envia = within(screen.getByTestId('lo-que-envia'));
    expect(
      envia.getByText('Lo que envía el equipo en sus últimas 500 lecturas en movimiento'),
    ).toBeInTheDocument();
    expect(envia.getByText('Contador del motor (IO 83): sí')).toBeInTheDocument();
    expect(envia.getByText('Nivel en porcentaje (IO 89): sí')).toBeInTheDocument();
    expect(screen.getByTestId('lo-que-envia')).toHaveTextContent('avanzó 4.559 L en 30 días');
    expect(screen.getByTestId('lo-que-envia')).toHaveTextContent(
      '99,7 % de esas lecturas · 99 valores distintos en 30 días',
    );
  });

  it('un camión en sin sensor que no envía combustible lo muestra así', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      vehiculos: [
        fila({
          patente: 'FHJS10',
          fuente_combustible_can: 'sin_sensor',
          analisis: analisis({
            fuente_combustible_can: 'sin_sensor',
            fuente_detectada: {
              fuente: 'ninguna',
              lecturas_recientes: 500,
              en_movimiento: true,
              dejo_de_enviar_en: null,
              contador: {
                detectado: false,
                porcentaje_recientes: 0,
                ultima_lectura_en: null,
                avance_l: null,
              },
              nivel: {
                detectado: false,
                porcentaje_recientes: 0,
                ultima_lectura_en: null,
                valores_distintos: 0,
              },
            },
          }),
        }),
      ],
    });
    const user = userEvent.setup();
    wrap(<PlatformAdminCombustibleRoute />);
    const filaDom = within(await screen.findByTestId('combustible-FHJS10'));
    // La etiqueta configurada ya no se muestra (D2): solo lo que envía el equipo.
    expect(filaDom.queryByText(/Configurado/)).toBeNull();
    expect(filaDom.getByTestId('detectada-FHJS10')).toHaveTextContent('No envía combustible');
    await user.click(screen.getByRole('button', { name: 'Ver el detalle de FHJS10' }));
    expect(screen.getByTestId('lo-que-envia')).toHaveTextContent(
      'Contador del motor (IO 83): no · 0 % de esas lecturas · sin lecturas',
    );
  });

  it('dice de dónde salió la calibración cuando viene de las cargas registradas', async () => {
    const porCargas = analisis();
    porCargas.calibracion = {
      ...porCargas.calibracion,
      litros_por_punto: 6.02,
      origen: 'cargas',
      ciclos: 4,
      capacidad_implicita_l: 602,
      capacidad_declarada_l: 760,
      revisar_capacidad: true,
    };
    vi.spyOn(api, 'get').mockResolvedValue({
      vehiculos: [fila({ patente: 'JLKT54', analisis: porCargas })],
    });
    wrap(<PlatformAdminCombustibleRoute />);
    const filaDom = within(await screen.findByTestId('combustible-JLKT54'));
    expect(filaDom.getByText('6,02 L por punto')).toBeInTheDocument();
    expect(filaDom.getByText('medido con 4 cargas registradas')).toBeInTheDocument();
    expect(
      filaDom.getByText('Revisar capacidad: declarada 760 L, los datos dan 602 L'),
    ).toBeInTheDocument();
  });

  it('el detalle compara el consumo por nivel con el del contador en los mismos tramos', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ vehiculos: [fila()] });
    const user = userEvent.setup();
    wrap(<PlatformAdminCombustibleRoute />);
    await user.click(await screen.findByRole('button', { name: 'Ver el detalle de KFKW23' }));
    const detalle = within(screen.getByTestId('detalle-KFKW23'));
    expect(
      detalle.getByText(
        'Por nivel: 3.926,0 L en 8.596 km, 45,7 L/100 km (17 tramos entre 18 cargas). Contador en los mismos tramos: 3.646,0 L; el nivel da +8 %.',
      ),
    ).toBeInTheDocument();
  });

  it('sin contador, el consumo por nivel se muestra sin comparación; sin consumo, lo dice', async () => {
    const sinContador = analisis();
    sinContador.consumo_nivel = {
      tramos: 4,
      cargas: 4,
      km: 2964,
      litros: 1771,
      litros_por_100_km: 59.7,
      motor_l: null,
    };
    vi.spyOn(api, 'get').mockResolvedValue({
      vehiculos: [
        fila({ patente: 'AAAA11', vehiculo_id: 'a', analisis: sinContador }),
        fila({ patente: 'BBBB22', vehiculo_id: 'b', analisis: analisis({ consumo_nivel: null }) }),
      ],
    });
    const user = userEvent.setup();
    wrap(<PlatformAdminCombustibleRoute />);
    await user.click(await screen.findByRole('button', { name: 'Ver el detalle de AAAA11' }));
    expect(
      within(screen.getByTestId('detalle-AAAA11')).getByText(
        'Por nivel: 1.771,0 L en 2.964 km, 59,7 L/100 km (4 tramos entre 4 cargas). Sin contador del motor para comparar.',
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ver el detalle de BBBB22' }));
    expect(
      within(screen.getByTestId('detalle-BBBB22')).getByText(
        'Sin bajadas del nivel que medir todavía.',
      ),
    ).toBeInTheDocument();
  });

  it('marca la capacidad a revisar, las cargas que no calzan y las incompletas', async () => {
    const a = analisis({
      cargas: [
        {
          carga_id: 'c1',
          cargada_en: '2026-11-10T13:00:00.000Z',
          litros: 300,
          calza: true,
          entregado_l: 180,
          incompleta: true,
        },
        {
          carga_id: 'c2',
          cargada_en: '2026-11-15T13:00:00.000Z',
          litros: 200,
          calza: false,
          entregado_l: null,
          incompleta: false,
        },
        {
          carga_id: 'c3',
          cargada_en: '2026-11-20T13:00:00.000Z',
          litros: 400,
          calza: true,
          entregado_l: 395,
          incompleta: false,
        },
      ],
      balance_mes: {
        desde: '2026-11-01T03:00:00.000Z',
        hasta: '2026-11-29T17:19:17.000Z',
        cargado_l: 900,
        motor_l: 700,
        cambio_estanque_l: 10,
        faltante_l: 190,
        tolerancia_l: 42,
        supera: true,
      },
    });
    a.calibracion = { ...a.calibracion, revisar_capacidad: true, capacidad_declarada_l: 200 };
    vi.spyOn(api, 'get').mockResolvedValue({ vehiculos: [fila({ analisis: a })] });
    const user = userEvent.setup();
    wrap(<PlatformAdminCombustibleRoute />);
    const filaDom = within(await screen.findByTestId('combustible-KFKW23'));
    expect(
      filaDom.getByText('Revisar capacidad: declarada 200 L, los datos dan 528 L'),
    ).toBeInTheDocument();
    expect(filaDom.getByText('3 registradas · 1 sin calzar · 1 incompleta')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ver el detalle de KFKW23' }));
    const detalle = within(screen.getByTestId('detalle-KFKW23'));
    expect(detalle.getByText(/Faltan 190,0 L \(margen ± 42,0 L\)/)).toBeInTheDocument();
    expect(detalle.getByText('Incompleta: llegaron 180,0 L de 300,0 L')).toBeInTheDocument();
    expect(detalle.getByText('No calza con ninguna carga vista en el nivel')).toBeInTheDocument();
  });

  it('un camión sin análisis lo dice, y sin contador no calcula el piso', async () => {
    const sinContador = analisis({ tiene_contador_motor: false, desviaciones: [] });
    sinContador.calibracion = {
      ...sinContador.calibracion,
      litros_por_punto: null,
      origen: 'ninguna',
      ciclos: 0,
      capacidad_implicita_l: null,
    };
    sinContador.balance_detenciones = {
      ...sinContador.balance_detenciones,
      piso_l: null,
      neto_l: null,
    };
    vi.spyOn(api, 'get').mockResolvedValue({
      vehiculos: [
        fila({ patente: 'AAAA11', vehiculo_id: 'a', analisis: null }),
        fila({ patente: 'BBBB22', vehiculo_id: 'b', analisis: sinContador }),
      ],
    });
    wrap(<PlatformAdminCombustibleRoute />);
    const sin = within(await screen.findByTestId('combustible-AAAA11'));
    expect(sin.getByText('Todavía sin análisis')).toBeInTheDocument();
    const b = within(screen.getByTestId('combustible-BBBB22'));
    expect(b.getByText('Sin calibrar')).toBeInTheDocument();
    expect(b.getByText('Sin dato')).toBeInTheDocument();
  });

  it('sin camiones lo dice', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ vehiculos: [] });
    wrap(<PlatformAdminCombustibleRoute />);
    expect(
      await screen.findByText('Ningún camión con equipo tiene un análisis de combustible todavía.'),
    ).toBeInTheDocument();
  });

  it('si la lectura falla muestra el error', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('sin red'));
    wrap(<PlatformAdminCombustibleRoute />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No se pudo leer el análisis de combustible: sin red',
    );
  });

  it('una respuesta con otra forma no se muestra a medias', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ vehiculos: [{ patente: 1 }] });
    wrap(<PlatformAdminCombustibleRoute />);
    expect(await screen.findByRole('alert')).toHaveTextContent('no es válida');
  });
});
