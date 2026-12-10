import {
  type AnalisisCombustible,
  CAUSA_DESVIACION_MAX,
  CAUSA_DESVIACION_MIN,
  type DesviacionDetencion,
  type DesviacionPlataforma,
  type FuenteDetectada,
  type ResolucionDesviacion,
  listaAnalisisCombustiblePlataformaSchema,
  listaDesviacionesPlataformaSchema,
} from '@booster-ai/shared-schemas';
import { Button } from '@booster-ai/ui-components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Loader2 } from 'lucide-react';
import { Fragment, useState } from 'react';
import type { z } from 'zod';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { PlatformAdminFrame } from '../components/admin/PlatformAdminFrame.js';
import { api } from '../lib/api-client.js';
import { entregarAlNavegador } from '../lib/subir-documento.js';

/**
 * `.specs/desviacion-combustible-confiable` (plan 3b): el análisis de
 * combustible de cada camión para el personal de Booster, con lo que el
 * cliente no ve (bajas sin confirmar y descartadas, capacidad a revisar, lo
 * mínimo que el camión puede ver y las cargas que no calzan). Lee
 * `GET /admin/plataforma/combustible`.
 */
export function PlatformAdminCombustibleRoute() {
  return (
    <ProtectedRoute meRequirement="skip">
      {() => (
        <PlatformAdminFrame volver={{ to: '/app/platform-admin', label: 'Volver' }}>
          <h1 className="font-bold text-3xl text-neutral-900 tracking-tight">
            Revisión de combustible
          </h1>
          <p className="mt-2 max-w-2xl text-neutral-600 text-sm">
            El análisis de los últimos 30 días de cada camión, recalculado cada hora. El cliente ve
            solo las desviaciones confirmadas; acá está todo lo demás, para revisarlo antes de que
            llegue a un cliente.
          </p>
          <RevisionCombustible />
        </PlatformAdminFrame>
      )}
    </ProtectedRoute>
  );
}

type Fila = z.infer<typeof listaAnalisisCombustiblePlataformaSchema>['vehiculos'][number];

const CLAVE = ['admin', 'plataforma', 'combustible'] as const;
const CLAVE_DESVIACIONES = [...CLAVE, 'desviaciones'] as const;

const FECHA = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const UN_DECIMAL = new Intl.NumberFormat('es-CL', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const DOS_DECIMALES = new Intl.NumberFormat('es-CL', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const ENTERO = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 });

/** Lo que envía el equipo, detectado desde los datos (`.specs/fuente-combustible-por-datos`). */
/** Porcentaje de puntos: sin «,0» cuando es entero. */
const PORCENTAJE = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 });

const TEXTO_FUENTE_DETECTADA: Record<FuenteDetectada, string> = {
  contador_y_nivel: 'Envía contador y nivel',
  contador: 'Envía solo el contador',
  nivel: 'Envía solo el nivel',
  ninguna: 'No envía combustible',
};

function fecha(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : FECHA.format(d);
}

const litros = (v: number) => `${UN_DECIMAL.format(v)} L`;

function plural(n: number, singular: string, pluralizado: string): string {
  return `${n} ${n === 1 ? singular : pluralizado}`;
}

const TEXTO_MOTIVO: Record<DesviacionDetencion['motivo'], string> = {
  faltan_litros: 'Confirmada: faltan litros',
  balance_cuadra: 'Descartada: el motor explica la baja',
  sin_contador_motor: 'Sin confirmar: el camión no tiene contador del motor',
  sin_calibracion: 'Sin confirmar: falta calibrar los litros por punto',
  calibracion_sin_comprobar:
    'Sin confirmar: la calibración no está comprobada, revisar la capacidad declarada',
  sin_datos: 'Sin confirmar: faltan datos alrededor de la detención',
  carga_cercana: 'Sin confirmar: hay una carga cerca',
};

/** La calibración se midió en el camión: si no está comprobada, no es por la capacidad declarada. */
function calibracionMedida(calibracion: AnalisisCombustible['calibracion']): boolean {
  return calibracion.origen === 'camion' || calibracion.origen === 'cargas';
}

function textoMotivo(
  motivo: DesviacionDetencion['motivo'],
  calibracion: AnalisisCombustible['calibracion'],
): string {
  if (motivo === 'calibracion_sin_comprobar' && calibracionMedida(calibracion)) {
    return 'Sin confirmar: la calibración medida no coincide con la marcha';
  }
  return TEXTO_MOTIVO[motivo];
}

