import {
  type ClavePasoPrimerViaje,
  type PrimerViajeRespuesta,
  primerViajeRespuestaSchema,
} from '@booster-ai/shared-schemas';
import { Badge, Card } from '@booster-ai/ui-components';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Check, ChevronRight } from 'lucide-react';
import { api } from '../../lib/api-client.js';
import { useEmpresaScope } from '../../lib/empresa-activa.js';

/**
 * «Tu primer viaje» (`.specs/frente4-alta-primer-viaje` §5). Va arriba del
 * Inicio de la empresa con los pasos hacia su primer viaje con certificado,
 * cada uno con su estado y el enlace a la pantalla donde se hace. Lee
 * `GET /me/primer-viaje`.
 *
 * No dibuja nada mientras carga, si la lectura falla o cuando el último paso
 * está hecho: una empresa que ya tiene su certificado ve su Inicio como antes.
 */

type DestinoPaso =
  | '/app/vehiculos/nuevo'
  | '/app/conductores/nuevo'
  | '/app/viajes-propios/nuevo'
  | '/app/viajes'
  | '/app/cargas/nueva'
  | '/app/cargas'
  | '/app/certificados';

interface TextoPaso {
  titulo: string;
  detalle: string;
  to: DestinoPaso;
}

const TEXTO_PASO: Record<ClavePasoPrimerViaje, TextoPaso> = {
  camion: {
    titulo: 'Registra un camión',
    detalle: 'Patente, tipo y capacidad.',
    to: '/app/vehiculos/nuevo',
  },
  conductor: {
    titulo: 'Suma a quien conduce',
    detalle: 'Le llega un código para activar su cuenta.',
    to: '/app/conductores/nuevo',
  },
  viaje: {
    titulo: 'Crea un viaje',
    detalle: 'Con su camión y quien lo conduce.',
    to: '/app/viajes-propios/nuevo',
  },
  certificado: {
    titulo: 'Entrégalo y recibe su certificado',
    detalle: 'Con la entrega, Booster emite la huella del viaje.',
    to: '/app/viajes',
  },
  carga: {
    titulo: 'Publica una carga',
    detalle: 'Retiro, entrega y fecha.',
    to: '/app/cargas/nueva',
  },
  tomada: {
    titulo: 'Un transportista la toma',
    detalle: 'Lo ves en Mis cargas.',
    to: '/app/cargas',
  },
};

/** El certificado del generador está en Certificados, no en Viajes. */
function textoDe(clave: ClavePasoPrimerViaje, tipo: PrimerViajeRespuesta['tipo']): TextoPaso {
  if (clave === 'certificado' && tipo === 'generador') {
    return {
      titulo: 'Recibe la carga y su certificado',
      detalle: 'Con la entrega, Booster emite la huella del viaje.',
      to: '/app/certificados',
    };
  }
  return TEXTO_PASO[clave];
}

/** La consulta. `staleTime: 0`: al volver de registrar un camión, el paso ya aparece hecho. */
export function usePrimerViaje(opts: { enabled: boolean }): PrimerViajeRespuesta | undefined {
  const scope = useEmpresaScope();
  return useQuery({
    queryKey: scope.key('primer-viaje'),
    queryFn: async () =>
      primerViajeRespuestaSchema.parse(await api.get<unknown>('/me/primer-viaje', scope.init)),
    enabled: opts.enabled,
    staleTime: 0,
  }).data;
}

/** El bloque, con la consulta. Solo para quien puede hacer los pasos (dueño o admin). */
export function PrimerViaje({ habilitado }: { habilitado: boolean }) {
  const datos = usePrimerViaje({ enabled: habilitado });
  if (!habilitado) {
    return null;
  }
  return <PrimerViajeVista datos={datos} />;
}

export function PrimerViajeVista({ datos }: { datos: PrimerViajeRespuesta | undefined }) {
  if (!datos || datos.completo) {
    return null;
  }
  const hechos = datos.pasos.filter((paso) => paso.hecho).length;
  return (
    <section
      data-testid="primer-viaje"
      aria-labelledby="primer-viaje-titulo"
      className="mb-6 min-w-0"
    >
      <Card className="border-primary-100">
        <div className="p-4 sm:p-5">
          <h2 id="primer-viaje-titulo" className="font-semibold text-lg text-neutral-900">
            Tu primer viaje
          </h2>
          <p className="mt-1 text-neutral-700 text-sm">
            {hechos} de {datos.pasos.length} pasos listos. Con tu primer certificado, este aviso se
            va.
          </p>
        </div>
        <ol className="divide-y divide-neutral-200 border-neutral-200 border-t">
          {datos.pasos.map((paso, i) => {
            const texto = textoDe(paso.clave, datos.tipo);
            return (
              <li
                key={paso.clave}
                data-testid={`primer-viaje-paso-${paso.clave}`}
                data-hecho={paso.hecho ? 'true' : 'false'}
              >
                <Link
                  to={texto.to}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-neutral-50"
                  style={{ minHeight: 'var(--touch-min)' }}
                >
                  {paso.hecho ? (
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-success-600 text-white">
                      <Check className="h-4 w-4" aria-hidden="true" />
                    </span>
                  ) : (
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-neutral-300 bg-neutral-0 font-semibold text-neutral-700 text-sm">
                      {i + 1}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span
                      className={
                        paso.hecho
                          ? 'block font-medium text-neutral-600'
                          : 'block font-medium text-neutral-900'
                      }
                    >
                      {texto.titulo}
                    </span>
                    <span className="mt-0.5 block text-neutral-600 text-sm">{texto.detalle}</span>
                  </span>
                  <Badge variant={paso.hecho ? 'success' : 'neutral'} className="shrink-0">
                    {paso.hecho ? 'Hecho' : 'Pendiente'}
                  </Badge>
                  <ChevronRight className="h-5 w-5 shrink-0 text-neutral-400" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ol>
      </Card>
    </section>
  );
}
