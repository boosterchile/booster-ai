/**
 * @booster-ai/shared-schemas
 *
 * Zod schemas compartidos entre backend y frontend.
 * Una sola fuente de verdad para la forma de los datos en todo el sistema.
 */

// Primitivos (usados por múltiples dominios)
export * from './primitives/ids.js';
export * from './primitives/chile.js';
export * from './primitives/geo.js';
export * from './primitives/dates.js';
export * from './primitives/comunas-chile.js';
export * from './primitives/punto-mapa.js';
export * from './primitives/interpretar-lugar.js';
export * from './primitives/bounded-array.js';
export * from './primitives/mensajes.js';

// Dominio — multi-tenant + ops (slice B pre-launch)
export * from './domain/stakeholder.js';
export * from './domain/organizacion-stakeholder.js';
export * from './domain/empresa.js';
export * from './domain/plan.js';
export * from './domain/membership.js';
export * from './domain/capacidades.js';
export * from './domain/zone.js';
export * from './domain/zona-stakeholder.js';
export * from './domain/offer.js';
export * from './domain/assignment.js';
export * from './domain/trip-event.js';
export * from './domain/cambio-carga.js';
export * from './domain/trip-metrics.js';

// Dominio — entidades del MVP shared (algunas precedentes a multi-tenant,
// se irán armonizando en commits siguientes para apuntar a empresa_id)
export * from './domain/user.js';
export * from './domain/transportista.js';
export * from './domain/driver.js';
export * from './domain/vehicle.js';
export * from './domain/vin.js';
export * from './domain/cargo-request.js';

// Events (Pub/Sub payloads)
export * from './events/telemetry-record.js';
export * from './events/matching-ranking.js';
export * from './events/notification-event.js';

// Thin slice (Fase 6) — WhatsApp intake flow
export * from './common.js';
export * from './trip-request.js';
export * from './whatsapp.js';

// Onboarding (Slice B.4)
export * from './onboarding.js';

// Trip request creation (Slice B.5)
export * from './trip-request-create.js';

// Profile update (Slice B.8)
export * from './profile.js';

// Auth universal RUT + clave numérica (ADR-035 — Wave 4)
export * from './auth.js';

// AVL IDs catálogo (Wave 2 — Track B1 + B2)
export * from './avl-ids/index.js';

// Site Settings — configuración runtime editable de marca y copy (ADR-039)
export * from './site-settings.js';
export * from './configuracion-comercial.js';

// Aggregations — privacy invariants compartidos backend/frontend (D11/ADR-041)
export * from './aggregations/k-anonymity.js';
export * from './aggregations/umbral-anonimato.js';

// SEC-001 Sprint 2b H1.2 — solicitudes de registro signup gate (ADR-052)
export * from './domain/signup-request.js';

// Safety events — Pub/Sub payload para topic safety-p0 (feat/safety-event-fanout)
export * from './domain/safety-event.js';

// Repositorio documental de transporte — recepción/archivo de DTE de terceros
// (ADR-070, frente F4). Booster NO emite DTE (ADR-069), solo recibe/archiva.
export * from './domain/transport-document.js';
// ADR-080 — pago del viaje bajo mandato de cobro.
export * from './domain/pago-viaje.js';
// Alta del personal de Booster desde el panel (.specs/alta-personal-booster).
export * from './domain/personal-booster.js';
// Roles y permisos del personal de Booster (ADR-102, .specs/roles-personal-booster).
export * from './domain/rol-personal-booster.js';
// ADR-093 — invitación correo + UI creación (Booster / Stakeholder).
export * from './domain/invitar-correo-cuenta.js';
export * from './domain/viaje-propio.js';
export * from './domain/anticipo-huella.js';
export * from './domain/actividad-flota.js';
export * from './domain/booster-fleet.js';
// «Pedir a Booster» (.specs/frente2-cierre §3.4).
export * from './domain/solicitud-booster.js';
export * from './domain/carga-combustible.js';
export * from './domain/mensajes-cortos.js';
export * from './domain/analisis-combustible.js';
export * from './domain/pendientes-panel.js';
export * from './domain/desviacion-combustible.js';
// «Tu primer viaje» en el Inicio (.specs/frente4-alta-primer-viaje §5).
export * from './domain/primer-viaje.js';
