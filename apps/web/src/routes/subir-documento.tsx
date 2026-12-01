import { Button } from '@booster-ai/ui-components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Layout } from '../components/Layout.js';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import type { MeResponse } from '../hooks/use-me.js';
import { api } from '../lib/api-client.js';
import { flagsDe } from '../lib/capacidades.js';
import { useEmpresaScope } from '../lib/empresa-activa.js';
import {
  type BusquedaSubirDocumento,
  type CumplimientoResponse,
  type DuenoDocumento,
  TEXTO_ESTADO_PENDIENTE,
  tiposDe,
} from '../lib/subir-documento.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

const CAMPO =
  'mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200';

function quedan(cantidad: number): string {
  return cantidad === 1 ? 'queda 1 pendiente' : `quedan ${cantidad} pendientes`;
}

/**
 * `/app/flota/documentos/subir` — el formulario que cierra un documento
 * pendiente (`.specs/frente7-flota-diaria` §1). Se llega desde la fila del
 * pendiente en Flota, con el camión o conductor y el tipo ya puestos; al
 * guardar vuelve a la vista Documentos, que muestra la cifra nueva.
 */
export function SubirDocumentoRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => (ctx.kind === 'onboarded' ? <PantallaSubirDocumento me={ctx.me} /> : null)}
    </ProtectedRoute>
  );
}

function PantallaSubirDocumento({ me }: { me: MeOnboarded }) {
  const busqueda = useSearch({ strict: false }) as BusquedaSubirDocumento;
  const puede = flagsDe(me).gestionarFlota;
  const { de, id } = busqueda;

  return (
    <Layout me={me} title="Subir un documento">
      <Link
        to="/app/flota"
        search={{ vista: 'documentos' }}
        className="inline-flex items-center gap-1 font-medium text-primary-700 text-sm hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> Documentos de la flota
      </Link>
      {puede ? (
        de && id ? (
          <Formulario de={de} id={id} tipoPedido={busqueda.tipo} />
        ) : (
          <output className="mt-6 block rounded-md border border-neutral-200 bg-neutral-0 p-4 text-neutral-700 text-sm">
            Elige el documento que quieres subir desde la lista de pendientes de Flota.
          </output>
        )
      ) : (
        <output className="mt-6 block rounded-md border border-warning-500/30 bg-warning-50 p-4 text-sm text-warning-700">
          Tu rol no puede subir documentos. Pídeselo al dueño o a un administrador de la empresa.
        </output>
      )}
    </Layout>
  );
}

