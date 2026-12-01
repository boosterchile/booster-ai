import { MeasurementSeal } from '@booster-ai/ui-components';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '../../lib/api-client.js';
import { useEmpresaScope } from '../../lib/empresa-activa.js';
import { formatoKilometros } from '../../lib/formato-kilometros.js';

/**
 * Retornos vacíos y kilómetros vacíos evitados del mes
 * (`.specs/retornos-vacios`). Lee `GET /assignments/retornos-mes`.
 *
 * Es una estimación por geometría entre los viajes registrados en Booster:
 * toda cifra de kilómetros lleva el sello «Estimado», y el texto dice de dónde
 * sale (decisión R4 del PO). Sin dato no se escribe ninguna cifra: estas
 * piezas no muestran nunca «0 veces».
 */
const respuestaSchema = z.object({
  mes: z.string(),
  viajes_entregados: z.number(),
  retornos: z.object({
    con_carga: z.number(),
    vacios: z.number(),
    por_resolver: z.number(),
  }),
  km_vacios: z.number(),
  km_evitados: z.number(),
  km_evitados_spot: z.number(),
  ventana_horas: z.number(),
});

export type DatosRetornosDelMes = z.infer<typeof respuestaSchema>;

/** La consulta. Solo la pide una empresa transportista: el API la niega a las demás. */
export function useRetornosDelMes(opts: { enabled: boolean }): DatosRetornosDelMes | undefined {
  const scope = useEmpresaScope();
  return useQuery({
    queryKey: scope.key('assignments', 'retornos-mes'),
    queryFn: async () =>
      respuestaSchema.parse(await api.get<unknown>('/assignments/retornos-mes', scope.init)),
    enabled: opts.enabled,
  }).data;
}

/** Kilómetros de retorno con su sello: siempre «Estimado». */
function KilometrosEstimados({ km, testid }: { km: number; testid: string }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 align-middle">
      <span data-testid={testid} className="whitespace-nowrap font-medium text-neutral-900">
        unos {formatoKilometros(km)}
      </span>
      <MeasurementSeal kind="estimated" />
    </span>
  );
}

/**
 * La invitación con dato, para quien no tiene Booster Spot: cuántas veces
 * volvieron vacíos sus camiones. Sin retornos vacíos no dibuja nada, y quien
 * la usa deja la invitación de siempre, sin cifra.
 */
export function InvitacionRetornos({ datos }: { datos: DatosRetornosDelMes | undefined }) {
  const vacios = datos?.retornos.vacios ?? 0;
  if (!datos || vacios < 1) {
    return null;
  }
  return (
    <p data-testid="retornos-invitacion" className="text-neutral-700 text-sm">
      Según los viajes registrados en Booster, tus camiones volvieron vacíos{' '}
      <strong data-testid="retornos-vacios" className="font-medium text-neutral-900">
        {vacios === 1 ? '1 vez' : `${vacios} veces`}
      </strong>{' '}
      este mes: <KilometrosEstimados km={datos.km_vacios} testid="retornos-km-vacios" />. Con
      Booster Spot recibes ofertas para esos retornos.
    </p>
  );
}

/**
 * Para el servicio completo: cuántos viajes del mes fueron retornos con
 * carga, y cuánto de eso vino de Booster Spot (decisión R3). Sin retornos con
 * carga no dibuja nada.
 */
export function RetornosConCarga({ datos }: { datos: DatosRetornosDelMes | undefined }) {
  const conCarga = datos?.retornos.con_carga ?? 0;
  if (!datos || conCarga < 1) {
    return null;
  }
  return (
    <div data-testid="retornos-con-carga" className="text-neutral-700 text-sm">
      <p>
        Este mes{' '}
        <strong data-testid="retornos-con-carga-viajes" className="font-medium text-neutral-900">
          {conCarga === 1
            ? '1 de tus viajes fue un retorno con carga'
            : `${conCarga} de tus viajes fueron retornos con carga`}
        </strong>
        : <KilometrosEstimados km={datos.km_evitados} testid="retornos-km-evitados" /> que no
        hiciste vacío.
      </p>
      {datos.km_evitados_spot > 0 ? (
        <p className="mt-1">
          De esos,{' '}
          <KilometrosEstimados km={datos.km_evitados_spot} testid="retornos-km-evitados-spot" />{' '}
          vinieron de viajes de Booster Spot.
        </p>
      ) : null}
      <p className="mt-1 text-neutral-500 text-xs">Según los viajes registrados en Booster.</p>
    </div>
  );
}
