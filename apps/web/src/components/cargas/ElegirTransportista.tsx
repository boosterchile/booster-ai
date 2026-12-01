import { Button, FootprintSeal } from '@booster-ai/ui-components';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Hourglass, Truck } from 'lucide-react';
import { useState } from 'react';
import { ApiError, api } from '../../lib/api-client.js';
import { plazoEnPalabras } from '../../lib/postulacion.js';

/**
 * «Elegir transportista» (maqueta `GeneradorElegir`; ADR-095 §2 y decisión 4;
 * `.specs/asignacion-el-generador-elige`, frente 3). El generador ve a quienes
 * postularon, en el orden del matching, con lo que le sirve para decidir, y
 * elige a uno. Elegir asigna el viaje: pide confirmar.
 *
 * En «Pido ofertas» (ADR-095 §3; frente 6) cada postulante trae el precio del
 * viaje de su oferta, que es lo que pagaría el generador. El orden sigue
 * siendo el del matching y la lista se puede ordenar por precio (decisión 4).
 */
export interface PostulanteDto {
  oferta_id: string;
  empresa_id: string;
  empresa_nombre: string;
  orden: number;
  viajes_en_booster: number;
  desistimientos_tardios: number;
  retorno_con_carga: boolean | null;
  anticipo_huella: { presentacion: 'medido_teltonika' | 'estimado'; frase: string } | null;
  postulado_en: string | null;
  /** Solo «Pido ofertas»: precio del viaje de esta oferta, sin IVA. */
  precio_viaje_clp?: number;
}

function pesos(n: number): string {
  return `$ ${n.toLocaleString('es-CL')}`;
}

interface PostulantesResponse {
  estado: string;
  forma_asignacion: string;
  plazo_eleccion_hasta: string | null;
  postulantes: PostulanteDto[];
}

function veces(n: number, singular: string, plural: string): string {
  return n === 1 ? `1 ${singular}` : `${n.toLocaleString('es-CL')} ${plural}`;
}

function mensajeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'trip_no_elegible') {
      return 'Esta carga ya no espera una elección. Actualizamos sus datos.';
    }
    if (err.code === 'postulacion_no_encontrada') {
      return 'Ese transportista retiró su postulación. Elige entre los que siguen.';
    }
  }
  return 'No pudimos registrar tu elección. Intenta de nuevo.';
}