function Formulario({
  de,
  id,
  tipoPedido,
}: {
  de: DuenoDocumento;
  id: string;
  tipoPedido: string | undefined;
}) {
  const navigate = useNavigate();
  const cliente = useQueryClient();
  const scope = useEmpresaScope();
  const tipos = tiposDe(de);
  const [tipo, setTipo] = useState<string>(tipoPedido ?? tipos[0]?.value ?? 'otro');
  const [vence, setVence] = useState('');
  const [enlace, setEnlace] = useState('');
  const [error, setError] = useState<string | null>(null);

  // La misma entrada de caché que la vista Documentos de Flota.
  const pendientesQ = useQuery({
    queryKey: scope.key('cumplimiento'),
    queryFn: async () => await api.get<CumplimientoResponse>('/cumplimiento', scope.init),
  });

  const propios =
    de === 'vehiculo'
      ? (pendientesQ.data?.vehiculos ?? []).filter((d) => d.vehiculo_id === id)
      : (pendientesQ.data?.conductores ?? []).filter((d) => d.conductor_id === id);
  const primero = pendientesQ.data
    ? de === 'vehiculo'
      ? pendientesQ.data.vehiculos.find((d) => d.vehiculo_id === id)?.plate
      : pendientesQ.data.conductores.find((d) => d.conductor_id === id)?.full_name
    : undefined;
  const elegido = tipos.find((t) => t.value === tipo);
  const estaPendiente = propios.some((d) => d.tipo === tipo);
  const total = pendientesQ.data?.resumen.total_pendientes;

  const guardar = useMutation({
    mutationFn: async () => {
      const cuerpo: Record<string, unknown> = { tipo, fecha_vencimiento: vence };
      if (enlace.trim()) {
        cuerpo.archivo_url = enlace.trim();
      }
      return await api.post(`/documentos/${de}/${id}`, cuerpo, scope.init);
    },
    onSuccess: async () => {
      // La cifra de pendientes sale en Flota, los Inicios, Conductores y la
      // ficha: se invalida todo para que ninguna pantalla muestre la anterior.
      await cliente.invalidateQueries();
      await navigate({ to: '/app/flota', search: { vista: 'documentos' } });
    },
    onError: (err: Error) => setError(err.message),
  });

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (!vence) {
      setError('Pon la fecha de vencimiento: sin fecha el documento sigue pendiente.');
      return;
    }
    setError(null);
    guardar.mutate();
  }

  return (
    <>
      <h1 className="mt-4 font-bold text-2xl text-neutral-900 tracking-tight sm:text-3xl">
        Sube {elegido?.articulo ?? 'un documento'}
        {primero ? (
          <>
            {' de '}
            <span className={de === 'vehiculo' ? 'font-mono' : undefined}>{primero}</span>
          </>
        ) : null}
        .
      </h1>
      <p className="mt-2 text-neutral-600 text-sm">
        Queda guardado en la ficha del {de === 'vehiculo' ? 'camión' : 'conductor'} y deja de contar
        entre los pendientes.
      </p>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <form
          onSubmit={enviar}
          noValidate
          className="rounded-lg border border-neutral-200 bg-neutral-0 p-5"
          data-testid="subir-documento-formulario"
        >
          <h2 className="font-semibold text-neutral-900">El documento</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="documento-vence"
                className="block font-medium text-neutral-700 text-sm"
              >
                Vence el
              </label>
              <input
                id="documento-vence"
                type="date"
                required
                value={vence}
                onChange={(e) => setVence(e.target.value)}
                aria-describedby="documento-vence-nota"
                className={CAMPO}
                data-testid="subir-documento-vence"
              />
              <p id="documento-vence-nota" className="mt-1 text-neutral-500 text-xs">
                Te avisamos 30 días antes.
              </p>
            </div>
            <label className="block">
              <span className="block font-medium text-neutral-700 text-sm">Tipo</span>
              <select
                value={tipo}
                onChange={(e) => setTipo(e.target.value)}
                className={CAMPO}
                data-testid="subir-documento-tipo"
              >
                {tipos.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="sm:col-span-2">
              <label
                htmlFor="documento-enlace"
                className="block font-medium text-neutral-700 text-sm"
              >
                Enlace al archivo (opcional)
              </label>
              <input
                id="documento-enlace"
                type="url"
                value={enlace}
                onChange={(e) => setEnlace(e.target.value)}
                placeholder="https://…"
                aria-describedby="documento-enlace-nota"
                className={CAMPO}
              />
              <p id="documento-enlace-nota" className="mt-1 text-neutral-500 text-xs">
                Si guardas el PDF o la foto en otro servicio, pega aquí su dirección.
              </p>
            </div>
          </div>

          {error ? (
            <p
              role="alert"
              className="mt-4 rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-sm"
            >
              {error}
            </p>
          ) : null}

          <div className="mt-5 flex flex-wrap gap-2">
            <Button
              type="submit"
              variant="primary"
              disabled={guardar.isPending}
              data-testid="subir-documento-guardar"
            >
              {guardar.isPending ? 'Guardando…' : 'Guardar documento'}
            </Button>
            <Link
              to="/app/flota"
              search={{ vista: 'documentos' }}
              className="inline-flex items-center rounded-md border border-neutral-300 bg-white px-4 py-2 font-medium text-neutral-800 text-sm hover:bg-neutral-50"
            >
              Cancelar
            </Link>
          </div>
        </form>

        <aside className="space-y-4">
          <section
            aria-labelledby="pendientes-propios"
            className="rounded-lg border border-neutral-200 bg-neutral-0"
          >
            <h2 id="pendientes-propios" className="px-4 py-3 font-semibold text-neutral-900">
              Pendientes de este {de === 'vehiculo' ? 'camión' : 'conductor'}
            </h2>
            {pendientesQ.isLoading ? (
              <p className="border-neutral-200 border-t px-4 py-3 text-neutral-500 text-sm">
                Cargando…
              </p>
            ) : pendientesQ.error ? (
              <p
                role="alert"
                className="border-neutral-200 border-t px-4 py-3 text-danger-700 text-sm"
              >
                No se pudieron cargar los pendientes.
              </p>
            ) : propios.length === 0 ? (
              <p className="border-neutral-200 border-t px-4 py-3 text-neutral-600 text-sm">
                No tiene documentos pendientes.
              </p>
            ) : (
              <ul>
                {propios.map((d) => (
                  <li
                    key={d.tipo}
                    className={`flex items-center justify-between gap-3 border-neutral-200 border-t px-4 py-2.5 text-sm ${
                      d.tipo === tipo ? 'bg-primary-50' : ''
                    }`}
                  >
                    <span className="text-neutral-900">
                      {tipos.find((t) => t.value === d.tipo)?.label ?? d.tipo}
                    </span>
                    <span className="whitespace-nowrap font-medium text-neutral-700 text-xs">
                      {TEXTO_ESTADO_PENDIENTE[d.estado]}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {total !== undefined ? (
            <p
              className="rounded-lg border border-neutral-200 bg-neutral-0 px-4 py-3 text-neutral-700 text-sm"
              data-testid="subir-documento-quedan"
            >
              {estaPendiente
                ? `Después de este ${quedan(total - 1)} en la flota.`
                : `Ahora ${quedan(total)} en la flota.`}
            </p>
          ) : null}
        </aside>
      </div>
    </>
  );
}
