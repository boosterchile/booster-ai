import {
  type DesviacionListada,
  type PanelBoosterFleet,
  listaDesviacionesVehiculoSchema,
} from '@booster-ai/shared-schemas';
import { Button, Modal } from '@booster-ai/ui-components';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useParams } from '@tanstack/react-router';
import { Download, FileText, Fuel, Plus } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { AlertasMotorFicha } from '../components/booster-fleet/alertas-motor.js';
import { EtiquetaSeveridad, MarcaTono } from '../components/booster-fleet/etiqueta-severidad.js';
import {
  FormularioMantencion,
  mensajeDe,
} from '../components/booster-fleet/formulario-mantencion.js';
import { ManejoVehiculoFicha } from '../components/booster-fleet/manejo-flota.js';
import { MantencionesFlota } from '../components/booster-fleet/mantenciones-flota.js';
import { RalentiVehiculoFicha } from '../components/booster-fleet/ralenti-flota.js';
import {
  ETIQUETA_SENAL,
  TONO_DE_SENAL,
  TONO_DOCUMENTO,
  type VehiculoFlota,
  formatoCoordenadas,
  formatoFechaHora,
  formatoNumero,
  hallazgosDocumentales,
  medianaLectura,
} from '../components/booster-fleet/reglas.js';
import { type EventoSemana, SemanaVehiculo } from '../components/booster-fleet/semana-vehiculo.js';
import { usePanelBoosterFleet } from '../components/booster-fleet/use-panel.js';
import { EventoCombustibleMap } from '../components/map/EventoCombustibleMap.js';
import { ApiError, api } from '../lib/api-client.js';
import { useEmpresaScope } from '../lib/empresa-activa.js';
import { entregarAlNavegador } from '../lib/subir-documento.js';

const trayectoSchema = z.object({
  id: z.string(),
  inicio: z.string(),
  fin: z.string(),
  distancia_km: z.number(),
  litros_iniciales: z.number().nullable(),
  litros_finales: z.number().nullable(),
  litros_consumidos: z.number().nullable().optional(),
  litros_por_100_km: z.number().nullable().optional(),
  nivel_pct_inicial: z.number().nullable().optional(),
  nivel_pct_final: z.number().nullable().optional(),
  posible_robo_combustible: z.boolean(),
  posible_robo_hormiga: z.boolean().optional(),
  evento_desde: z.string().nullable().optional(),
  evento_hasta: z.string().nullable().optional(),
  evento_litros: z.number().nullable().optional(),
});
const listadoSchema = z.object({ trayectos: z.array(trayectoSchema) });
type Trayecto = z.infer<typeof trayectoSchema>;

const PANEL = 'overflow-hidden rounded-lg border border-neutral-200 bg-neutral-0';

/**
 * `/app/booster-fleet/vehiculos/$id`: dirección anterior de la ficha de
 * Booster Fleet. El camión tiene una sola ficha, `/app/vehiculos/$id`
 * (`.specs/frente5-fusion-pantallas` §2).
 */
export function BoosterFleetVehiculoRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) =>
        ctx.kind === 'onboarded' ? (
          <Navigate to="/app/vehiculos/$id" params={{ id }} replace />
        ) : null
      }
    </ProtectedRoute>
  );
}

/**
 * La parte de Booster Fleet de la ficha del camión
 * (`.specs/booster-fleet-rediseno`): la desviación con su fecha, hora, litros
 * y lugar, la semana sobre un solo eje de tiempo, sus trayectos, documentos y
 * mantenciones. La monta la ficha para quien ve el panel de flota.
 */
