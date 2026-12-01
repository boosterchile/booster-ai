import { Button } from '@booster-ai/ui-components';
import { Inbox, RefreshCw } from 'lucide-react';
import { EmptyState } from '../components/EmptyState.js';
import { Layout } from '../components/Layout.js';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { ServicioNoActivo } from '../components/ServicioNoActivo.js';
import { OfferCard } from '../components/offers/OfferCard.js';
import { PostulacionCard } from '../components/offers/PostulacionCard.js';
import { ViajeAbiertoCard } from '../components/offers/ViajeAbiertoCard.js';
import { VoiceAcceptOfferControl } from '../components/offers/VoiceAcceptOfferControl.js';
import { RetornosConCarga, useRetornosDelMes } from '../components/retornos/RetornosDelMes.js';
import { useViajesAbiertos } from '../hooks/use-marketplace.js';
import type { MeResponse } from '../hooks/use-me.js';
import { useOffersMine } from '../hooks/use-offers.js';
import { flagsDe } from '../lib/capacidades.js';
import { esPostulacion, pideOfertas } from '../lib/postulacion.js';

type MeOnboarded = Extract<MeResponse, { needs_onboarding: false }>;

/**
 * /app/ofertas — pantalla principal carrier.
 *
 * Lista offers pending del carrier activo con polling 30s. Si la empresa
 * activa no es carrier, redirige al dashboard general (no debería pasar
 * porque el menu condiciona la entrada).
 */
export function OfertasRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => {
        if (ctx.kind !== 'onboarded') {
          return null;
        }
        // servicios-por-empresa: transportista sin ofertas de carga.
        const empresa = ctx.me.active_membership?.empresa;
        if (empresa?.is_transportista && !flagsDe(ctx.me).ofertasCarga) {
          return <ServicioNoActivo me={ctx.me} titulo="Ofertas de Booster Spot" />;
        }
        return <OfertasPage me={ctx.me} />;
      }}
    </ProtectedRoute>
  );
}

