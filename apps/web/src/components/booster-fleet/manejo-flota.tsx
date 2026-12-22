import { type ActividadVehiculo, MANEJO_KM_MINIMOS, type Manejo } from '@booster-ai/shared-schemas';
import { Link } from '@tanstack/react-router';
import { Gauge } from 'lucide-react';
import { Patente } from './etiqueta-severidad.js';
import { FilaDato, MarcoActividad, SinLeer } from './marco-actividad.js';
import { contar, formatoNumero } from './reglas.js';
import { useActividadFlota } from './use-actividad.js';

type ConManejo = ActividadVehiculo & { manejo: Manejo };

const MARCO = {
  titulo: 'Manejo',
  icono: Gauge,
  nota: 'Eventos por cada 100 km: excesos sobre el límite de velocidad del equipo, y aceleraciones, frenados y curvas bruscas. Los kilómetros se calculan con la velocidad del GPS.',
};

function tieneManejo(v: ActividadVehiculo): v is ConManejo {
  return v.manejo !== null;
}

/** «523 excesos y 31 maniobras bruscas». */
function detalle(m: Manejo): string {
  const maniobras = m.aceleraciones_bruscas + m.frenados_bruscos + m.curvas_bruscas;
  return `${contar(m.excesos_velocidad, 'exceso', 'excesos')} y ${contar(maniobras, 'maniobra brusca', 'maniobras bruscas')}`;
}

function Tasa({ manejo }: { manejo: Manejo }) {
  if (manejo.eventos_100_km === null) {
    return <>menos de {MANEJO_KM_MINIMOS} km</>;
  }
  return (
    <>
      <span className="font-semibold text-neutral-900">{formatoNumero(manejo.eventos_100_km)}</span>{' '}
      cada 100 km
    </>
  );
}

/**
 * El manejo de la flota, de más a menos eventos por cada 100 km. Mientras
 * carga, o si ningún camión se movió en la ventana, el bloque no existe.
 */
export function ManejoFlota() {
  const { data, isError } = useActividadFlota();
  if (isError && !data) {
    return (
      <MarcoActividad id="manejo-flota" {...MARCO}>
        <SinLeer que="el manejo" />
      </MarcoActividad>
    );
  }
  const conManejo = (data?.vehiculos ?? []).filter(tieneManejo);
  if (conManejo.length === 0) {
    return null;
  }
  const tasa = (v: ConManejo) => v.manejo.eventos_100_km ?? -1;
  const orden = [...conManejo].sort((a, b) => tasa(b) - tasa(a));
  return (
    <MarcoActividad id="manejo-flota" {...MARCO}>
      <ul>
        {orden.map(({ vehiculo_id, patente, manejo }) => (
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
            <span className="text-neutral-600 tabular-nums">
              <Tasa manejo={manejo} /> · {detalle(manejo)}
            </span>
          </li>
        ))}
      </ul>
    </MarcoActividad>
  );
}

/** El manejo de un camión, en su ficha, y el de sus conductores con viaje asignado. */
export function ManejoVehiculoFicha({ vehiculoId }: { vehiculoId: string }) {
  const { data, isError } = useActividadFlota();
  if (isError && !data) {
    return (
      <MarcoActividad id="manejo-vehiculo" {...MARCO}>
        <SinLeer que="el manejo" />
      </MarcoActividad>
    );
  }
  const vehiculo = data?.vehiculos.find((v) => v.vehiculo_id === vehiculoId);
  if (!vehiculo?.manejo) {
    return null;
  }
  const m = vehiculo.manejo;
  const conductores = vehiculo.manejo_por_conductor;
  const datos: [string, string][] = [
    [
      'Eventos cada 100 km',
      m.eventos_100_km === null
        ? `Menos de ${MANEJO_KM_MINIMOS} km`
        : formatoNumero(m.eventos_100_km),
    ],
    ['Kilómetros', `${m.km.toLocaleString('es-CL')} km`],
    ['Excesos de velocidad', String(m.excesos_velocidad)],
    ['Aceleraciones bruscas', String(m.aceleraciones_bruscas)],
    ['Frenados bruscos', String(m.frenados_bruscos)],
    ['Curvas bruscas', String(m.curvas_bruscas)],
  ];
  return (
    <MarcoActividad id="manejo-vehiculo" {...MARCO}>
      <dl>
        {datos.map(([nombre, valor]) => (
          <FilaDato key={nombre} nombre={nombre} valor={valor} />
        ))}
      </dl>
      {conductores.length > 0 ? (
        <div className="border-neutral-200 border-t">
          <h3 className="px-4 pt-3 font-medium text-neutral-900 text-sm">
            Por conductor, en viajes asignados
          </h3>
          <ul className="pb-2">
            {conductores.map((c) => (
              <li
                key={c.conductor_id}
                className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-4 py-2 text-neutral-600 text-sm"
              >
                <span className="text-neutral-900">{c.nombre}</span>
                <span className="tabular-nums">
                  <Tasa manejo={c} /> · {detalle(c)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </MarcoActividad>
  );
}
