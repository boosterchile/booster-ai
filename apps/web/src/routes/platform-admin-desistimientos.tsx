import { Button } from '@booster-ai/ui-components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { PlatformAdminFrame } from '../components/admin/PlatformAdminFrame.js';
import { ApiError, api } from '../lib/api-client.js';
import { fechaLarga, textoCausa } from '../lib/desistimiento.js';

/**
 * Desistimientos en el panel de plataforma (ADR-095 §4; decisiones 7 y 8 de
 * `.specs/asignacion-el-generador-elige`): el personal de Booster acredita o
 * rechaza la causa declarada, revierte una no presentación y ve qué empresas
 * están suspendidas.
 */
export function PlatformAdminDesistimientosRoute() {
  return (
    <ProtectedRoute meRequirement="skip">
      {() => (
        <PlatformAdminFrame volver={{ to: '/app/platform-admin', label: 'Volver' }}>
          <h1 className="font-bold text-3xl text-neutral-900 tracking-tight">Desistimientos</h1>
          <p className="mt-2 max-w-2xl text-neutral-600 text-sm">
            Los desistimientos tardíos y las causas declaradas de los últimos 90 días. Una causa
            pendiente no cuenta hasta que la resuelvas: acreditada, no cuenta; rechazada, cuenta
            para la suspensión de la empresa.
          </p>
          <Desistimientos />
        </PlatformAdminFrame>
      )}
    </ProtectedRoute>
  );
}

interface Fila {
  id: string;
  tracking_code: string;
  origen: string;
  destino: string;
  empresa: { id: string; nombre: string };
  desistido_en: string;
  tardio: boolean;
  no_presentacion: boolean;
  causa: string | null;
  causa_detalle: string | null;
  tiene_respaldo: boolean;
  resolucion: 'pendiente' | 'acreditada' | 'rechazada' | null;
  resuelto_en: string | null;
}

interface Respuesta {
  desistimientos: Fila[];
  suspensiones: Array<{ empresa: { id: string; nombre: string }; hasta: string }>;
}

const CLAVE = ['admin', 'plataforma', 'desistimientos'] as const;

function tipo(f: Fila): string {
  if (f.no_presentacion) {
    return 'No se presentó';
  }
  return f.tardio ? 'Tardío' : 'A tiempo';
}

function estado(f: Fila): string {
  if (f.no_presentacion) {
    return f.resolucion === 'acreditada' ? 'Revertida: no cuenta' : 'Cuenta dos';
  }
  if (f.resolucion === 'pendiente') {
    return 'Causa por resolver';
  }
  if (f.resolucion === 'acreditada') {
    return 'Causa acreditada: no cuenta';
  }
  if (f.resolucion === 'rechazada') {
    return 'Causa rechazada: cuenta';
  }
  return f.tardio ? 'Sin causa: cuenta' : 'No cuenta';
}