function resumenBajas(analisis: AnalisisCombustible): string {
  const cuenta = (estado: DesviacionDetencion['estado']) =>
    analisis.desviaciones.filter((d) => d.estado === estado).length;
  return [
    plural(cuenta('confirmada'), 'confirmada', 'confirmadas'),
    `${cuenta('sin_confirmar')} sin confirmar`,
    plural(cuenta('descartada'), 'descartada', 'descartadas'),
  ].join(' · ');
}

function resumenCargas(analisis: AnalisisCombustible): string {
  if (analisis.cargas.length === 0) {
    return 'Sin cargas registradas';
  }
  const sinCalzar = analisis.cargas.filter((c) => !c.calza).length;
  const incompletas = analisis.cargas.filter((c) => c.incompleta).length;
  return [
    plural(analisis.cargas.length, 'registrada', 'registradas'),
    `${sinCalzar} sin calzar`,
    plural(incompletas, 'incompleta', 'incompletas'),
  ].join(' · ');
}

/**
 * El consumo según el sensor de nivel (bajadas sostenidas en marcha) y, si el
 * camión tiene contador, cuánto se aparta de él en los mismos tramos. Es lo
 * que valida el sensor antes de mostrarle ese consumo a un cliente.
 */
function textoConsumoNivel(analisis: AnalisisCombustible): string {
  const c = analisis.consumo_nivel;
  if (!c) {
    return 'Sin bajadas del nivel que medir todavía.';
  }
  const consumo =
    c.litros_por_100_km != null ? `, ${UN_DECIMAL.format(c.litros_por_100_km)} L/100 km` : '';
  const base = `Por nivel: ${litros(c.litros)} en ${ENTERO.format(c.km)} km${consumo} (${plural(c.tramos, 'tramo', 'tramos')} entre ${plural(c.cargas, 'carga', 'cargas')}).`;
  if (c.motor_l == null || c.motor_l <= 0) {
    return `${base} Sin contador del motor para comparar.`;
  }
  const diferencia = Math.round((c.litros / c.motor_l - 1) * 100);
  const signo = diferencia > 0 ? '+' : diferencia < 0 ? '−' : '';
  return `${base} Contador en los mismos tramos: ${litros(c.motor_l)}; el nivel da ${signo}${Math.abs(diferencia)} %.`;
}

