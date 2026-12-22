import {
  ADBLUE_ALERTA_PCT,
  type ActividadVehiculo,
  TEMPERATURA_MOTOR_ALERTA_C,
  TEMPERATURA_MOTOR_ALERTA_MINUTOS,
} from '@booster-ai/shared-schemas';
import { Link } from '@tanstack/react-router';
import { Thermometer } from 'lucide-react';
import { EtiquetaSeveridad, Patente } from './etiqueta-severidad.js';
import { FilaDato, MarcoActividad, SinLeer } from './marco-actividad.js';
import { contar, formatoFechaHora, formatoNumero } from './reglas.js';
import { useActividadFlota } from './use-actividad.js';

const MARCO = {
  titulo: 'Temperatura del motor y AdBlue',
  icono: Thermometer,
  nota: `Avisa si el motor pasa de ${TEMPERATURA_MOTOR_ALERTA_C} °C por ${TEMPERATURA_MOTOR_ALERTA_MINUTOS} minutos seguidos o si el AdBlue baja de ${ADBLUE_ALERTA_PCT} %. Son lecturas del camión: confírmalas en el tablero antes de decidir.`,
};

export interface AlertaMotor {
  tipo: 'temperatura' | 'adblue';
  etiqueta: string;
  detalle: string;
}

/** Las alertas de un camión. Vacío si está todo en orden o no envía esas lecturas. */
export function alertasDe(v: ActividadVehiculo): AlertaMotor[] {
  const alertas: AlertaMotor[] = [];
  const { temperatura_motor: t, adblue } = v;
  if (t && t.episodios > 0 && t.maxima_c !== null) {
    alertas.push({
      tipo: 'temperatura',
      etiqueta: 'Motor caliente',
      detalle: `Hasta ${formatoNumero(t.maxima_c)} °C, ${contar(t.episodios, 'vez', 'veces')}. Última: ${formatoFechaHora(t.ultimo_en)}`,
    });
  }
  if (adblue?.bajo) {
    alertas.push({
      tipo: 'adblue',
      etiqueta: 'AdBlue bajo',
      detalle: `${Math.floor(adblue.pct)} %, leído el ${formatoFechaHora(adblue.leido_en)}`,
    });
  }
  return alertas;
}

const envia = (v: ActividadVehiculo) => v.temperatura_motor !== null || v.adblue !== null;

/** Las alertas de la flota. Sin camiones que envíen estas lecturas, no existe. */
export function AlertasMotorFlota() {
  const { data, isError } = useActividadFlota();
  if (isError && !data) {
    return (
      <MarcoActividad id="alertas-motor-flota" {...MARCO}>
        <SinLeer que="la temperatura ni el AdBlue" />
      </MarcoActividad>
    );
  }
  const conLectura = (data?.vehiculos ?? []).filter(envia);
  if (conLectura.length === 0) {
    return null;
  }
  const conAlerta = conLectura
    .map((v) => ({ ...v, alertas: alertasDe(v) }))
    .filter((v) => v.alertas.length > 0);
  return (
    <MarcoActividad id="alertas-motor-flota" {...MARCO}>
      {conAlerta.length === 0 ? (
        <p className="border-neutral-200 border-t px-4 py-3 text-neutral-600 text-sm">
          Sin alertas en {contar(conLectura.length, 'camión que envía', 'camiones que envían')}{' '}
          estas lecturas.
        </p>
      ) : (
        <ul>
          {conAlerta.map(({ vehiculo_id, patente, alertas }) => (
            <li
              key={vehiculo_id}
              className="flex flex-wrap items-start gap-x-4 gap-y-2 border-neutral-200 border-t px-4 py-2.5 text-sm"
            >
              <Link
                to="/app/vehiculos/$id"
                params={{ id: vehiculo_id }}
                aria-label={`Ver el detalle de ${patente}`}
              >
                <Patente>{patente}</Patente>
              </Link>
              <ul className="space-y-1.5">
                {alertas.map((a) => (
                  <li key={a.tipo} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <EtiquetaSeveridad tono="atencion">{a.etiqueta}</EtiquetaSeveridad>
                    <span className="text-neutral-700 tabular-nums">{a.detalle}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </MarcoActividad>
  );
}

/** Temperatura y AdBlue de un camión, en su ficha. */
export function AlertasMotorFicha({ vehiculoId }: { vehiculoId: string }) {
  const { data, isError } = useActividadFlota();
  if (isError && !data) {
    return (
      <MarcoActividad id="alertas-motor-vehiculo" {...MARCO}>
        <SinLeer que="la temperatura ni el AdBlue" />
      </MarcoActividad>
    );
  }
  const vehiculo = data?.vehiculos.find((v) => v.vehiculo_id === vehiculoId);
  if (!vehiculo || !envia(vehiculo)) {
    return null;
  }
  const { temperatura_motor: temperatura, adblue } = vehiculo;
  const alertas = alertasDe(vehiculo);
  return (
    <MarcoActividad id="alertas-motor-vehiculo" {...MARCO}>
      {alertas.length > 0 ? (
        <div className="flex flex-wrap gap-2 px-4 pb-3">
          {alertas.map((a) => (
            <EtiquetaSeveridad key={a.tipo} tono="atencion">
              {a.etiqueta}
            </EtiquetaSeveridad>
          ))}
        </div>
      ) : null}
      <dl>
        {temperatura ? (
          <>
            <FilaDato
              nombre="Temperatura del motor"
              valor={`${formatoNumero(temperatura.actual_c)} °C`}
            />
            <FilaDato
              nombre="Temperatura leída"
              valor={formatoFechaHora(temperatura.leido_en) ?? '—'}
            />
            <FilaDato
              nombre={`Veces sobre ${TEMPERATURA_MOTOR_ALERTA_C} °C por ${TEMPERATURA_MOTOR_ALERTA_MINUTOS} minutos o más`}
              valor={String(temperatura.episodios)}
            />
          </>
        ) : null}
        {temperatura?.maxima_c != null ? (
          <>
            <FilaDato nombre="La más alta" valor={`${formatoNumero(temperatura.maxima_c)} °C`} />
            <FilaDato nombre="Última vez" valor={formatoFechaHora(temperatura.ultimo_en) ?? '—'} />
          </>
        ) : null}
        {adblue ? (
          <>
            <FilaDato nombre="AdBlue" valor={`${Math.floor(adblue.pct)} %`} />
            <FilaDato nombre="AdBlue leído" valor={formatoFechaHora(adblue.leido_en) ?? '—'} />
          </>
        ) : null}
      </dl>
    </MarcoActividad>
  );
}
