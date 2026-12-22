import {
  type ActividadVehiculo,
  RALENTI_MINUTOS_MINIMOS,
  type RalentiVehiculo,
} from '@booster-ai/shared-schemas';
import { Link } from '@tanstack/react-router';
import { Timer } from 'lucide-react';
import { Patente } from './etiqueta-severidad.js';
import { FilaDato, MarcoActividad, SinLeer } from './marco-actividad.js';
import { contar, formatoNumero } from './reglas.js';
import { useActividadFlota } from './use-actividad.js';

type ConRalenti = ActividadVehiculo & { ralenti: RalentiVehiculo };

const MARCO = {
  titulo: 'Ralentí',
  icono: Timer,
  nota: `Tiempo detenido con el motor andando. Cuentan las detenciones de ${RALENTI_MINUTOS_MINIMOS} minutos o más; pueden ser esperas de carga o descarga.`,
};

function tieneRalenti(v: ActividadVehiculo): v is ConRalenti {
  return v.ralenti !== null;
}

/** Qué parte del tiempo de motor fue ralentí, en enteros. Null sin tiempo de motor. */
export function porcentajeRalenti(r: RalentiVehiculo): number | null {
  return r.horas_motor > 0 ? Math.round((r.horas / r.horas_motor) * 100) : null;
}

/**
 * El ralentí de la flota, de mayor a menor. Mientras carga, o si ningún
 * camión dice si su motor andaba, el bloque no existe.
 */
export function RalentiFlota() {
  const { data, isError } = useActividadFlota();
  if (isError && !data) {
    return (
      <MarcoActividad id="ralenti-flota" {...MARCO}>
        <SinLeer que="el ralentí" />
      </MarcoActividad>
    );
  }
  const conLectura = (data?.vehiculos ?? []).filter(tieneRalenti);
  if (conLectura.length === 0) {
    return null;
  }
  const orden = [...conLectura].sort((a, b) => b.ralenti.horas - a.ralenti.horas);
  return (
    <MarcoActividad id="ralenti-flota" {...MARCO}>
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
    </MarcoActividad>
  );
}

/** El ralentí de un camión, en su ficha. */
export function RalentiVehiculoFicha({ vehiculoId }: { vehiculoId: string }) {
  const { data, isError } = useActividadFlota();
  if (isError && !data) {
    return (
      <MarcoActividad id="ralenti-vehiculo" {...MARCO}>
        <SinLeer que="el ralentí" />
      </MarcoActividad>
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
    <MarcoActividad id="ralenti-vehiculo" {...MARCO}>
      <dl>
        {datos.map(([nombre, valor]) => (
          <FilaDato key={nombre} nombre={nombre} valor={valor} />
        ))}
      </dl>
    </MarcoActividad>
  );
}