export function ElegirTransportista({
  tripId,
  puedeElegir,
}: {
  tripId: string;
  /** Dueño, administrador o despachador de la generadora (ADR-095 §5). */
  puedeElegir: boolean;
}) {
  const queryClient = useQueryClient();
  const [porConfirmar, setPorConfirmar] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [porPrecio, setPorPrecio] = useState(false);

  const postulantesQ = useQuery({
    queryKey: ['cargas', tripId, 'postulantes'],
    queryFn: async () =>
      await api.get<PostulantesResponse>(`/trip-requests-v2/${tripId}/postulantes`),
    refetchInterval: 30_000,
  });

  const elegir = useMutation({
    mutationFn: async (ofertaId: string) =>
      await api.post(`/trip-requests-v2/${tripId}/elegir`, { oferta_id: ofertaId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['cargas'] });
    },
    onError: (err) => {
      setPorConfirmar(null);
      setError(mensajeError(err));
      void queryClient.invalidateQueries({ queryKey: ['cargas'] });
    },
  });

  const datos = postulantesQ.data;
  const plazo = plazoEnPalabras(datos?.plazo_eleccion_hasta);
  const enOrden = datos?.postulantes ?? [];
  const conPrecio = datos?.forma_asignacion === 'pido_ofertas';
  // El más barato primero; a igual precio, el orden del matching.
  const postulantes =
    conPrecio && porPrecio
      ? [...enOrden].sort(
          (a, b) =>
            (a.precio_viaje_clp ?? Number.POSITIVE_INFINITY) -
              (b.precio_viaje_clp ?? Number.POSITIVE_INFINITY) || a.orden - b.orden,
        )
      : enOrden;

  return (
    <section
      aria-labelledby="elegir-transportista"
      className="rounded-lg border border-primary-200 bg-white p-5 shadow-sm"
      data-testid="elegir-transportista"
    >
      <h2 id="elegir-transportista" className="font-semibold text-lg text-neutral-900">
        Elegir transportista
      </h2>
      {datos && (
        <p className="mt-1 flex items-start gap-1.5 text-neutral-700 text-sm">
          <Hourglass className="mt-0.5 h-4 w-4 shrink-0 text-warning-700" aria-hidden />
          <span>
            {postulantes.length === 0
              ? conPrecio
                ? 'Todavía no llegan ofertas. Te mostramos aquí la de cada transportista, con su precio.'
                : 'Todavía nadie postuló. Te mostramos aquí a cada transportista que acepte tu precio.'
              : conPrecio
                ? `${veces(postulantes.length, 'transportista hizo su oferta', 'transportistas hicieron su oferta')}. El precio de cada una es lo que pagas por el viaje, sin IVA. Elige a quién le asignas la carga.`
                : `${veces(postulantes.length, 'transportista postuló', 'transportistas postularon')}. Elige a quién le asignas la carga.`}
            {plazo ? ` Puedes elegir hasta el ${plazo}.` : ''}
          </span>
        </p>
      )}

      {postulantesQ.isLoading && <p className="mt-4 text-neutral-500 text-sm">Cargando…</p>}
      {postulantesQ.isError && (
        <p role="alert" className="mt-4 text-danger-700 text-sm">
          No pudimos cargar a los postulantes. Recarga la página.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-4 text-danger-700 text-sm">
          {error}
        </p>
      )}

      {conPrecio && postulantes.length > 1 && (
        <label className="mt-4 flex min-h-11 w-fit cursor-pointer items-center gap-2 text-neutral-800 text-sm">
          <input
            type="checkbox"
            checked={porPrecio}
            onChange={(e) => setPorPrecio(e.target.checked)}
            className="h-4 w-4 accent-primary-600"
          />
          Ordenar por precio, el más bajo primero
        </label>
      )}

      {postulantes.length > 0 && (
        <ol className="mt-4 space-y-3">
          {postulantes.map((p) => (
            <li
              key={p.oferta_id}
              className="rounded-md border border-neutral-200 p-4"
              data-testid="postulante"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-semibold text-neutral-900">
                    <Truck className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden />
                    <span className="break-words">{p.empresa_nombre}</span>
                  </p>
                  {p.precio_viaje_clp != null && (
                    <p className="mt-1 text-neutral-900" data-testid="postulante-precio">
                      <span className="font-bold text-xl">{pesos(p.precio_viaje_clp)}</span>{' '}
                      <span className="text-neutral-600 text-xs">precio del viaje, sin IVA</span>
                    </p>
                  )}
                  <ul className="mt-2 space-y-1 text-neutral-700 text-sm">
                    <li>
                      {p.viajes_en_booster === 0
                        ? 'Sin viajes entregados en Booster todavía'
                        : `${veces(p.viajes_en_booster, 'viaje entregado', 'viajes entregados')} en Booster`}
                    </li>
                    <li>
                      {p.desistimientos_tardios === 0
                        ? 'Sin desistimientos tardíos en los últimos 90 días'
                        : `${veces(p.desistimientos_tardios, 'desistimiento tardío', 'desistimientos tardíos')} en los últimos 90 días`}
                    </li>
                    {p.retorno_con_carga === true && (
                      <li className="flex items-center gap-1.5">
                        <ArrowLeftRight className="h-3.5 w-3.5 text-primary-700" aria-hidden />
                        Retorno con carga: ya tiene un camión yendo hacia tu origen
                      </li>
                    )}
                  </ul>
                  {p.anticipo_huella && (
                    <p className="mt-2 flex flex-wrap items-center gap-2 text-neutral-700 text-xs">
                      <FootprintSeal presentacion={p.anticipo_huella.presentacion} />
                      <span>{p.anticipo_huella.frase}</span>
                    </p>
                  )}
                </div>
                {puedeElegir &&
                  (porConfirmar === p.oferta_id ? (
                    <div className="flex flex-col items-end gap-2">
                      <p className="max-w-xs text-right text-neutral-700 text-sm">
                        Al elegir, el viaje queda asignado a {p.empresa_nombre}
                        {p.precio_viaje_clp != null
                          ? ` por ${pesos(p.precio_viaje_clp)} más IVA`
                          : ''}{' '}
                        y las demás postulaciones quedan sin efecto.
                      </p>
                      <div className="flex gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            setError(null);
                            elegir.mutate(p.oferta_id);
                          }}
                          disabled={elegir.isPending}
                        >
                          {elegir.isPending ? 'Asignando…' : 'Sí, elegir'}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setPorConfirmar(null)}>
                          Volver
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      aria-label={`Elegir a ${p.empresa_nombre}`}
                      onClick={() => setPorConfirmar(p.oferta_id)}
                      disabled={elegir.isPending}
                    >
                      Elegir
                    </Button>
                  ))}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