function Desistimientos() {
  const queryClient = useQueryClient();
  const [aviso, setAviso] = useState<string | null>(null);
  const listaQ = useQuery({
    queryKey: CLAVE,
    queryFn: async () => await api.get<Respuesta>('/admin/plataforma/desistimientos'),
  });
  const resolver = useMutation({
    mutationFn: async (v: { id: string; resolucion: 'acreditada' | 'rechazada' }) =>
      await api.post(`/admin/plataforma/desistimientos/${v.id}/resolver`, {
        resolucion: v.resolucion,
      }),
    onSuccess: (_r, v) => {
      setAviso(
        v.resolucion === 'acreditada' ? 'Quedó acreditada: no cuenta.' : 'Quedó rechazada: cuenta.',
      );
      void queryClient.invalidateQueries({ queryKey: CLAVE });
    },
    onError: (err) => {
      setAviso(
        err instanceof ApiError && err.code === 'no_resoluble'
          ? 'Ese desistimiento ya estaba resuelto. Actualizamos la lista.'
          : 'No se pudo guardar la resolución. Intenta de nuevo.',
      );
      void queryClient.invalidateQueries({ queryKey: CLAVE });
    },
  });
  const verRespaldo = useMutation({
    mutationFn: async (id: string) => {
      const blob = await api.getBlob(`/admin/plataforma/desistimientos/${id}/evidencia`);
      window.open(URL.createObjectURL(blob), '_blank', 'noopener');
    },
    onError: () => setAviso('No se pudo abrir el respaldo.'),
  });

  if (listaQ.isLoading) {
    return (
      <p className="mt-6 flex items-center gap-2 text-neutral-600 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Cargando los desistimientos…
      </p>
    );
  }
  if (listaQ.error) {
    return (
      <p role="alert" className="mt-6 rounded-md bg-danger-50 p-3 text-danger-700 text-sm">
        No se pudieron leer los desistimientos: {listaQ.error.message}
      </p>
    );
  }
  const filas = listaQ.data?.desistimientos ?? [];
  const suspensiones = listaQ.data?.suspensiones ?? [];

  return (
    <div className="mt-6 space-y-8">
      {aviso ? (
        <output className="block rounded-md bg-neutral-100 p-3 text-neutral-800 text-sm">
          {aviso}
        </output>
      ) : null}

      <section aria-labelledby="suspensiones-vigentes">
        <h2 id="suspensiones-vigentes" className="font-semibold text-lg text-neutral-900">
          Empresas suspendidas
        </h2>
        {suspensiones.length === 0 ? (
          <p className="mt-2 text-neutral-600 text-sm">Ninguna empresa está suspendida.</p>
        ) : (
          <ul className="mt-2 space-y-1 text-neutral-800 text-sm" data-testid="suspensiones">
            {suspensiones.map((s) => (
              <li key={s.empresa.id}>
                {s.empresa.nombre}: sin cargas de Booster Spot hasta el {fechaLarga(s.hasta)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="lista-desistimientos">
        <h2 id="lista-desistimientos" className="font-semibold text-lg text-neutral-900">
          Desistimientos
        </h2>
        {filas.length === 0 ? (
          <p className="mt-2 rounded-lg border border-neutral-300 border-dashed p-6 text-center text-neutral-600 text-sm">
            No hay desistimientos tardíos ni causas declaradas en los últimos 90 días.
          </p>
        ) : (
          <div className="mt-2 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-neutral-50 text-neutral-600 text-xs uppercase tracking-wider">
                <tr>
                  <th className="px-3 py-2 font-medium">Empresa</th>
                  <th className="px-3 py-2 font-medium">Carga</th>
                  <th className="px-3 py-2 font-medium">Cuándo</th>
                  <th className="px-3 py-2 font-medium">Tipo</th>
                  <th className="px-3 py-2 font-medium">Causa</th>
                  <th className="px-3 py-2 font-medium">Estado</th>
                  <th className="px-3 py-2 font-medium">
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {filas.map((f) => (
                  <tr key={f.id} data-testid="fila-desistimiento">
                    <td className="px-3 py-2 text-neutral-900">{f.empresa.nombre}</td>
                    <td className="px-3 py-2 text-neutral-800">
                      <span className="font-medium">{f.tracking_code}</span>
                      <span className="block text-neutral-600 text-xs">
                        {f.origen} → {f.destino}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-neutral-800">{fechaLarga(f.desistido_en)}</td>
                    <td className="px-3 py-2 text-neutral-800">{tipo(f)}</td>
                    <td className="px-3 py-2 text-neutral-800">
                      {textoCausa(f.causa) ?? 'Sin causa'}
                      {f.causa_detalle ? (
                        <span className="block text-neutral-600 text-xs">{f.causa_detalle}</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-neutral-800">{estado(f)}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap justify-end gap-2">
                        {f.tiene_respaldo && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => verRespaldo.mutate(f.id)}
                            aria-label={`Ver el respaldo de ${f.tracking_code}`}
                          >
                            Ver respaldo
                          </Button>
                        )}
                        {f.resolucion === 'pendiente' && (
                          <>
                            <Button
                              size="sm"
                              disabled={resolver.isPending}
                              onClick={() =>
                                resolver.mutate({ id: f.id, resolucion: 'acreditada' })
                              }
                              aria-label={`Acreditar la causa de ${f.tracking_code}`}
                            >
                              Acreditar
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={resolver.isPending}
                              onClick={() => resolver.mutate({ id: f.id, resolucion: 'rechazada' })}
                              aria-label={`Rechazar la causa de ${f.tracking_code}`}
                            >
                              Rechazar
                            </Button>
                          </>
                        )}
                        {f.no_presentacion && f.resolucion === null && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={resolver.isPending}
                            onClick={() => resolver.mutate({ id: f.id, resolucion: 'acreditada' })}
                            aria-label={`Revertir la no presentación de ${f.tracking_code}`}
                          >
                            Revertir
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
