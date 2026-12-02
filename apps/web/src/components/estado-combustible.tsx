import {
  type CombustibleVehiculo,
  TEXTO_COMBUSTIBLE_SIN_DATOS,
  TEXTO_LECTURA_COMBUSTIBLE,
  TEXTO_REGISTRAR_CARGAS,
} from '@booster-ai/shared-schemas';
import { PedirABooster } from './pedir-a-booster.js';

/** El ancla de la sección de cargas en la ficha del vehículo. */
export const ANCLA_CARGAS_COMBUSTIBLE = 'cargas-combustible';

/**
 * El estado de combustible de un camión con lo único que se le pide al
 * cliente (`.specs/combustible-claro`): nada si mide, registrar cargas si
 * mide el nivel sin cargas suficientes, y pedir que configuren el equipo si
 * no envía combustible. El mismo texto en la ficha y en la tarjeta Consumo.
 */
export function EstadoCombustible({
  vehiculoId,
  combustible,
  puedeActuar,
}: {
  vehiculoId: string;
  combustible: CombustibleVehiculo | null;
  /** Dueño o admin: puede registrar cargas y pedir a Booster. */
  puedeActuar: boolean;
}) {
  if (!combustible) {
    return (
      <p data-testid="estado-combustible" className="text-neutral-700 text-sm">
        {TEXTO_COMBUSTIBLE_SIN_DATOS}
      </p>
    );
  }
  const { lectura } = combustible;
  return (
    <div data-testid="estado-combustible" className="space-y-1 text-sm">
      <p className="text-neutral-900">{TEXTO_LECTURA_COMBUSTIBLE[lectura]}</p>
      {lectura === 'nivel_sin_calibrar' ? (
        <p className="text-neutral-700">
          {puedeActuar ? (
            <a
              href={`#${ANCLA_CARGAS_COMBUSTIBLE}`}
              className="font-medium text-primary-700 hover:underline"
            >
              {TEXTO_REGISTRAR_CARGAS}
            </a>
          ) : (
            TEXTO_REGISTRAR_CARGAS
          )}{' '}
          <span className="text-neutral-600">
            ({combustible.cargas_registradas} de {combustible.cargas_necesarias})
          </span>
        </p>
      ) : null}
      {lectura === 'sin_combustible' && puedeActuar ? (
        <PedirABooster
          vehiculoId={vehiculoId}
          tipo="configurar_equipo_combustible"
          pedidoEn={combustible.pedido_en}
        />
      ) : null}
    </div>
  );
}
