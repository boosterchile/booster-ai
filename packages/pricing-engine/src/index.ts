/**
 * @booster-ai/pricing-engine
 *
 * Foundation técnica de pricing v2 (ADR-030).
 *
 * Funciones puras (sin I/O):
 *   - `calcularLiquidacion(input)`: comisión + IVA + neto para un trip
 *     dado el tier vigente del carrier.
 *   - `calcularCobroMembership(input)`: factura mensual de membresía
 *     según el tier (Free skip).
 *   - `periodoMesDesde(date)`: helper para construir slug `YYYY-MM` en
 *     zona Chile.
 *   - `decidirSiguienteDunning(input)`: máquina de estados de reintentos
 *     de cobro de membresía (hasta 3 reintentos, ADR-031).
 *
 * Tipos:
 *   - `TierSlug`, `MembershipTier`, `SEED_MEMBERSHIP_TIERS` (los 4
 *     tiers de ADR-026 hardcoded para tests/simulator).
 *   - `LiquidacionInput/Output`, `CobroMembershipInput/Output`.
 *
 * Constantes:
 *   - `PRICING_METHODOLOGY_VERSION`: semver capturada en cada
 *     liquidación persistida.
 *   - `DEFAULT_IVA_RATE_CL`: 0.19 (Chile).
 */

export {
  calcularLiquidacion,
  DEFAULT_IVA_RATE_CL,
  PRICING_METHODOLOGY_VERSION,
} from './liquidacion.js';
export { calcularCobroMembership, periodoMesDesde } from './cobro-membership.js';
export {
  DUNNING_BACKOFF_DIAS,
  DUNNING_MAX_INTENTOS,
  decidirSiguienteDunning,
  type CobroEstadoDunning,
  type DecidirDunningInput,
  type DecidirDunningOutput,
  type ResultadoGatewayPago,
} from './dunning-membership.js';
export {
  SEED_MEMBERSHIP_TIERS,
  TIER_SLUGS,
  type CobroMembershipFactura,
  type CobroMembershipInput,
  type CobroMembershipOutput,
  type LiquidacionInput,
  type LiquidacionOutput,
  type MembershipTier,
  type TierSlug,
} from './types.js';

/**
 * Modelo comercial v3 (ADR-079): comisión al generador por modalidad de
 * carga. Coexiste con v2 detrás de `PRICING_V3_ACTIVATED`.
 */
export {
  calcularLiquidacionV3,
  PRICING_METHODOLOGY_VERSION_V3,
  resolverComisionPct,
  type ComisionesV3,
  type LiquidacionV3Input,
  type LiquidacionV3Output,
  type ModalidadCarga,
} from './liquidacion-v3.js';

/**
 * Modelo comercial v4 (ADR-094): la comisión se descuenta dentro del precio
 * que paga el generador. Todavía sin callers: reemplaza a v3 por frentes.
 */
export {
  calcularLiquidacionV4,
  PRICING_METHODOLOGY_VERSION_V4,
  type LiquidacionV4Input,
  type LiquidacionV4Output,
} from './liquidacion-v4.js';

/** ADR-095 §3: precio del viaje desde lo que oferta recibir el transportista. */
export {
  COMISION_MAXIMA_PCT_OFERTA,
  precioViajeDesdeNeto,
  type PrecioDesdeNetoInput,
  type PrecioDesdeNetoOutput,
} from './precio-desde-neto.js';

/** ADR-095 §3, «Pido ofertas»: la oferta de precio del transportista y su tope. */
export {
  maximoNetoTransportista,
  precioDeOfertaDeTransportista,
  type PrecioDeOferta,
} from './oferta-de-precio.js';

/** Suscripciones en UF (ADR-079 §4), neto + IVA. */
export {
  calcularCobroSuscripcionUf,
  type CobroSuscripcionUfInput,
  type CobroSuscripcionUfOutput,
  type ConceptoSuscripcion,
  type LineaSuscripcion,
  type PreciosSuscripcionUf,
} from './suscripcion-uf.js';
