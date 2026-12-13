import {
  type TipoCombustible,
  factorWtw,
  factoresLineaCertificado,
  obtenerFactorEmision,
} from '@booster-ai/carbon-calculator';
import { CO2E, formatoFactorEmision } from '../../lib/formato-emisiones.js';
import { CifraHuella } from '../huella/CifraHuella.js';

/**
 * Tarjeta «Cómo calculamos la huella de carbono» de Certificados
 * (`.specs/huella-fuente-unica`). Explica el método al generador de carga que
 * quiere entender qué hay detrás de la cifra del certificado.
 *
 * Los factores y el ejemplo salen del motor (`@booster-ai/carbon-calculator`),
 * el mismo que calcula cada certificado: la página no escribe ningún factor a
 * mano (lo vigila `packages/carbon-calculator/test/sin-factores-sueltos.test.ts`).
 */

/** Combustibles que la tarjeta muestra, con su nombre en pantalla. */
const COMBUSTIBLES_MOSTRADOS: readonly { combustible: TipoCombustible; nombre: string }[] = [
  { combustible: 'diesel', nombre: 'Diésel' },
  { combustible: 'gasolina', nombre: 'Gasolina' },
  { combustible: 'gas_gnc', nombre: 'GNC' },
  { combustible: 'electrico', nombre: 'Eléctrico' },
];

/** Datos del ejemplo Santiago → Concepción: un camión pesado con consumo declarado. */
const EJEMPLO_DISTANCIA_KM = 500;
const EJEMPLO_CONSUMO_L_POR_100KM = 28;
const EJEMPLO_LITROS = (EJEMPLO_DISTANCIA_KM * EJEMPLO_CONSUMO_L_POR_100KM) / 100;

function factorDe(combustible: TipoCombustible): string {
  return formatoFactorEmision(factorWtw(combustible), obtenerFactorEmision(combustible).unidad);
}

/** Lo que se agrega al factor: la cita del diésel y la matriz del eléctrico. */
function notaDe(combustible: TipoCombustible): string {
  if (combustible === 'electrico') {
    return ' (matriz eléctrica de Chile)';
  }
  if (combustible === 'diesel') {
    const linea = factoresLineaCertificado(
      obtenerFactorEmision('diesel').fuente,
      factorWtw('diesel'),
    );
    return linea ? ` (${linea.etiqueta})` : '';
  }
  return '';
}

function textoFactores(): string {
  const factores = COMBUSTIBLES_MOSTRADOS.map(
    ({ combustible, nombre }) => `${nombre}: ${factorDe(combustible)}${notaDe(combustible)}.`,
  );
  return `Del pozo a la rueda (WTW). ${factores.join(' ')}`;
}

export function MetodologiaHuella() {
  const diesel = obtenerFactorEmision('diesel');
  const wtwDiesel = factorWtw('diesel');
  return (
    <section className="mt-8 rounded-lg border border-emerald-100 bg-emerald-50/40 p-5">
      <h2 className="font-semibold text-base text-neutral-900">
        Cómo calculamos la huella de carbono
      </h2>
      <p className="mt-1 text-neutral-700 text-sm">
        Aplicamos la metodología GLEC Framework v3.0 (Smart Freight Centre). Cada factor de emisión
        cubre el combustible del pozo a la rueda (WTW): su combustión en el motor (TTW) más su
        producción y transporte (WTT).
      </p>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <ItemMetodologia
          paso="1. Distancia"
          texto="Distancia real recorrida por el vehículo, medida con telemetría Teltonika o, en su defecto, ruta calculada por Google Routes API."
        />
        <ItemMetodologia
          paso="2. Consumo"
          texto="Consumo declarado L/100km × distancia. Si el vehículo no declara consumo, usamos un valor por defecto según el tipo de vehículo y su combustible."
        />
        <ItemMetodologia
          paso="3. Factor emisión"
          texto={textoFactores()}
          testId="metodologia-factores"
        />
      </div>

      <div
        className="mt-4 rounded-md border border-emerald-200 bg-white p-3 font-mono text-neutral-800 text-xs"
        data-testid="metodologia-ejemplo"
      >
        <div className="font-semibold text-emerald-700">Ejemplo viaje Santiago → Concepción</div>
        <div className="mt-2 space-y-0.5">
          <div>{`distancia = ${EJEMPLO_DISTANCIA_KM} km`}</div>
          <div>{`consumo = ${EJEMPLO_CONSUMO_L_POR_100KM} L/100km · diésel (camión pesado cargado)`}</div>
          <div>{`litros = ${EJEMPLO_DISTANCIA_KM} × ${EJEMPLO_CONSUMO_L_POR_100KM} / 100 = ${EJEMPLO_LITROS} L`}</div>
          <div>
            {`factor diésel = ${formatoFactorEmision(diesel.ttwKgco2e, diesel.unidad)} + ${formatoFactorEmision(diesel.wttKgco2e, diesel.unidad)} = ${formatoFactorEmision(wtwDiesel, diesel.unidad)}`}
          </div>
          <div>
            {/* Consumo y distancia modelados: el ejemplo es «Estimado» (ADR-091). */}
            {`emisiones = ${EJEMPLO_LITROS} L × ${formatoFactorEmision(wtwDiesel, diesel.unidad)} = `}
            <CifraHuella
              valor={EJEMPLO_LITROS * wtwDiesel}
              presentacion="estimado"
              className="font-sans"
            />
          </div>
        </div>
      </div>

      <p className="mt-3 text-neutral-600 text-xs">
        El <strong>«Ahorro {CO2E} vía matching»</strong> compara la emisión real del viaje contra el
        escenario sin matching (vehículo regresa vacío). Con carga de retorno ese viaje vacío no
        ocurre, así que el ahorro es la emisión evitada del viaje espejo.
      </p>
    </section>
  );
}

function ItemMetodologia({
  paso,
  texto,
  testId,
}: { paso: string; texto: string; testId?: string }) {
  return (
    <div className="rounded-md border border-emerald-100 bg-white p-3">
      <div className="font-semibold text-emerald-700 text-xs uppercase tracking-wider">{paso}</div>
      <p className="mt-1 text-neutral-700 text-xs" data-testid={testId}>
        {texto}
      </p>
    </div>
  );
}