function OfertasPage({ me }: { me: MeOnboarded }) {
  const activeEmpresa = me.active_membership?.empresa;
  const isCarrier = activeEmpresa?.is_transportista ?? false;
  // CHEQUEOS_REEMPLAZADOS ofertas-voz: antes role === dueno && tiene_ficha_conductor.
  const flags = flagsDe(me);
  const veTarjetaVoz = flags.aceptarPorVoz;

  const offersQuery = useOffersMine({ enabled: isCarrier });
  // ADR-095: postulaciones que esperan la elección del generador.
  const postuladasQuery = useOffersMine({ status: 'postulada', enabled: isCarrier });
  // Se filtra por estado además de pedirlo: la lista nunca mezcla estados.
  const postuladas = (postuladasQuery.data?.offers ?? []).filter((o) => o.status === 'postulada');
  // Postulaciones que el generador no eligió: el transportista tiene que saberlo.
  const reemplazadasQuery = useOffersMine({ status: 'reemplazada', enabled: isCarrier });
  const noElegidas = (reemplazadasQuery.data?.offers ?? [])
    .filter(
      (o) => o.status === 'reemplazada' && esPostulacion(o.trip_request) && o.responded_at !== null,
    )
    .slice(0, 5);
  // BARH-23: cargas en zona sin oferta propia (marketplace abierto).
  const abiertosQuery = useViajesAbiertos({ enabled: isCarrier && flags.aceptarOferta });
  // `.specs/retornos-vacios`, salida 4: el pie con los retornos con carga del mes.
  const retornos = useRetornosDelMes({ enabled: isCarrier });

  return (
    <Layout me={me} title="Ofertas de Booster Spot">
      {/* Header de página: en mobile stack vertical (título arriba,
          descripción debajo, botones full-width). En sm+ vuelve al
          layout horizontal compacto. Antes era flex row fijo y
          comprimía el título a 2 líneas cortadas. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-bold text-2xl text-neutral-900 tracking-tight sm:text-3xl">
            Ofertas de Booster Spot
          </h1>
          <p className="mt-1 text-neutral-600 text-sm">
            Cargas disponibles para tu empresa. Las ofertas expiran en 1 hora. También puedes
            reclamar cargas de tu zona que el matching no te ofreció.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          <Button
            variant="secondary"
            onClick={() => {
              void offersQuery.refetch();
              void abiertosQuery.refetch();
            }}
            disabled={offersQuery.isFetching || abiertosQuery.isFetching}
          >
            <RefreshCw
              className={`h-4 w-4 ${offersQuery.isFetching || abiertosQuery.isFetching ? 'animate-spin' : ''}`}
              aria-hidden
            />
            {offersQuery.isFetching || abiertosQuery.isFetching ? 'Actualizando…' : 'Actualizar'}
          </Button>
        </div>
      </div>

      {!isCarrier && (
        <output className="mt-6 block rounded-md border border-warning-500/30 bg-warning-50 p-4 text-sm text-warning-700">
          Tu empresa <strong>{activeEmpresa?.legal_name}</strong> no opera como carrier. Esta vista
          es solo para empresas transportistas. Si quieres activar este modo, contacta a{' '}
          <a
            href="mailto:soporte@boosterchile.com"
            className="font-medium text-warning-700 underline"
          >
            soporte@boosterchile.com
          </a>
          .
        </output>
      )}

      {isCarrier && offersQuery.isLoading && (
        <div className="mt-10 text-center text-neutral-500 text-sm">Cargando ofertas…</div>
      )}

      {isCarrier && offersQuery.isError && (
        <output className="mt-6 block rounded-md border border-danger-500/30 bg-danger-50 p-4 text-danger-700 text-sm">
          No pudimos cargar las ofertas. Intenta actualizar.
        </output>
      )}

      {isCarrier && offersQuery.data && offersQuery.data.offers.length === 0 && (
        <div className="mt-10">
          <EmptyState
            icon={<Inbox className="h-10 w-10" aria-hidden />}
            title="No hay ofertas activas ahora"
            description="Cuando un generador de carga publique una compatible con tus zonas y vehículos, la verás aquí. Mantenemos esta vista actualizada cada 30 segundos."
          />
        </div>
      )}

      {isCarrier && offersQuery.data && offersQuery.data.offers.length > 0 && (
        <div className="mt-6 space-y-4">
          {/* Voz solo con rol dueno y ficha propia en conductores, y
                  con exactamente 1 oferta pendiente (con más, «aceptar»
                  sería ambiguo). Los botones Aceptar/Rechazar no usan
                  este gate. */}
          {veTarjetaVoz &&
            offersQuery.data.offers.length === 1 &&
            offersQuery.data.offers[0] &&
            // «Pido ofertas» necesita un precio escrito: por voz no se postula.
            !pideOfertas(offersQuery.data.offers[0].trip_request) && (
              <VoiceAcceptOfferControl
                offerId={offersQuery.data.offers[0].id}
                trackingCode={offersQuery.data.offers[0].trip_request.tracking_code}
              />
            )}
          {offersQuery.data.offers.map((o) => (
            <OfferCard key={o.id} offer={o} puedeDecidir={flags.aceptarOferta} />
          ))}
        </div>
      )}

      {isCarrier && postuladas.length + noElegidas.length > 0 && (
        <section className="mt-10" aria-labelledby="postulaciones-titulo">
          <h2
            id="postulaciones-titulo"
            className="font-semibold text-lg text-neutral-900 tracking-tight"
          >
            Tus postulaciones
          </h2>
          <p className="mt-1 text-neutral-600 text-sm">
            Cargas en que el generador elige entre quienes postularon. Si te elige, el viaje aparece
            en tus servicios.
          </p>
          <div className="mt-4 space-y-4">
            {postuladas.map((o) => (
              <PostulacionCard key={o.id} offer={o} puedeDecidir={flags.aceptarOferta} />
            ))}
          </div>
          {noElegidas.length > 0 && (
            <ul className="mt-4 divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white">
              {noElegidas.map((o) => (
                <li key={o.id} className="px-4 py-3 text-sm" data-testid="postulacion-no-elegida">
                  <span className="font-mono text-neutral-500 text-xs">
                    {o.trip_request.tracking_code}
                  </span>
                  <span className="block text-neutral-900">
                    {o.trip_request.origin_address_raw} → {o.trip_request.destination_address_raw}
                  </span>
                  <span className="block text-neutral-600">
                    El generador eligió a otro transportista. Tu postulación quedó sin efecto y sin
                    costo.
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {isCarrier && flags.aceptarOferta && (
        <section className="mt-10" aria-labelledby="marketplace-abiertos-titulo">
          <h2
            id="marketplace-abiertos-titulo"
            className="font-semibold text-lg text-neutral-900 tracking-tight"
          >
            Otras cargas en tu zona
          </h2>
          <p className="mt-1 text-neutral-600 text-sm">
            Cargas con ofertas abiertas que el matching no te envió. Puedes reclamarlas si puedes
            moverlas (p. ej. con un vehículo de tercero en tu flota).
          </p>
          {abiertosQuery.isLoading && (
            <div className="mt-4 text-neutral-500 text-sm">Cargando cargas de la zona…</div>
          )}
          {abiertosQuery.isError && (
            <output className="mt-4 block rounded-md border border-danger-500/30 bg-danger-50 p-4 text-danger-700 text-sm">
              No pudimos cargar las cargas de la zona.
            </output>
          )}
          {abiertosQuery.data && abiertosQuery.data.viajes.length === 0 && (
            <p className="mt-4 text-neutral-500 text-sm">No hay otras cargas reclamables ahora.</p>
          )}
          {abiertosQuery.data && abiertosQuery.data.viajes.length > 0 && (
            <div className="mt-4 space-y-4">
              {abiertosQuery.data.viajes.map((v) => (
                <ViajeAbiertoCard key={v.id} viaje={v} puedeReclamar={flags.aceptarOferta} />
              ))}
            </div>
          )}
        </section>
      )}

      {isCarrier && (
        <footer
          data-testid="ofertas-retornos"
          className="mt-10 border-neutral-200 border-t pt-4 empty:hidden"
        >
          <RetornosConCarga datos={retornos} />
        </footer>
      )}
    </Layout>
  );
}
