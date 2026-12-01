import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ApiError, api } from '../../lib/api-client.js';
import {
  type DesistimientoDto,
  type SuspensionDto,
  estadoEnPalabras,
  fechaLarga,
  textoCausa,
} from '../../lib/desistimiento.js';
import { useEmpresaScope } from '../../lib/empresa-activa.js';

/**
 * Los desistimientos de la empresa transportista en los últimos 90 días
 * (ADR-095 §4; `.specs/asignacion-el-generador-elige`, frente 4): si está
 * suspendida y hasta cuándo, el estado de cada uno y, con causa declarada,
 * dónde subir el respaldo dentro de 24 horas.
 *
 * No ocupa lugar si la empresa no tiene desistimientos ni suspensión.
 */
interface Respuesta {
  suspension: SuspensionDto;
  desistimientos: Array<DesistimientoDto & { puede_subir_respaldo: boolean }>;
}

function mensajeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'fuera_de_plazo') {
      return 'Ya pasaron las 24 horas para subir el respaldo.';
    }
    if (err.code === 'file_too_large') {
      return 'La imagen pesa más de 8 MB. Sube una más liviana.';
    }
    if (err.code === 'mime_not_allowed' || err.code === 'file_type_not_allowed') {
      return 'Sube una foto en JPEG o PNG.';
    }
  }
  return 'No pudimos guardar el respaldo. Intenta de nuevo.';
}

export function MisDesistimientos() {
  const scope = useEmpresaScope();
  const clave = scope.key('desistimientos', 'empresa');
  const q = useQuery({
    queryKey: clave,
    queryFn: async () => await api.get<Respuesta>('/assignments/desistimientos'),
  });
  // Una respuesta con otra forma (un api anterior) cuenta como vacía.
  const desistimientos = Array.isArray(q.data?.desistimientos) ? q.data.desistimientos : [];
  const suspendidaHasta = fechaLarga(q.data?.suspension?.hasta);
  if (desistimientos.length === 0 && !suspendidaHasta) {
    return null;
  }

  return (
    <section
      aria-labelledby="mis-desistimientos"
      className="mt-8 rounded-lg border border-neutral-200 bg-white p-5"
      data-testid="mis-desistimientos"
    >
      <h2 id="mis-desistimientos" className="font-semibold text-lg text-neutral-900">
        Desistimientos de los últimos 90 días
      </h2>
      {suspendidaHasta && (
        <p
          role="alert"
          className="mt-2 rounded-md bg-danger-50 p-3 text-danger-900 text-sm"
          data-testid="empresa-suspendida"
        >
          Tu empresa no recibe cargas de Booster Spot hasta el {suspendidaHasta}
          {q.data?.suspension.en_revision ? ', y Booster está revisando la cuenta' : ''}. Los viajes
          que ya tienes asignados siguen igual.
        </p>
      )}
      <ul className="mt-3 divide-y divide-neutral-100">
        {desistimientos.map((d) => (
          <Desistimiento key={d.id} d={d} clave={clave} />
        ))}
      </ul>
    </section>
  );
}

function Desistimiento({
  d,
  clave,
}: {
  d: Respuesta['desistimientos'][number];
  clave: readonly unknown[];
}) {
  const queryClient = useQueryClient();
  const inputId = useId();
  const [error, setError] = useState<string | null>(null);
  const subir = useMutation({
    mutationFn: async (archivo: File) => {
      const form = new FormData();
      form.append('file', archivo);
      return await api.postForm(`/assignments/desistimientos/${d.id}/evidencia`, form);
    },
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: clave });
    },
    onError: (err) => setError(mensajeError(err)),
  });
  const causa = textoCausa(d.causa);

  return (
    <li className="py-3 text-sm" data-testid="desistimiento">
      <p className="font-medium text-neutral-900">
        {d.tracking_code} · {d.origen} → {d.destino}
      </p>
      <p className="mt-0.5 text-neutral-600 text-xs">
        {fechaLarga(d.desistido_en)}
        {causa ? ` · ${causa}` : ''}
      </p>
      <p className="mt-1 text-neutral-800">{estadoEnPalabras(d)}</p>
      {d.puede_subir_respaldo && (
        <div className="mt-2">
          <label htmlFor={inputId} className="block font-medium text-neutral-900">
            {d.tiene_respaldo ? 'Reemplazar el respaldo' : 'Subir el respaldo'} (foto JPEG o PNG)
          </label>
          <input
            id={inputId}
            type="file"
            accept="image/jpeg,image/png"
            disabled={subir.isPending}
            onChange={(e) => {
              const archivo = e.target.files?.[0];
              if (archivo) {
                subir.mutate(archivo);
              }
              e.target.value = '';
            }}
            className="mt-1 block w-full text-neutral-800 text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-neutral-300 file:bg-white file:px-3 file:py-2 file:font-medium"
          />
          {subir.isPending && <p className="mt-1 text-neutral-600">Subiendo…</p>}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-1 text-danger-700">
          {error}
        </p>
      )}
    </li>
  );
}
