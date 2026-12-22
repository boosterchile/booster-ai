import {
  type ActividadVehiculo,
  RALENTI_MINUTOS_MINIMOS,
  type RalentiVehiculo,
  VENTANA_ACTIVIDAD_DIAS,
} from '@booster-ai/shared-schemas';
import { Link } from '@tanstack/react-router';
import { Timer } from 'lucide-react';
import type { ReactNode } from 'react';
import { Patente } from './etiqueta-severidad.js';
import { contar, formatoNumero } from './reglas.js';
import { useActividadFlota } from './use-actividad.js';

type ConRalenti = ActividadVehiculo & { ralenti: RalentiVehiculo };

function tieneRalenti(v: ActividadVehiculo): v is ConRalenti {
  return v.ralenti !== null;
}

/** Qué parte del tiempo de motor fue ralentí, en enteros. Null sin tiempo de motor. */
export function porcentajeRalenti(r: RalentiVehiculo): number | null {
  return r.horas_motor > 0 ? Math.round((r.horas / r.horas_motor) * 100) : null;
}

function Marco({ id, children }: { id: string; children: ReactNode }) {
  return (
    <section
      aria-labelledby={id}
      data-testid={id}
      className="overflow-hidden rounded-lg border border-neutral-200 bg-neutral-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <h2 id={id} className="flex items-center gap-2 font-semibold text-neutral-900">
          <Timer className="h-4 w-4" aria-hidden /> Ralentí
        </h2>
        <p className="text-neutral-600 text-xs">últimos {VENTANA_ACTIVIDAD_DIAS} días</p>
      </div>
      {children}
      <p className="border-neutral-200 border-t px-4 py-3 text-neutral-600 text-xs leading-relaxed">
        Tiempo detenido con el motor andando. Cuentan las detenciones de {RALENTI_MINUTOS_MINIMOS}{' '}
        minutos o más; pueden ser esperas de carga o descarga.
      </p>
    </section>
  );
}

function SinLeer() {
  return (
    <p className="border-neutral-200 border-t px-4 py-3 text-neutral-600 text-sm">
      No se pudo leer el ralentí. Recarga la página para intentarlo de nuevo.
    </p>
  );
}

/**
 * El ralentí de la flota, de mayor a menor. Mientras carga, o si ningún
 * camión dice si su motor andaba, el bloque no existe.
 */
export function RalentiFlota() {
  const { data, isError } = useActividadFlota();
  if (isError && !data) {
    return (
      <Marco id="ralenti-flota">
        <SinLeer />
      </Marco>
    );
  }
  const conLectura = (data?.vehiculos ?? []).filter(tieneRalenti);
  if (conLectura.length === 0) {
    return null;
  }
  const orden = [...conLectura].sort((a, b) => b.ralenti.horas - a.ralenti.horas);
  return (
    <Marco id="ralenti-flota">
      <ul>
        {orden.map(({ vehiculo_id, patente, ralenti }) => {
          const pct = porcentajeRalenti(ralenti);
          return (
            <li
              key={vehiculo_id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-neutral-200 border-t px-4 py-2.5 text-sm"
            >
              <Link
                to="/app/vehiculos/$id"
                params={{ id: vehiculo_id }}
                aria-label={`Ver el detalle de ${patente}`}
              >
                <Patente>{patente}</Patente>
              </Link>
              {ralenti.detenciones === 0 ? (
                <span className="text-neutral-600">Sin ralentí largo</span>
              ) : (
                <span className="text-neutral-600 tabular-nums">
                  <span className="font-semibold text-neutral-900">
                    {formatoNumero(ralenti.horas)} h
                  </span>{' '}
                  en {contar(ralenti.detenciones, 'detención', 'detenciones')}
                  {pct !== null ? ` · ${pct} % del tiempo de motor` : ''}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </Marco>
  );
}

/** El ralentí de un camión, en su ficha. */
export function RalentiVehiculoFicha({ vehiculoId }: { vehiculoId: string }) {
  const { data, isError } = useActividadFlota();
  if (isError && !data) {
    return (
      <Marco id="ralenti-vehiculo">
        <SinLeer />
      </Marco>
    );
  }
  const ralenti = data?.vehiculos.find((v) => v.vehiculo_id === vehiculoId)?.ralenti;
  if (!ralenti) {
    return null;
  }
  const pct = porcentajeRalenti(ralenti);
  const datos: [string, string][] = [
    ['Tiempo en ralentí', `${formatoNumero(ralenti.horas)} h`],
    ['Detenciones', String(ralenti.detenciones)],
    ['La más larga', ralenti.detenciones > 0 ? `${ralenti.mayor_minutos} min` : '—'],
    ['Tiempo de motor', `${formatoNumero(ralenti.horas_motor)} h`],
    ['Parte del tiempo de motor', pct !== null ? `${pct} %` : '—'],
  ];
  return (
    <Marco id="ralenti-vehiculo">
      <dl>
        {datos.map(([nombre, valor]) => (
          <div
            key={nombre}
            className="flex justify-between gap-3 border-neutral-200 border-t px-4 py-2.5 text-sm"
          >
            <dt className="text-neutral-600">{nombre}</dt>
            <dd className="font-medium text-neutral-900 tabular-nums">{valor}</dd>
          </div>
        ))}
      </dl>
    </Marco>
  );
}
