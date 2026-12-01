import { Button } from '@booster-ai/ui-components';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { ApiError, api } from '../../lib/api-client.js';
import {
  CAUSAS_DESISTIMIENTO,
  type CausaDesistimiento,
  type SuspensionDto,
  TEXTO_CAUSA,
  consecuenciaEnPalabras,
  seriaTardio,
} from '../../lib/desistimiento.js';

/**
 * «Desistir de este viaje» (ADR-095 §4; `.specs/asignacion-el-generador-elige`,
 * frente 4). Quien gestiona la transportista desiste de un viaje asignado
 * antes del retiro. Antes de confirmar ve lo que implica: a más de 2 horas
 * del retiro no tiene consecuencia; después cuenta como tardío.
 */
interface DesistirResponse {
  desistimiento: {
    id: string;
    tracking_code: string;
    tardio: boolean;
    motivo_tardio: string | null;
    causa: string | null;
    cuenta: boolean;
  };
  suspension: SuspensionDto;
  reemplazo_ofertado_a: number;
}

function mensajeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'not_desistible') {
      return 'Este viaje ya no se puede desistir: la carga ya fue retirada o el viaje cambió de estado.';
    }
    if (err.code === 'capability_denied') {
      return 'Solo quien gestiona la empresa puede desistir de un viaje.';
    }
  }
  return 'No pudimos registrar el desistimiento. Intenta de nuevo.';
}

export function DesistirDelViaje({
  assignmentId,
  trackingCode,
  inicioVentana,
}: {
  assignmentId: string;
  trackingCode: string;
  /** Inicio de la ventana de retiro: decide si desistir ahora es tardío. */
  inicioVentana: string | null | undefined;
}) {
  const queryClient = useQueryClient();
  const causaId = useId();
  const detalleId = useId();
  const [abierto, setAbierto] = useState(false);
  const [causa, setCausa] = useState<CausaDesistimiento | ''>('');
  const [detalle, setDetalle] = useState('');
  const [error, setError] = useState<string | null>(null);

  const desistir = useMutation({
    mutationFn: async () =>
      await api.post<DesistirResponse>(`/assignments/${assignmentId}/desistir`, {
        ...(causa ? { causa } : {}),
        ...(causa && detalle.trim() ? { causa_detalle: detalle.trim() } : {}),
      }),
    onSuccess: () => {
      setError(null);
      // El viaje ya no es de esta empresa: sus listas cambian. El detalle
      // abierto no se vuelve a pedir (respondería 404).
      void queryClient.invalidateQueries({
        predicate: (q) =>
          q.queryKey.includes('assignments') || q.queryKey.includes('desistimientos'),
      });
    },
    onError: (err) => setError(mensajeError(err)),
  });

  if (desistir.data) {
    const r = desistir.data;
    return (
      <output
        className="block border-warning-200 border-b bg-warning-50 px-4 py-4 text-neutral-900 text-sm"
        data-testid="desistimiento-registrado"
      >
        <p className="font-semibold">Desististe del viaje {r.desistimiento.tracking_code}.</p>
        <p className="mt-1">
          {consecuenciaEnPalabras({
            tardio: r.desistimiento.tardio,
            cuenta: r.desistimiento.cuenta,
            suspension: r.suspension,
          })}
        </p>
        <p className="mt-1">La carga ya volvió a buscar transportista.</p>
        <Link to="/app/viajes" className="mt-2 inline-block font-medium text-primary-700 underline">
          Ir a mis viajes
        </Link>
      </output>
    );
  }

  const tardio = seriaTardio(inicioVentana, new Date());

  if (!abierto) {
    return (
      <div className="border-neutral-200 border-b bg-white px-4 py-3">
        <Button variant="secondary" size="sm" onClick={() => setAbierto(true)}>
          Desistir de este viaje
        </Button>
      </div>
    );
  }

  return (
    <section
      aria-label={`Desistir del viaje ${trackingCode}`}
      className="border-warning-200 border-b bg-warning-50 px-4 py-4 text-sm"
      data-testid="desistir-del-viaje"
    >
      <h2 className="font-semibold text-neutral-900">Desistir del viaje {trackingCode}</h2>
      <p className="mt-1 text-neutral-800" data-testid="desistir-implica">
        {tardio
          ? 'Faltan menos de 2 horas para el retiro: desistir ahora cuenta como tardío. El primero en 90 días es un aviso; con el segundo tu empresa deja de recibir cargas de Booster Spot por 7 días, y con el tercero por 30.'
          : 'Faltan más de 2 horas para el retiro: desistir ahora no tiene consecuencia para tu empresa, salvo que el camión ya haya salido hacia el retiro.'}
      </p>
      <p className="mt-1 text-neutral-800">
        La carga vuelve a buscar transportista con las mismas condiciones y no te la volvemos a
        ofrecer.
      </p>

      <div className="mt-3 grid max-w-xl grid-cols-1 gap-3">
        <div>
          <label htmlFor={causaId} className="block font-medium text-neutral-900">
            ¿Tienes una causa justificada?
          </label>
          <select
            id={causaId}
            value={causa}
            onChange={(e) => setCausa(e.target.value as CausaDesistimiento | '')}
            className="mt-1 block min-h-11 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-neutral-900"
          >
            <option value="">No</option>
            {CAUSAS_DESISTIMIENTO.map((c) => (
              <option key={c} value={c}>
                {TEXTO_CAUSA[c]}
              </option>
            ))}
          </select>
          {causa && (
            <p className="mt-1 text-neutral-700 text-xs">
              Tienes 24 horas para subir el respaldo desde «Mis viajes». Si Booster la acredita, el
              desistimiento no cuenta.
            </p>
          )}
        </div>
        {causa && (
          <div>
            <label htmlFor={detalleId} className="block font-medium text-neutral-900">
              Qué pasó (opcional)
            </label>
            <textarea
              id={detalleId}
              value={detalle}
              maxLength={500}
              rows={2}
              onChange={(e) => setDetalle(e.target.value)}
              className="mt-1 block w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-neutral-900"
            />
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-3 text-danger-700">
          {error}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="danger"
          size="sm"
          loading={desistir.isPending}
          onClick={() => desistir.mutate()}
        >
          Sí, desistir
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={desistir.isPending}
          onClick={() => {
            setAbierto(false);
            setError(null);
          }}
        >
          Volver
        </Button>
      </div>
    </section>
  );
}
