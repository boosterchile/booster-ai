import { useQuery } from '@tanstack/react-query';
import { Link, Navigate } from '@tanstack/react-router';
import { AlertTriangle, CheckCircle, Clock, ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { ChileanPlate } from '../components/ChileanPlate.js';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { api } from '../lib/api-client.js';
import { useEmpresaScope } from '../lib/empresa-activa.js';
import type { CumplimientoResponse, EstadoDocumentoPendiente } from '../lib/subir-documento.js';

const VEHICLE_DOC_LABELS: Record<string, string> = {
  revision_tecnica: 'Revisión técnica',
  permiso_circulacion: 'Permiso de circulación',
  soap: 'SOAP',
  padron: 'Padrón',
  seguro_carga: 'Seguro de carga',
  poliza_responsabilidad: 'Póliza responsabilidad civil',
  certificado_emisiones: 'Certificado de emisiones',
  otro: 'Otro',
};

const DRIVER_DOC_LABELS: Record<string, string> = {
  licencia_conducir: 'Licencia de conducir',
  curso_b6: 'Curso B6 (cargas peligrosas)',
  certificado_antecedentes: 'Certificado de antecedentes',
  examen_psicotecnico: 'Examen psicotécnico',
  hoja_vida_conductor: 'Hoja de vida del conductor',
  certificado_salud: 'Certificado de salud',
  otro: 'Otro',
};

type EstadoDocumento = EstadoDocumentoPendiente;

/** `/app/cumplimiento`: dirección anterior; lleva a la vista Documentos de Flota. */
export function CumplimientoRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) =>
        ctx.kind === 'onboarded' ? (
          <Navigate to="/app/flota" search={{ vista: 'documentos' }} replace />
        ) : null
      }
    </ProtectedRoute>
  );
}

/**
 * Documentos de camiones y conductores que están vencidos, faltan o vencen
 * pronto: la vista «Documentos» de `/app/flota`
 * (`.specs/frente5-fusion-pantallas` §1). Quien la monta ya comprobó que la
 * empresa es transportista. Con `puedeSubir`, cada fila lleva al formulario
 * que la resuelve (`.specs/frente7-flota-diaria` §2).
 */