export function DetalleFlotaVehiculo({
  vehiculoId,
  onAbrirConfig,
}: { vehiculoId: string; onAbrirConfig: () => void }) {
  const { consulta, invalidar } = usePanelBoosterFleet();
  const panel = consulta.data;
  const vehiculo = panel?.combustible.vehiculos.find((v) => v.vehiculo_id === vehiculoId);

  return (
    <section aria-labelledby="ficha-flota-titulo" data-testid="ficha-flota" className="mt-8">
      {consulta.isLoading && <p className="mt-6 text-neutral-500">Cargando el vehículo…</p>}
      {consulta.error && (
        <p role="alert" className="mt-6 text-danger-700">
          {mensajeDe(consulta.error)}
        </p>
      )}
      {panel && !vehiculo ? (
        <p className="mt-6 text-neutral-700">Este vehículo no está en la flota.</p>
      ) : null}
      {panel && vehiculo ? (
        <Contenido
          panel={panel}
          vehiculo={vehiculo}
          onCambio={invalidar}
          onAbrirConfig={onAbrirConfig}
        />
      ) : null}
    </section>
  );
}

function Contenido({
  panel,
  vehiculo,
  onCambio,
  onAbrirConfig,
}: {
  panel: PanelBoosterFleet;
  vehiculo: VehiculoFlota;
  onCambio: () => Promise<void>;
  onAbrirConfig: () => void;
}) {
  const scope = useEmpresaScope();
  const [programando, setProgramando] = useState(false);
  const [descargando, setDescargando] = useState(false);
  const [errorInforme, setErrorInforme] = useState<string | null>(null);
  const { desde, hasta } = panel.combustible;
  /** El informe de combustible del período (`.specs/informe-combustible-descargable`). */
  async function descargarInforme() {
    setErrorInforme(null);
    setDescargando(true);
    try {
      const pdf = await api.getBlob(
        `/vehiculos/${encodeURIComponent(vehiculo.vehiculo_id)}/informe-combustible`,
        scope.init,
      );
      entregarAlNavegador(pdf, `informe-combustible-${vehiculo.patente}.pdf`);
    } catch (error) {
      setErrorInforme(
        error instanceof ApiError && error.code === 'informe_no_disponible'
          ? 'El informe de este camión todavía no está listo. Inténtalo de nuevo en una hora.'
          : 'No se pudo descargar el informe. Inténtalo de nuevo.',
      );
    } finally {
      setDescargando(false);
    }
  }
  const [descargandoDesviacion, setDescargandoDesviacion] = useState<string | null>(null);
  const [errorDesviacion, setErrorDesviacion] = useState<string | null>(null);
  /** Las desviaciones guardadas que la empresa puede ver (Entrega 2 de la misma spec). */
  const guardadasQ = useQuery({
    queryKey: scope.key('booster-fleet', 'desviaciones', vehiculo.vehiculo_id),
    retry: false,
    queryFn: async () => {
      const respuesta = await api.get<unknown>(
        `/vehiculos/${encodeURIComponent(vehiculo.vehiculo_id)}/desviaciones`,
        scope.init,
      );
      return listaDesviacionesVehiculoSchema.parse(respuesta).desviaciones;
    },
  });
  const guardadas = guardadasQ.data ?? [];
  const delBloque = desviacionDelBloque(vehiculo, guardadas);
  const anteriores = guardadas.filter((d) => d.id !== delBloque?.id);
  async function descargarInformeDesviacion(d: DesviacionListada) {
    setErrorDesviacion(null);
    setDescargandoDesviacion(d.id);
    try {
      const pdf = await api.getBlob(
        `/vehiculos/${encodeURIComponent(vehiculo.vehiculo_id)}/desviaciones/${encodeURIComponent(d.id)}/informe`,
        scope.init,
      );
      const dia = new Date(d.desde).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
      entregarAlNavegador(pdf, `informe-desviacion-${vehiculo.patente}-${dia}.pdf`);
    } catch {
      setErrorDesviacion('No se pudo descargar el informe de la desviación. Inténtalo de nuevo.');
    } finally {
      setDescargandoDesviacion(null);
    }
  }
  const q = useQuery({
    queryKey: scope.key('booster-fleet', 'trayectos', vehiculo.vehiculo_id, desde, hasta),
    retry: false,
    queryFn: async () => {
      const url =
        `/trayectos-teltonika?page=1&page_size=50&vehiculo_id=${encodeURIComponent(vehiculo.vehiculo_id)}` +
        `&desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`;
      // El listado filtra por defecto los trayectos con dato de combustible.
      // El detalle muestra todo lo que el camión hizo, así que pide los dos.
      const respuestas = await Promise.all([
        api.get<unknown>(url, scope.init),
        api.get<unknown>(`${url}&combustible=sin_dato`, scope.init),
      ]);
      const todos: Trayecto[] = [];
      for (const respuesta of respuestas) {
        const parsed = listadoSchema.safeParse(respuesta);
        if (!parsed.success) {
          throw new Error('La respuesta de trayectos no tiene la forma esperada.');
        }
        todos.push(...parsed.data.trayectos);
      }
      return todos.sort((a, b) => a.inicio.localeCompare(b.inicio));
    },
  });
  const trayectos = q.data ?? [];
  const tono = TONO_DE_SENAL[vehiculo.senal];
  const mediana = medianaLectura(panel.combustible.vehiculos);
  const documentos = hallazgosDocumentales({
    ...panel.documental,
    vehiculos: panel.documental.vehiculos.filter((v) => v.vehiculo_id === vehiculo.vehiculo_id),
    conductores: [],
  });
  const items = panel.mantenciones.items.filter((m) => m.vehiculo_id === vehiculo.vehiculo_id);
  const mantenciones: PanelBoosterFleet['mantenciones'] = {
    vencidas: items.filter((m) => m.estado === 'vencida').length,
    proximas: items.filter((m) => m.estado === 'proxima').length,
    programadas: items.filter((m) => m.estado === 'programada').length,
    truncadas: false,
    en_taller: panel.mantenciones.en_taller.filter((v) => v.vehiculo_id === vehiculo.vehiculo_id),
    items,
  };

  return (
    <>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="ficha-flota-titulo" className="font-semibold text-neutral-900 text-xl">
            Combustible, documentos y mantención
          </h2>
          <EtiquetaSeveridad tono={tono}>
            {vehiculo.senal === 'posible_robo'
              ? 'Desviación por analizar'
              : ETIQUETA_SENAL[vehiculo.senal]}
          </EtiquetaSeveridad>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            disabled={descargando}
            onClick={() => void descargarInforme()}
            data-testid="descargar-informe-combustible"
          >
            <Download className="h-4 w-4" aria-hidden />{' '}
            {descargando ? 'Preparando el informe…' : 'Descargar informe'}
          </Button>
          <Button onClick={() => setProgramando(true)}>
            <Plus className="h-4 w-4" aria-hidden /> Programar inspección
          </Button>
        </div>
      </div>
      {errorInforme ? (
        <p role="alert" className="mt-2 text-danger-700 text-sm">
          {errorInforme}
        </p>
      ) : null}

      {vehiculo.desviacion ? (
        <BloqueDesviacion
          vehiculo={vehiculo}
          descargando={delBloque != null && descargandoDesviacion === delBloque.id}
          onDescargar={delBloque ? () => void descargarInformeDesviacion(delBloque) : null}
        />
      ) : null}
      {errorDesviacion ? (
        <p role="alert" className="mt-2 text-danger-700 text-sm">
          {errorDesviacion}
        </p>
      ) : null}
      {guardadasQ.error ? (
        <p className="mt-2 text-neutral-600 text-sm">
          No se pudieron cargar las desviaciones guardadas.
        </p>
      ) : null}
      {anteriores.length > 0 ? (
        <DesviacionesAnteriores
          desviaciones={anteriores}
          descargandoId={descargandoDesviacion}
          onDescargar={(d) => void descargarInformeDesviacion(d)}
        />
      ) : null}

      <div className="mt-6">
        {q.error ? (
          <p role="alert" className="text-danger-700 text-sm">
            {mensajeDe(q.error)}
          </p>
        ) : (
          <SemanaVehiculo
            patente={vehiculo.patente}
            desde={desde}
            hasta={hasta}
            trayectos={trayectos.map((t) => ({
              ...t,
              desviacion: t.posible_robo_combustible || t.posible_robo_hormiga === true,
            }))}
            eventos={eventosConfirmados(vehiculo)}
          />
        )}
      </div>

      <div className="mt-6 grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="space-y-6">
          <TablaTrayectos trayectos={trayectos} cargando={q.isLoading} />
          <BalanceDelMes vehiculo={vehiculo} />
          <section aria-labelledby="semana-combustible" className={PANEL}>
            <h2
              id="semana-combustible"
              className="flex items-center gap-2 px-4 py-3 font-semibold text-neutral-900"
            >
              <Fuel className="h-4 w-4" aria-hidden />{' '}
              {vehiculo.nivel_sin_calibrar
                ? 'Nivel del estanque'
                : vehiculo.consumo_nivel
                  ? 'Combustible entre cargas'
                  : 'Combustible de la semana'}
            </h2>
            {vehiculo.nivel_sin_calibrar ? (
              <NivelSinCalibrar vehiculo={vehiculo} nivel={vehiculo.nivel_sin_calibrar} />
            ) : vehiculo.consumo_nivel ? (
              <>
                <p className="border-neutral-200 border-t px-4 py-3 text-neutral-700 text-sm">
                  Con sensor de nivel, el consumo se mide entre cargas: son las bajadas del estanque
                  en marcha de los últimos {vehiculo.consumo_nivel.dias} días.
                </p>
                <dl>
                  <Dato
                    nombre="Litros"
                    valor={`${formatoNumero(vehiculo.consumo_nivel.litros)} L`}
                  />
                  <Dato
                    nombre="Kilómetros con lectura"
                    valor={`${formatoNumero(vehiculo.consumo_nivel.km)} km`}
                  />
                  <Dato
                    nombre="Consumo"
                    valor={
                      vehiculo.consumo_nivel.litros_por_100_km != null
                        ? `${formatoNumero(vehiculo.consumo_nivel.litros_por_100_km)} L/100 km`
                        : 'Sin lectura confiable'
                    }
                  />
                  <Dato
                    nombre="Mediana de la flota"
                    valor={
                      mediana != null ? `${formatoNumero(mediana)} L/100 km` : 'Sin comparación'
                    }
                  />
                </dl>
              </>
            ) : (
              <dl>
                <Dato
                  nombre="Litros"
                  valor={vehiculo.litros != null ? `${formatoNumero(vehiculo.litros)} L` : '—'}
                />
                <Dato
                  nombre="Kilómetros con lectura"
                  valor={vehiculo.km != null ? `${formatoNumero(vehiculo.km)} km` : '—'}
                />
                <Dato
                  nombre="Consumo"
                  valor={
                    vehiculo.litros_por_100_km != null
                      ? `${formatoNumero(vehiculo.litros_por_100_km)} L/100 km`
                      : 'Sin lectura confiable'
                  }
                />
                <Dato
                  nombre="Mediana de la flota"
                  valor={mediana != null ? `${formatoNumero(mediana)} L/100 km` : 'Sin comparación'}
                />
              </dl>
            )}
            <p className="border-neutral-200 border-t px-4 py-3 text-neutral-600 text-xs leading-relaxed">
              Booster muestra qué pasó, cuándo y dónde; no a quién apuntar. Una desviación puede ser
              una falla del sensor, y un consumo alto puede venir de la vía: congestión, desvíos,
              pendiente o espera con el motor encendido.
            </p>
          </section>
          <AlertasMotorFicha vehiculoId={vehiculo.vehiculo_id} />
          <RalentiVehiculoFicha vehiculoId={vehiculo.vehiculo_id} />
          <ManejoVehiculoFicha vehiculoId={vehiculo.vehiculo_id} />
        </div>
        <div className="space-y-6">
          <section aria-labelledby="documentos-vehiculo" className={PANEL}>
            <h2
              id="documentos-vehiculo"
              className="flex items-center gap-2 px-4 py-3 font-semibold text-neutral-900"
            >
              <FileText className="h-4 w-4" aria-hidden /> Documentos
            </h2>
            {documentos.length === 0 ? (
              <p className="border-neutral-200 border-t px-4 py-3 text-neutral-600 text-sm">
                Sin documentos pendientes.
              </p>
            ) : (
              <ul>
                {documentos.map((doc) => (
                  <li
                    key={doc.clave}
                    className="flex items-center gap-2 border-neutral-200 border-t px-4 py-2.5 text-sm"
                  >
                    <MarcaTono tono={TONO_DOCUMENTO[doc.estado]} />
                    <span className="font-medium text-neutral-900">{doc.documento}</span>
                    <span className="text-neutral-600">· {doc.texto}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-neutral-200 border-t px-4 py-2.5">
              <Button variant="link" onClick={onAbrirConfig} data-testid="ficha-subir-documentos">
                Subir o renovar documentos
              </Button>
            </div>
          </section>
          <MantencionesFlota
            mantenciones={mantenciones}
            vehiculos={[vehiculo]}
            onCambio={onCambio}
          />
        </div>
      </div>

      <Modal isOpen={programando} onOpenChange={setProgramando} title="Programar inspección">
        {({ close }) => (
          <FormularioMantencion
            vehiculos={[vehiculo]}
            onProgramada={async () => {
              close();
              await onCambio();
            }}
          />
        )}
      </Modal>
    </>
  );
}

function Dato({ nombre, valor }: { nombre: string; valor: string }) {
  return (
    <div className="flex justify-between gap-3 border-neutral-200 border-t px-4 py-2.5 text-sm">
      <dt className="text-neutral-600">{nombre}</dt>
      <dd className="font-medium text-neutral-900 tabular-nums">{valor}</dd>
    </div>
  );
}

/** Con signo: lo que subió o bajó el estanque entre el inicio y el fin del período. */
function conSigno(litros: number): string {
  const signo = litros > 0 ? '+' : litros < 0 ? '−' : '';
  return `${signo}${formatoNumero(Math.abs(litros))} L`;
}

/**
 * Un camión que solo manda el nivel y todavía no tiene los litros por punto
 * calibrados (D1 de `.specs/fuente-combustible-por-datos`): el nivel en
 * porcentaje y cuántas cargas faltan, sin litros ni L/100 km.
 */
function NivelSinCalibrar({
  vehiculo,
  nivel,
}: {
  vehiculo: VehiculoFlota;
  nivel: NonNullable<VehiculoFlota['nivel_sin_calibrar']>;
}) {
  const faltan = Math.max(0, nivel.cargas_necesarias - nivel.cargas_registradas);
  return (
    <div data-testid="nivel-sin-calibrar">
      <dl>
        <Dato
          nombre="Nivel"
          valor={nivel.nivel_pct != null ? `${formatoNumero(nivel.nivel_pct)} %` : 'Sin lectura'}
        />
        {nivel.leido_en ? (
          <Dato nombre="Leído" valor={formatoFechaHora(nivel.leido_en) ?? '—'} />
        ) : null}
        <Dato
          nombre="Cargas registradas"
          valor={`${nivel.cargas_registradas} de ${nivel.cargas_necesarias}`}
        />
      </dl>
      <div className="border-neutral-200 border-t px-4 py-3 text-sm">
        <p className="text-neutral-700">
          Este camión mide el combustible por el nivel del estanque. Para pasar el nivel a litros
          hacen falta {nivel.cargas_necesarias} cargas registradas
          {faltan > 0 ? `; faltan ${faltan}` : ''}. Hasta entonces no mostramos litros ni consumo.
        </p>
        <Link
          to="/app/vehiculos/$id"
          params={{ id: vehiculo.vehiculo_id }}
          className="mt-2 inline-block font-medium text-primary-700 underline"
        >
          Registrar cargas
        </Link>
      </div>
    </div>
  );
}

/**
 * Litros cargados contra litros que quemó el motor en el mes
 * (`.specs/desviacion-combustible-confiable`, plan 3b). Es la cuenta que ve
 * las pérdidas chicas que el sensor de nivel no alcanza a ver. Sin cargas
 * registradas, invita a registrarlas; sin contador del motor no se muestra.
 */
function BalanceDelMes({ vehiculo }: { vehiculo: VehiculoFlota }) {
  const balance = vehiculo.balance_mes;
  if (!balance && !vehiculo.registrar_cargas) {
    return null;
  }
  const dia = (iso: string) => (formatoFechaHora(iso) ?? '').split(', ')[0] ?? '';
  return (
    <section aria-labelledby="balance-mes" className={PANEL}>
      <h2
        id="balance-mes"
        className="flex items-center gap-2 px-4 py-3 font-semibold text-neutral-900"
      >
        <Fuel className="h-4 w-4" aria-hidden /> Balance del mes
      </h2>
      {balance ? (
        <>
          <dl>
            <Dato nombre="Período" valor={`${dia(balance.desde)} a ${dia(balance.hasta)}`} />
            <Dato nombre="Cargado" valor={`${formatoNumero(balance.cargado_l)} L`} />
            <Dato nombre="Quemado por el motor" valor={`${formatoNumero(balance.motor_l)} L`} />
            <Dato nombre="Cambio en el estanque" valor={conSigno(balance.cambio_estanque_l)} />
            <Dato nombre="Diferencia" valor={`${formatoNumero(balance.faltante_l)} L`} />
          </dl>
          <p
            className={
              balance.supera
                ? 'border-neutral-200 border-t px-4 py-3 font-medium text-danger-700 text-sm'
                : 'border-neutral-200 border-t px-4 py-3 text-neutral-700 text-sm'
            }
          >
            {balance.supera
              ? `Faltan ${formatoNumero(balance.faltante_l)} L, más que el margen de ± ${formatoNumero(balance.tolerancia_l)} L: se cargó más de lo que el motor quemó y de lo que quedó en el estanque.`
              : `Cuadra: la diferencia cabe en el margen de ± ${formatoNumero(balance.tolerancia_l)} L.`}
          </p>
        </>
      ) : (
        <div className="border-neutral-200 border-t px-4 py-3 text-sm">
          <p className="text-neutral-700">
            Registra las cargas de combustible de este camión para comparar lo cargado con lo que
            quemó el motor. Así se ven las pérdidas chicas que el sensor de nivel no alcanza a ver.
          </p>
          <Link
            to="/app/vehiculos/$id"
            params={{ id: vehiculo.vehiculo_id }}
            className="mt-2 inline-block font-medium text-primary-700 underline"
          >
            Registrar cargas
          </Link>
        </div>
      )}
    </section>
  );
}

/**
 * La desviación confirmada en la línea de tiempo (D1 de
 * `.specs/desviacion-combustible-confiable`). Solo la baja en una detención
 * tiene un instante; la pérdida acumulada es de un período y no se marca.
 */
function eventosConfirmados(vehiculo: VehiculoFlota): EventoSemana[] {
  const d = vehiculo.desviacion;
  if (!d || d.tipo !== 'golpe') {
    return [];
  }
  const cuando = d.hasta ?? d.desde;
  return cuando ? [{ id: `desviacion-${cuando}`, cuando, litros: d.litros }] : [];
}

/**
 * La desviación guardada que corresponde al bloque: la baja en una detención
 * que empieza en el mismo instante. Una pérdida acumulada no tiene informe.
 */
function desviacionDelBloque(
  vehiculo: VehiculoFlota,
  guardadas: DesviacionListada[],
): DesviacionListada | null {
  const d = vehiculo.desviacion;
  if (!d || d.tipo !== 'golpe' || d.desde == null) {
    return null;
  }
  const desde = new Date(d.desde).getTime();
  return guardadas.find((g) => new Date(g.desde).getTime() === desde) ?? null;
}

const ETIQUETA_ESTADO_DESVIACION: Record<DesviacionListada['estado'], string> = {
  confirmada: 'Confirmada',
  por_analizar: 'Por analizar',
  explicada: 'Explicada',
};

/** Las desviaciones guardadas que ya no están en el bloque, con su informe. */
function DesviacionesAnteriores({
  desviaciones,
  descargandoId,
  onDescargar,
}: {
  desviaciones: DesviacionListada[];
  descargandoId: string | null;
  onDescargar: (d: DesviacionListada) => void;
}) {
  return (
    <section aria-labelledby="desviaciones-anteriores-titulo" className={`mt-5 ${PANEL}`}>
      <h2
        id="desviaciones-anteriores-titulo"
        className="border-neutral-200 border-b px-4 py-3 font-semibold text-neutral-900 text-sm"
      >
        Desviaciones anteriores
      </h2>
      <ul className="divide-y divide-neutral-200">
        {desviaciones.map((d) => {
          const cuando = formatoFechaHora(d.desde) ?? 'Fecha sin dato';
          const lugar = d.lugar ?? formatoCoordenadas(d.lat, d.lng) ?? 'Lugar sin dato';
          const cuanto =
            d.faltante_l != null
              ? `Faltan ${formatoNumero(d.faltante_l)} L${
                  d.tolerancia_l != null ? ` (± ${formatoNumero(d.tolerancia_l)} L)` : ''
                }`
              : `Bajó ${Math.round(d.baja_puntos)} puntos`;
          return (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="text-sm">
                <p className="font-semibold text-neutral-900">
                  {cuando} · {lugar}
                </p>
                <p className="text-neutral-700">
                  {cuanto} · {ETIQUETA_ESTADO_DESVIACION[d.estado]}
                </p>
              </div>
              <Button
                variant="secondary"
                disabled={descargandoId === d.id}
                onClick={() => onDescargar(d)}
                aria-label={`Descargar informe de la desviación del ${cuando}`}
              >
                <Download className="h-4 w-4" aria-hidden />{' '}
                {descargandoId === d.id ? 'Preparando el informe…' : 'Descargar informe'}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** La desviación con sus cuatro datos, siempre en el mismo orden. Lo que falta se dice. */
function BloqueDesviacion({
  vehiculo,
  descargando,
  onDescargar,
}: {
  vehiculo: VehiculoFlota;
  descargando: boolean;
  /** Null si la desviación del bloque todavía no tiene informe guardado. */
  onDescargar: (() => void) | null;
}) {
  const desviacion = vehiculo.desviacion;
  if (!desviacion) {
    return null;
  }
  const [fecha, horaDesde] = (formatoFechaHora(desviacion.desde) ?? '').split(', ');
  const [fechaHasta, horaHasta] = (formatoFechaHora(desviacion.hasta) ?? '').split(', ');
  const coordenadas = formatoCoordenadas(desviacion.lat, desviacion.lon);
  const hora =
    horaDesde && horaHasta ? `${horaDesde} a ${horaHasta}` : horaDesde || horaHasta || null;

  return (
    <section
      aria-labelledby="desviacion-titulo"
      className="mt-5 rounded-lg border border-danger-600 bg-danger-50 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id="desviacion-titulo" className="font-semibold text-danger-700 text-lg">
          {desviacion.tipo === 'hormiga'
            ? 'Desviación gradual de combustible por analizar'
            : 'Desviación de combustible por analizar'}
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          {onDescargar ? (
            <Button
              variant="secondary"
              disabled={descargando}
              onClick={onDescargar}
              data-testid="descargar-informe-desviacion"
            >
              <Download className="h-4 w-4" aria-hidden />{' '}
              {descargando ? 'Preparando el informe…' : 'Descargar informe de la desviación'}
            </Button>
          ) : null}
          <Link
            to="/app/vehiculos/$id/trayectos"
            params={{ id: vehiculo.vehiculo_id }}
            className="inline-flex rounded-md bg-danger-600 px-3 py-1.5 font-medium text-sm text-white hover:bg-danger-700"
          >
            Ver trayectos
          </Link>
        </div>
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-3">
        {desviacion.tipo === 'hormiga' ? (
          // Una pérdida acumulada es de un período: no tiene hora ni lugar.
          <Hecho
            nombre="Período"
            valor={
              fecha && fechaHasta && fecha !== fechaHasta
                ? `${fecha} a ${fechaHasta}`
                : fecha || fechaHasta || 'Período sin dato'
            }
          />
        ) : (
          <>
            <Hecho nombre="Fecha" valor={fecha || fechaHasta || 'Fecha sin dato'} />
            <Hecho nombre="Hora" valor={hora ?? 'Hora sin dato'} />
            <Hecho nombre="Lugar" valor={coordenadas ?? 'Lugar sin dato'} />
          </>
        )}
        <Hecho
          nombre="Faltan"
          valor={
            desviacion.litros != null
              ? `${formatoNumero(desviacion.litros)} L${
                  desviacion.litros_tolerancia != null
                    ? ` (± ${formatoNumero(desviacion.litros_tolerancia)} L)`
                    : ''
                }`
              : 'Litros sin dato'
          }
        />
      </dl>
      <p className="mt-3 text-neutral-700 text-sm">
        {desviacion.tipo === 'hormiga'
          ? 'En el período el estanque perdió más combustible del que quemó el motor.'
          : 'El estanque bajó más de lo que quemó el motor en esas horas.'}{' '}
        Revísalo con el conductor antes de sacar conclusiones.
        {desviacion.total > 1 ? ` Hubo ${desviacion.total} desviaciones en 30 días.` : ''}
      </p>
      {desviacion.lat != null && desviacion.lon != null ? (
        <div className="mt-4">
          <EventoCombustibleMap latitude={desviacion.lat} longitude={desviacion.lon} />
        </div>
      ) : null}
    </section>
  );
}

function Hecho({ nombre, valor }: { nombre: string; valor: string }) {
  return (
    <div>
      <dt className="font-semibold text-danger-700 text-xs uppercase tracking-wider">{nombre}</dt>
      <dd className="font-semibold text-neutral-900 text-sm">{valor}</dd>
    </div>
  );
}

function TablaTrayectos({
  trayectos,
  cargando,
}: {
  trayectos: readonly Trayecto[];
  cargando: boolean;
}) {
  return (
    <section aria-labelledby="trayectos-titulo" className={PANEL}>
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <h2 id="trayectos-titulo" className="font-semibold text-neutral-900">
          Trayectos de la semana
        </h2>
        <p className="text-neutral-600 text-xs">
          {trayectos.length} {trayectos.length === 1 ? 'trayecto' : 'trayectos'}
        </p>
      </div>
      {trayectos.length === 0 ? (
        <p className="border-neutral-200 border-t px-4 py-4 text-neutral-600 text-sm">
          {cargando ? 'Cargando trayectos…' : 'Sin trayectos en la semana.'}
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-neutral-500 text-xs">
            <tr className="border-neutral-200 border-t">
              <th scope="col" className="px-4 py-2 text-left font-medium">
                Inicio
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Fin
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Km
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Litros
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                L/100 km
              </th>
              <th scope="col" className="px-4 py-2 text-left font-medium">
                Nota
              </th>
            </tr>
          </thead>
          <tbody>
            {trayectos.map((t) => {
              const desviacion = t.posible_robo_combustible || t.posible_robo_hormiga === true;
              return (
                <tr
                  key={t.id}
                  className={
                    desviacion
                      ? 'border-neutral-200 border-t bg-danger-50'
                      : 'border-neutral-200 border-t'
                  }
                >
                  <th scope="row" className="px-4 py-2 text-left font-normal text-neutral-700">
                    {formatoFechaHora(t.inicio)}
                  </th>
                  <td className="px-3 py-2 text-neutral-700">{formatoFechaHora(t.fin)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatoNumero(t.distancia_km)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {t.litros_consumidos != null ? formatoNumero(t.litros_consumidos) : '—'}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {t.litros_por_100_km != null ? formatoNumero(t.litros_por_100_km) : '—'}
                  </td>
                  <td className="px-4 py-2 font-medium text-danger-700 text-xs">
                    {desviacion
                      ? `${t.posible_robo_combustible ? 'Desviación' : 'Desviación gradual'}${
                          t.evento_litros != null ? ` · −${formatoNumero(t.evento_litros)} L` : ''
                        }`
                      : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