function RevisionCombustible() {
  const [abierto, setAbierto] = useState<string | null>(null);
  const listaQ = useQuery({
    queryKey: CLAVE,
    queryFn: async () => {
      const crudo = await api.get<unknown>('/admin/plataforma/combustible');
      const leido = listaAnalisisCombustiblePlataformaSchema.safeParse(crudo);
      if (!leido.success) {
        throw new Error('La respuesta del análisis no es válida.');
      }
      return leido.data.vehiculos;
    },
  });

  /** Las desviaciones guardadas, con las que el cliente no ve (`.specs/informe-combustible-descargable`). */
  const guardadasQ = useQuery({
    queryKey: CLAVE_DESVIACIONES,
    retry: false,
    queryFn: async () => {
      const crudo = await api.get<unknown>('/admin/plataforma/combustible/desviaciones');
      return listaDesviacionesPlataformaSchema.parse(crudo).desviaciones;
    },
  });

  if (listaQ.isLoading) {
    return (
      <p className="mt-6 flex items-center gap-2 text-neutral-600 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Cargando el análisis…
      </p>
    );
  }
  if (listaQ.error) {
    return (
      <p role="alert" className="mt-6 rounded-md bg-danger-50 p-3 text-danger-700 text-sm">
        No se pudo leer el análisis de combustible: {listaQ.error.message}
      </p>
    );
  }
  const vehiculos = listaQ.data ?? [];
  if (vehiculos.length === 0) {
    return (
      <p className="mt-6 rounded-lg border border-neutral-300 border-dashed p-6 text-center text-neutral-600 text-sm">
        Ningún camión con equipo tiene un análisis de combustible todavía.
      </p>
    );
  }

  return (
    <div className="mt-6 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
      <table className="w-full min-w-[920px] text-left text-sm">
        <thead className="bg-neutral-50 text-neutral-600 text-xs uppercase tracking-wider">
          <tr>
            <th className="px-3 py-2 font-medium">Camión</th>
            <th className="px-3 py-2 font-medium">Calibración</th>
            <th className="px-3 py-2 font-medium">Bajas en 30 días</th>
            <th className="px-3 py-2 font-medium">Lo mínimo que ve</th>
            <th className="px-3 py-2 font-medium">Cargas</th>
            <th className="px-3 py-2 font-medium">Calculado</th>
            <th className="px-3 py-2 font-medium">
              <span className="sr-only">Detalle</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {vehiculos.map((v) => (
            <Fragment key={v.vehiculo_id}>
              <FilaCamion
                fila={v}
                abierto={abierto === v.vehiculo_id}
                onAlternar={() => setAbierto(abierto === v.vehiculo_id ? null : v.vehiculo_id)}
              />
              {abierto === v.vehiculo_id && v.analisis ? (
                <tr data-testid={`detalle-${v.patente}`} className="bg-neutral-50">
                  <td colSpan={7} className="px-3 py-4">
                    <Detalle
                      analisis={v.analisis}
                      patente={v.patente}
                      guardadas={
                        guardadasQ.error
                          ? null
                          : (guardadasQ.data ?? []).filter((d) => d.vehiculo_id === v.vehiculo_id)
                      }
                    />
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FilaCamion({
  fila,
  abierto,
  onAlternar,
}: {
  fila: Fila;
  abierto: boolean;
  onAlternar: () => void;
}) {
  const a = fila.analisis;
  return (
    <tr data-testid={`combustible-${fila.patente}`} className="align-top">
      <td className="px-3 py-2">
        <span className="block font-mono text-neutral-900">{fila.patente}</span>
        <span className="block text-neutral-600 text-xs">{fila.empresa.nombre}</span>
        {a ? (
          <span
            data-testid={`detectada-${fila.patente}`}
            className={`block text-xs ${a.fuente_detectada.fuente === 'ninguna' ? 'text-neutral-600' : 'font-medium text-neutral-900'}`}
          >
            {TEXTO_FUENTE_DETECTADA[a.fuente_detectada.fuente]}
          </span>
        ) : null}
      </td>
      {a ? (
        <>
          <td className="px-3 py-2 text-neutral-800">
            {a.calibracion.litros_por_punto != null ? (
              <>
                <span className="block">
                  {DOS_DECIMALES.format(a.calibracion.litros_por_punto)} L por punto
                </span>
                <span className="block text-neutral-600 text-xs">
                  {a.calibracion.origen === 'camion'
                    ? `medido en ${plural(a.calibracion.ciclos, 'ciclo', 'ciclos')}`
                    : a.calibracion.origen === 'cargas'
                      ? `medido con ${plural(a.calibracion.ciclos, 'carga registrada', 'cargas registradas')}`
                      : 'según la capacidad declarada'}
                </span>
              </>
            ) : (
              <span className="text-neutral-600">Sin calibrar</span>
            )}
            {a.calibracion.litros_por_punto != null &&
            !a.calibracion.comprobada &&
            !a.calibracion.revisar_capacidad ? (
              <span
                data-testid={`calibracion-sin-comprobar-${fila.patente}`}
                className="mt-1 block font-medium text-danger-700 text-xs"
              >
                {calibracionMedida(a.calibracion)
                  ? 'Sin comprobar: lo medido entre cargas no coincide con la marcha'
                  : 'Sin comprobar: revisar la capacidad declarada'}
                {a.calibracion.litros_por_punto_marcha != null
                  ? `; en marcha los datos dan ${DOS_DECIMALES.format(a.calibracion.litros_por_punto_marcha)} L por punto`
                  : ''}
              </span>
            ) : null}
            {a.calibracion.revisar_capacidad ? (
              <span className="mt-1 block font-medium text-danger-700 text-xs">
                Revisar capacidad: declarada{' '}
                {ENTERO.format(a.calibracion.capacidad_declarada_l ?? 0)} L, los datos dan{' '}
                {ENTERO.format(a.calibracion.capacidad_implicita_l ?? 0)} L
              </span>
            ) : null}
          </td>
          <td className="px-3 py-2 text-neutral-800">{resumenBajas(a)}</td>
          <td className="px-3 py-2 text-neutral-800 tabular-nums">
            {a.balance_detenciones.piso_l != null
              ? `${ENTERO.format(a.balance_detenciones.piso_l)} L`
              : 'Sin dato'}
          </td>
          <td className="px-3 py-2 text-neutral-800">{resumenCargas(a)}</td>
          <td className="whitespace-nowrap px-3 py-2 text-neutral-600">{fecha(a.calculado_en)}</td>
          <td className="px-3 py-2 text-right">
            <Button
              variant="link"
              size="inline"
              type="button"
              aria-expanded={abierto}
              aria-label={`${abierto ? 'Cerrar' : 'Ver'} el detalle de ${fila.patente}`}
              onClick={onAlternar}
            >
              {abierto ? 'Cerrar' : 'Ver detalle'}
            </Button>
          </td>
        </>
      ) : (
        <td colSpan={6} className="px-3 py-2 text-neutral-600">
          Todavía sin análisis
        </td>
      )}
    </tr>
  );
}

function LoQueEnvia({ deteccion }: { deteccion: AnalisisCombustible['fuente_detectada'] }) {
  const { contador, nivel } = deteccion;
  return (
    <section data-testid="lo-que-envia">
      <h2 className="font-semibold text-neutral-900">
        Lo que envía el equipo en sus últimas {ENTERO.format(deteccion.lecturas_recientes)} lecturas
        {deteccion.en_movimiento ? ' en movimiento' : ' (no se movió en 30 días)'}
      </h2>
      <ul className="mt-1 space-y-1 text-neutral-700">
        <li>
          <span className="font-medium text-neutral-900">
            Contador del motor (IO 83): {contador.detectado ? 'sí' : 'no'}
          </span>
          {' · '}
          {PORCENTAJE.format(contador.porcentaje_recientes)} % de esas lecturas
          {contador.avance_l != null
            ? ` · avanzó ${ENTERO.format(contador.avance_l)} L en 30 días`
            : ''}
          {contador.ultima_lectura_en
            ? ` · última lectura ${fecha(contador.ultima_lectura_en)}`
            : ' · sin lecturas'}
        </li>
        <li>
          <span className="font-medium text-neutral-900">
            Nivel en porcentaje (IO 89): {nivel.detectado ? 'sí' : 'no'}
          </span>
          {' · '}
          {PORCENTAJE.format(nivel.porcentaje_recientes)} % de esas lecturas ·{' '}
          {plural(nivel.valores_distintos, 'valor distinto', 'valores distintos')} en 30 días
          {nivel.ultima_lectura_en
            ? ` · última lectura ${fecha(nivel.ultima_lectura_en)}`
            : ' · sin lecturas'}
        </li>
      </ul>
    </section>
  );
}

const TEXTO_ESTADO_GUARDADA: Record<DesviacionPlataforma['estado'], string> = {
  confirmada: 'Confirmada',
  por_analizar: 'Por analizar',
  explicada: 'Explicada',
};

/** Retirada por el método y todavía sin la conclusión de Booster. */
function esRetirada(d: DesviacionPlataforma): boolean {
  return d.resolucion == null && d.marca?.tipo === 'retirada_por_metodo';
}

/**
 * El estado de una guardada, con lo que el trabajo dejó dicho si el método
 * dejó de detectarla (`.specs/desviaciones-fuera-del-metodo`).
 */
function textoEstadoGuardada(d: DesviacionPlataforma): string {
  const estado = TEXTO_ESTADO_GUARDADA[d.estado];
  if (d.resolucion != null || d.marca == null) {
    return estado;
  }
  const cuando = fecha(d.marca.en);
  switch (d.marca.tipo) {
    case 'retirada_por_metodo':
      return `Retirada por el método el ${cuando} (versión ${d.marca.version_metodo})`;
    case 'cerrada_por_antiguedad':
      return `${estado} · evidencia cerrada el ${cuando}`;
    case 'confirmada_sin_deteccion':
      return `${estado} · el método dejó de detectarla el ${cuando}`;
  }
}

/**
 * Las desviaciones guardadas del camión: Booster descarga su informe, también
 * de las «por analizar», y escribe la conclusión que sale en él (D2).
 */
function DesviacionesGuardadas({
  patente,
  guardadas,
}: {
  patente: string;
  /** Null si la lista no se pudo leer. */
  guardadas: DesviacionPlataforma[] | null;
}) {
  const [resolviendo, setResolviendo] = useState<string | null>(null);
  const [descargando, setDescargando] = useState<string | null>(null);
  const [errorDescarga, setErrorDescarga] = useState(false);

  async function descargar(d: DesviacionPlataforma) {
    setErrorDescarga(false);
    setDescargando(d.id);
    try {
      const pdf = await api.getBlob(
        `/admin/plataforma/combustible/desviaciones/${encodeURIComponent(d.id)}/informe`,
      );
      const dia = new Date(d.desde).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
      entregarAlNavegador(pdf, `informe-desviacion-${patente}-${dia}.pdf`);
    } catch {
      setErrorDescarga(true);
    } finally {
      setDescargando(null);
    }
  }

  // `.specs/desviaciones-fuera-del-metodo` (entrega 2): las retiradas por el
  // método van aparte. La resolución de Booster manda sobre la marca.
  const retiradas = (guardadas ?? []).filter(esRetirada);
  const vigentes = (guardadas ?? []).filter((d) => !esRetirada(d));

  function fila(d: DesviacionPlataforma) {
    const cuando = fecha(d.desde);
    return (
      <li key={d.id} className="py-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-neutral-900">{cuando}</span>
          <span className="text-neutral-700">
            {d.lugar ?? `${d.lat.toFixed(4)}, ${d.lng.toFixed(4)}`}
          </span>
          <span className="text-neutral-700 tabular-nums">
            {d.faltante_l != null
              ? `Faltan ${litros(d.faltante_l)}${
                  d.tolerancia_l != null ? ` (± ${litros(d.tolerancia_l)})` : ''
                }`
              : `Bajó ${ENTERO.format(d.baja_puntos)} puntos`}
          </span>
          <span
            className={
              d.estado === 'confirmada' ? 'font-medium text-danger-700' : 'text-neutral-900'
            }
          >
            {textoEstadoGuardada(d)}
          </span>
          <span className="ml-auto flex flex-wrap items-center gap-3">
            <Button
              variant="link"
              size="inline"
              type="button"
              disabled={descargando === d.id}
              aria-label={`Descargar informe de la desviación del ${cuando}`}
              onClick={() => void descargar(d)}
            >
              <Download className="h-4 w-4" aria-hidden />{' '}
              {descargando === d.id ? 'Preparando…' : 'Descargar informe'}
            </Button>
            {resolviendo === d.id ? null : (
              <Button
                variant="link"
                size="inline"
                type="button"
                aria-label={`${
                  d.resolucion ? 'Cambiar la resolución de' : 'Resolver'
                } la desviación del ${cuando}`}
                onClick={() => setResolviendo(d.id)}
              >
                {d.resolucion ? 'Cambiar la resolución' : 'Resolver'}
              </Button>
            )}
          </span>
        </div>
        {d.resolucion ? (
          <p className="mt-1 text-neutral-700">
            {d.resolucion.causa}{' '}
            <span className="text-neutral-600 text-xs">
              Resuelta por {d.resolucion.resuelta_por ?? 'Booster'} el{' '}
              {fecha(d.resolucion.resuelta_en)}
            </span>
          </p>
        ) : null}
        {resolviendo === d.id ? (
          <FormularioResolucion desviacion={d} onCerrar={() => setResolviendo(null)} />
        ) : null}
      </li>
    );
  }

  return (
    <section aria-labelledby={`guardadas-${patente}`}>
      <h2 id={`guardadas-${patente}`} className="font-semibold text-neutral-900">
        Desviaciones guardadas
      </h2>
      {guardadas == null ? (
        <p className="mt-1 text-neutral-600">No se pudieron leer las desviaciones guardadas.</p>
      ) : guardadas.length === 0 ? (
        <p className="mt-1 text-neutral-600">Este camión no tiene desviaciones guardadas.</p>
      ) : (
        <>
          {vigentes.length === 0 ? (
            <p className="mt-1 text-neutral-600">Ninguna vigente.</p>
          ) : (
            <ul aria-label="Vigentes" className="mt-1 divide-y divide-neutral-200">
              {vigentes.map(fila)}
            </ul>
          )}
          {retiradas.length > 0 ? (
            <section
              aria-labelledby={`retiradas-${patente}`}
              className="mt-3 border-neutral-200 border-t pt-3"
            >
              <h3 id={`retiradas-${patente}`} className="font-medium text-neutral-900">
                Retiradas por el método
              </h3>
              <p className="text-neutral-600">
                El método dejó de considerarlas candidatas. No cuentan en «desviaciones por revisar»
                y conservan la evidencia de la última corrida que las vio.
              </p>
              <ul className="mt-1 divide-y divide-neutral-200">{retiradas.map(fila)}</ul>
            </section>
          ) : null}
        </>
      )}
      {errorDescarga ? (
        <p role="alert" className="mt-2 text-danger-700">
          No se pudo descargar el informe. Inténtalo de nuevo.
        </p>
      ) : null}
    </section>
  );
}

const OPCIONES_RESOLUCION: { valor: ResolucionDesviacion; nombre: string; ayuda: string }[] = [
  { valor: 'confirmada', nombre: 'Confirmada', ayuda: 'Faltó combustible y no hay otra causa.' },
  {
    valor: 'explicada',
    nombre: 'Explicada',
    ayuda: 'Se encontró la causa y no falta combustible.',
  },
];

/** La conclusión y la causa que salen en «Conclusión de Booster» del informe. */
function FormularioResolucion({
  desviacion,
  onCerrar,
}: {
  desviacion: DesviacionPlataforma;
  onCerrar: () => void;
}) {
  const cliente = useQueryClient();
  const [resolucion, setResolucion] = useState<ResolucionDesviacion | null>(
    desviacion.resolucion?.tipo ?? null,
  );
  const [causa, setCausa] = useState(desviacion.resolucion?.causa ?? '');
  const guardar = useMutation({
    mutationFn: (cuerpo: { resolucion: ResolucionDesviacion; causa: string }) =>
      api.post<unknown>(
        `/admin/plataforma/combustible/desviaciones/${encodeURIComponent(desviacion.id)}/resolucion`,
        cuerpo,
      ),
    onSuccess: async () => {
      await cliente.invalidateQueries({ queryKey: CLAVE_DESVIACIONES });
      onCerrar();
    },
  });
  const causaLista = causa.trim();
  const lista = resolucion != null && causaLista.length >= CAUSA_DESVIACION_MIN;
  const idCausa = `causa-${desviacion.id}`;

  return (
    <form
      className="mt-2 space-y-3 rounded-md border border-neutral-200 bg-white p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (resolucion != null && lista) {
          guardar.mutate({ resolucion, causa: causaLista });
        }
      }}
    >
      <fieldset>
        <legend className="font-medium text-neutral-900">Conclusión</legend>
        <div className="mt-1 flex flex-wrap gap-x-6 gap-y-2">
          {OPCIONES_RESOLUCION.map((o) => (
            <label key={o.valor} className="flex items-start gap-2">
              <input
                type="radio"
                name={`resolucion-${desviacion.id}`}
                className="mt-1"
                checked={resolucion === o.valor}
                onChange={() => setResolucion(o.valor)}
                aria-label={o.nombre}
              />
              <span>
                <span className="block text-neutral-900">{o.nombre}</span>
                <span className="block text-neutral-600 text-xs">{o.ayuda}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor={idCausa} className="font-medium text-neutral-900">
          Causa
        </label>
        <textarea
          id={idCausa}
          rows={3}
          maxLength={CAUSA_DESVIACION_MAX}
          value={causa}
          onChange={(e) => setCausa(e.target.value)}
          aria-describedby={`${idCausa}-ayuda`}
          className="mt-1 block w-full rounded-md border border-neutral-300 p-2 text-neutral-900"
        />
        <p id={`${idCausa}-ayuda`} className="mt-1 text-neutral-600 text-xs">
          Sale tal cual en el informe que descarga el cliente. Al menos {CAUSA_DESVIACION_MIN}{' '}
          caracteres.
        </p>
      </div>
      {guardar.isError ? (
        <p role="alert" className="text-danger-700">
          No se pudo guardar la resolución. Inténtalo de nuevo.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={!lista || guardar.isPending}>
          {guardar.isPending ? 'Guardando…' : 'Guardar la resolución'}
        </Button>
        <Button type="button" variant="secondary" onClick={onCerrar}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

function Detalle({
  analisis,
  patente,
  guardadas,
}: {
  analisis: AnalisisCombustible;
  patente: string;
  guardadas: DesviacionPlataforma[] | null;
}) {
  const det = analisis.balance_detenciones;
  const mes = analisis.balance_mes;
  return (
    <div className="space-y-4 text-sm">
      <LoQueEnvia deteccion={analisis.fuente_detectada} />

      <section>
        <h2 className="font-semibold text-neutral-900">Bajas en una detención</h2>
        {analisis.desviaciones.length === 0 ? (
          <p className="mt-1 text-neutral-600">Ninguna baja pasó el umbral del camión.</p>
        ) : (
          <ul className="mt-1 divide-y divide-neutral-200">
            {analisis.desviaciones.map((d) => (
              <li key={d.desde} className="flex flex-wrap gap-x-4 gap-y-1 py-1.5">
                <span className="text-neutral-900">{fecha(d.desde)}</span>
                <span className="text-neutral-700">
                  {d.lat.toFixed(4)}, {d.lng.toFixed(4)}
                </span>
                <span className="text-neutral-700">
                  −{ENTERO.format(d.baja_puntos)} puntos en la detención
                </span>
                {d.faltante_l != null ? (
                  <span className="text-neutral-900 tabular-nums">
                    {litros(d.faltante_l)}
                    {d.tolerancia_l != null ? ` (± ${litros(d.tolerancia_l)})` : ''}
                  </span>
                ) : null}
                <span
                  className={
                    d.estado === 'confirmada' ? 'font-medium text-danger-700' : 'text-neutral-700'
                  }
                >
                  {textoMotivo(d.motivo, analisis.calibracion)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <DesviacionesGuardadas patente={patente} guardadas={guardadas} />

      <section>
        <h2 className="font-semibold text-neutral-900">Bajas chicas sumadas</h2>
        <p className="mt-1 text-neutral-700">
          {plural(det.detenciones, 'detención', 'detenciones')} evaluadas
          {det.neto_l != null ? ` · neto ${litros(det.neto_l)}` : ''}
          {det.piso_l != null ? ` · se vería desde ${litros(det.piso_l)}` : ''}
          {det.supera ? ' · supera lo que explica el ruido' : ' · dentro del ruido del sensor'}
        </p>
      </section>

      <section>
        <h2 className="font-semibold text-neutral-900">Consumo por nivel</h2>
        <p className="mt-1 text-neutral-700">{textoConsumoNivel(analisis)}</p>
      </section>

      <section>
        <h2 className="font-semibold text-neutral-900">Balance del mes</h2>
        {mes ? (
          <p className={mes.supera ? 'mt-1 font-medium text-danger-700' : 'mt-1 text-neutral-700'}>
            Cargado {litros(mes.cargado_l)} · quemado por el motor {litros(mes.motor_l)} · cambio en
            el estanque {litros(mes.cambio_estanque_l)}.{' '}
            {mes.supera
              ? `Faltan ${litros(mes.faltante_l)} (margen ± ${litros(mes.tolerancia_l)}).`
              : `Cuadra: diferencia ${litros(mes.faltante_l)} (margen ± ${litros(mes.tolerancia_l)}).`}
          </p>
        ) : (
          <p className="mt-1 text-neutral-600">
            {analisis.tiene_contador_motor
              ? 'Sin cargas registradas este mes: no hay con qué cuadrar.'
              : 'El camión no tiene contador del motor: no se puede cuadrar.'}
          </p>
        )}
      </section>

      {analisis.cargas.length > 0 ? (
        <section>
          <h2 className="font-semibold text-neutral-900">Cargas registradas</h2>
          <ul className="mt-1 divide-y divide-neutral-200">
            {analisis.cargas.map((c) => (
              <li key={c.carga_id} className="flex flex-wrap gap-x-4 gap-y-1 py-1.5">
                <span className="text-neutral-900">{fecha(c.cargada_en)}</span>
                <span className="text-neutral-700 tabular-nums">{litros(c.litros)}</span>
                <span
                  className={
                    c.incompleta || !c.calza ? 'font-medium text-danger-700' : 'text-neutral-700'
                  }
                >
                  {c.calza
                    ? c.incompleta && c.entregado_l != null
                      ? `Incompleta: llegaron ${litros(c.entregado_l)} de ${litros(c.litros)}`
                      : c.entregado_l != null
                        ? `Calza: llegaron ${litros(c.entregado_l)}`
                        : 'Calza'
                    : 'No calza con ninguna carga vista en el nivel'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