export function PanelCumplimiento({ puedeSubir }: { puedeSubir: boolean }) {
  const scope = useEmpresaScope();
  const q = useQuery({
    queryKey: scope.key('cumplimiento'),
    queryFn: async () => await api.get<CumplimientoResponse>('/cumplimiento', scope.init),
  });

  return (
    <section aria-labelledby="documentos-titulo" data-testid="flota-documentos">
      <header className="flex items-start gap-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
          <ShieldAlert className="h-6 w-6" aria-hidden />
        </div>
        <div>
          <h2 id="documentos-titulo" className="font-semibold text-neutral-900 text-xl">
            Documentos de la flota
          </h2>
          <p className="mt-1 max-w-2xl text-neutral-600 text-sm">
            Documentos del vehículo (revisión técnica, permiso de circulación, SOAP) y del conductor
            (licencia, examen psicotécnico) que están <strong>vencidos</strong>, que{' '}
            <strong>faltan</strong>, que no tienen fecha o archivo, o que vencen en los próximos 30
            días. Mantenlos al día para evitar incidentes legales y multas.
          </p>
        </div>
      </header>

      {q.isLoading && <p className="mt-8 text-neutral-500">Cargando…</p>}
      {q.error && (
        <p className="mt-8 text-danger-700">Error al cargar el dashboard de cumplimiento.</p>
      )}

      {q.data && (
        <>
          <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-4">
            <SummaryCard
              title="Documentos pendientes"
              value={q.data.resumen.total_pendientes.toString()}
              icon={<ShieldAlert className="h-5 w-5 text-primary-700" aria-hidden />}
              tone="neutral"
              testId="cumplimiento-documentos-pendientes"
            />
            <SummaryCard
              title="Vencidos"
              value={q.data.resumen.vencidos.toString()}
              icon={<AlertTriangle className="h-5 w-5 text-danger-700" aria-hidden />}
              tone="danger"
            />
            <SummaryCard
              title="Por vencer (30 días)"
              value={q.data.resumen.por_vencer_30d.toString()}
              icon={<Clock className="h-5 w-5 text-amber-700" aria-hidden />}
              tone="warning"
            />
            <SummaryCard
              title="Faltan o incompletos"
              value={(q.data.resumen.faltantes + q.data.resumen.incompletos).toString()}
              icon={<ShieldAlert className="h-5 w-5 text-danger-700" aria-hidden />}
              tone="danger"
            />
          </div>

          {q.data.resumen.total_pendientes === 0 ? (
            <div className="mt-8 rounded-lg border border-success-200 bg-success-50/40 p-6 text-center">
              <CheckCircle className="mx-auto h-10 w-10 text-success-700" aria-hidden />
              <p className="mt-3 font-medium text-neutral-900">Todos los documentos están al día</p>
              <p className="mt-1 text-neutral-600 text-sm">
                Tu flota y conductores no tienen documentos pendientes de renovación.
              </p>
            </div>
          ) : (
            <>
              {q.data.vehiculos.length > 0 && (
                <section className="mt-10">
                  <h2 className="font-semibold text-neutral-900 text-xl">Vehículos</h2>
                  <div className="mt-3 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-sm">
                    <table className="min-w-full divide-y divide-neutral-200">
                      <thead className="bg-neutral-50">
                        <tr>
                          <Th>Patente</Th>
                          <Th>Documento</Th>
                          <Th>Estado</Th>
                          <Th>Vence</Th>
                          <Th>{''}</Th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100 bg-white">
                        {q.data.vehiculos.map((d) => (
                          <tr key={`${d.vehiculo_id}:${d.tipo}`} className="hover:bg-neutral-50">
                            <Td>
                              <ChileanPlate plate={d.plate} size="sm" />
                            </Td>
                            <Td>{VEHICLE_DOC_LABELS[d.tipo] ?? d.tipo}</Td>
                            <Td>
                              <EstadoBadge estado={d.estado} />
                            </Td>
                            <Td className="text-neutral-700 text-xs">
                              {d.fecha_vencimiento ?? '—'}
                            </Td>
                            <Td>
                              <AccionesFila
                                puedeSubir={puedeSubir}
                                subir={
                                  <Link
                                    to="/app/flota/documentos/subir"
                                    search={{ de: 'vehiculo', id: d.vehiculo_id, tipo: d.tipo }}
                                    aria-label={`Subir ${VEHICLE_DOC_LABELS[d.tipo] ?? d.tipo} de la patente ${d.plate}`}
                                    className={ENLACE_FILA}
                                  >
                                    Subir documento
                                  </Link>
                                }
                                ficha={
                                  <Link
                                    to="/app/vehiculos/$id"
                                    params={{ id: d.vehiculo_id }}
                                    aria-label={`Abrir ficha de la patente ${d.plate}`}
                                    className={ENLACE_FICHA}
                                  >
                                    Abrir ficha
                                  </Link>
                                }
                              />
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {q.data.conductores.length > 0 && (
                <section className="mt-10">
                  <h2 className="font-semibold text-neutral-900 text-xl">Conductores</h2>
                  <div className="mt-3 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-sm">
                    <table className="min-w-full divide-y divide-neutral-200">
                      <thead className="bg-neutral-50">
                        <tr>
                          <Th>Conductor</Th>
                          <Th>RUT</Th>
                          <Th>Documento</Th>
                          <Th>Estado</Th>
                          <Th>Vence</Th>
                          <Th>{''}</Th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100 bg-white">
                        {q.data.conductores.map((d) => (
                          <tr key={`${d.conductor_id}:${d.tipo}`} className="hover:bg-neutral-50">
                            <Td className="font-medium">{d.full_name}</Td>
                            <Td className="font-mono text-xs">{d.rut}</Td>
                            <Td>{DRIVER_DOC_LABELS[d.tipo] ?? d.tipo}</Td>
                            <Td>
                              <EstadoBadge estado={d.estado} />
                            </Td>
                            <Td className="text-neutral-700 text-xs">
                              {d.fecha_vencimiento ?? '—'}
                            </Td>
                            <Td>
                              <AccionesFila
                                puedeSubir={puedeSubir}
                                subir={
                                  <Link
                                    to="/app/flota/documentos/subir"
                                    search={{ de: 'conductor', id: d.conductor_id, tipo: d.tipo }}
                                    aria-label={`Subir ${DRIVER_DOC_LABELS[d.tipo] ?? d.tipo} de ${d.full_name}`}
                                    className={ENLACE_FILA}
                                  >
                                    Subir documento
                                  </Link>
                                }
                                ficha={
                                  <Link
                                    to="/app/conductores/$id"
                                    params={{ id: d.conductor_id }}
                                    aria-label={`Abrir ficha de ${d.full_name}`}
                                    className={ENLACE_FICHA}
                                  >
                                    Abrir ficha
                                  </Link>
                                }
                              />
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </>
          )}

          <p className="mt-8 text-neutral-500 text-xs">
            La columna «Estado» se calcula automáticamente y es la misma de Booster Fleet:{' '}
            <strong>Vencido</strong> si la fecha ya pasó, <strong>Falta el documento</strong> si un
            obligatorio no se ha subido, <strong>Por vencer</strong> si vence en los próximos 30
            días. «Subir documento» registra el documento nuevo con su fecha de vencimiento.
          </p>
        </>
      )}
    </section>
  );
}

const ENLACE_FILA = 'whitespace-nowrap font-medium text-primary-700 text-sm hover:underline';
const ENLACE_FICHA = 'whitespace-nowrap text-neutral-600 text-sm hover:underline';

/** «Subir documento» para quien puede escribir, y siempre el enlace a la ficha. */
function AccionesFila({
  puedeSubir,
  subir,
  ficha,
}: {
  puedeSubir: boolean;
  subir: ReactNode;
  ficha: ReactNode;
}) {
  return (
    <span className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1">
      {puedeSubir ? subir : null}
      {ficha}
    </span>
  );
}

function EstadoBadge({ estado }: { estado: EstadoDocumento }) {
  if (estado === 'faltante' || estado === 'sin_fecha' || estado === 'sin_archivo') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-danger-50 px-2 py-0.5 font-medium text-danger-700 text-xs">
        <AlertTriangle className="h-3 w-3" aria-hidden />
        {TEXTO_INCOMPLETO[estado]}
      </span>
    );
  }
  if (estado === 'vencido') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-danger-50 px-2 py-0.5 font-medium text-danger-700 text-xs">
        <AlertTriangle className="h-3 w-3" aria-hidden />
        Vencido
      </span>
    );
  }
  if (estado === 'por_vencer') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-medium text-amber-700 text-xs">
        <Clock className="h-3 w-3" aria-hidden />
        Por vencer
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-success-50 px-2 py-0.5 font-medium text-success-700 text-xs">
      <CheckCircle className="h-3 w-3" aria-hidden />
      Vigente
    </span>
  );
}

const TEXTO_INCOMPLETO = {
  faltante: 'Falta el documento',
  sin_fecha: 'Sin fecha de vencimiento',
  sin_archivo: 'Falta el archivo',
} as const;

function SummaryCard({
  title,
  value,
  icon,
  tone,
  testId,
}: {
  title: string;
  value: string;
  icon: ReactNode;
  tone: 'danger' | 'warning' | 'neutral';
  testId?: string;
}) {
  const toneClasses =
    tone === 'danger'
      ? 'border-danger-200 bg-danger-50/40'
      : tone === 'warning'
        ? 'border-amber-200 bg-amber-50/40'
        : 'border-neutral-200 bg-white';
  return (
    <div className={`rounded-lg border ${toneClasses} p-4 shadow-sm`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-neutral-500 text-xs uppercase tracking-wider">{title}</div>
          <div className="mt-1 font-bold text-3xl text-neutral-900" data-testid={testId}>
            {value}
          </div>
        </div>
        {icon}
      </div>
    </div>
  );
}

function Th({ children }: { children: ReactNode }) {
  return (
    <th className="px-4 py-2 text-left font-medium text-neutral-500 text-xs uppercase tracking-wider">
      {children}
    </th>
  );
}

function Td({ className = '', children }: { className?: string; children: ReactNode }) {
  return <td className={`px-4 py-3 text-neutral-800 text-sm ${className}`}>{children}</td>;
}
