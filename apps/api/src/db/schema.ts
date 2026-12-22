import type { ConfiguracionComercial, SiteConfig } from '@booster-ai/shared-schemas';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  char,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

/**
 * `inet` no es export del core Drizzle PG (lo agregaron en versiones
 * recientes; usamos customType para soportar versiones existentes).
 * Stored as text en TS — Postgres mantiene el tipo nativo INET para
 * indexing/validación.
 */
const inet = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'inet';
  },
});

/**
 * Drizzle schema — Booster AI multi-tenant.
 *
 * Naming bilingüe (ver CLAUDE.md):
 *   - Tablas y columnas en SQL: español snake_case sin tildes
 *   - Exports y campos TS: camelCase inglés
 *   - Enum values: español snake_case sin tildes (excepto siglas)
 *
 * Layout:
 *   - billing/auth: planes, empresas, usuarios, membresias
 *   - capacidades transportista: vehiculos, zonas
 *   - operaciones: viajes, ofertas, asignaciones, eventos_viaje, metricas_viaje
 *   - sostenibilidad: stakeholders, consentimientos
 *   - intake legacy: borradores_whatsapp
 */

// =============================================================================
// ENUMS
// =============================================================================

export const planSlugEnum = pgEnum('plan_slug', ['gratis', 'estandar', 'pro', 'enterprise']);

export const empresaStatusEnum = pgEnum('estado_empresa', [
  'pendiente_verificacion',
  'activa',
  'suspendida',
]);

export const userStatusEnum = pgEnum('estado_usuario', [
  'pendiente_verificacion',
  'activo',
  'suspendido',
  'eliminado',
]);

/**
 * Rol del personal de Booster (ADR-102, migración 0105). Los valores son los
 * de `rolPersonalBoosterSchema` en shared-schemas.
 */
export const rolPersonalBoosterEnum = pgEnum('rol_personal_booster', [
  'administrador',
  'operaciones',
]);

export const membershipRoleEnum = pgEnum('rol_membresia', [
  'dueno',
  'admin',
  'despachador',
  'conductor',
  'visualizador',
  'stakeholder_sostenibilidad',
]);

export const membershipStatusEnum = pgEnum('estado_membresia', [
  'pendiente_invitacion',
  'activa',
  'suspendida',
  'removida',
]);

export const vehicleTypeEnum = pgEnum('tipo_vehiculo', [
  'camioneta',
  'furgon_pequeno',
  'furgon_mediano',
  'camion_pequeno',
  'camion_mediano',
  'camion_pesado',
  'semi_remolque',
  'refrigerado',
  'tanque',
]);

export const fuelTypeEnum = pgEnum('tipo_combustible', [
  'diesel',
  'gasolina',
  'gas_glp',
  'gas_gnc',
  'electrico',
  'hibrido_diesel',
  'hibrido_gasolina',
  'hidrogeno',
]);

export const vehicleStatusEnum = pgEnum('estado_vehiculo', ['activo', 'mantenimiento', 'retirado']);

/**
 * W4a (migración 0048, ADR-073) — tipologías de flota. `tipo_vehiculo`
 * (arriba) NO se toca: sigue siendo la fuente de verdad para
 * matching-algorithm/cargo-request/seed-demo. Estos 3 enums nuevos son
 * ORTOGONALES entre sí y coexisten con el legacy:
 *
 *   - `categoriaUnidadEnum`: motriz (tiene motor propio) vs arrastre
 *     (remolcado, sin motor). Ver decisiones.md D1.
 *   - `tipoUnidadEnum`: subtipo dentro de la categoría. Nullable en BD —
 *     NULL solo en filas legacy backfilled best-effort (comentario de
 *     migración 0048, caveat D4.1); toda escritura nueva lo exige (D4.2).
 *   - `tipoCarroceriaEnum`: carrocería, ortogonal a categoría/tipo (un
 *     `camion_rigido` puede tener carrocería `refrigerado`, `tolva`, etc.).
 */
export const categoriaUnidadEnum = pgEnum('categoria_unidad', ['motriz', 'arrastre']);

export const tipoUnidadEnum = pgEnum('tipo_unidad', [
  'tracto_camion',
  'camion_rigido',
  'camioneta',
  'furgon',
  'semirremolque',
  'remolque',
]);

export const tipoCarroceriaEnum = pgEnum('tipo_carroceria', [
  'plano',
  'cortina',
  'furgon_cerrado',
  'refrigerado',
  'tolva',
  'cisterna',
  'portacontenedor',
  'cama_baja',
  'jaula',
  'forestal',
]);

/**
 * Clases de licencia de conducir Chile (Ley Tránsito DS Nº 170):
 *   A1-A5: profesionales (taxi/colectivo, transporte público, camiones).
 *   A5 es la única que habilita camión articulado > 3.500 kg con remolque.
 *   B: vehículos particulares hasta 9 pasajeros / 3.500 kg.
 *   C: motocicletas.
 *   D: maquinaria automotriz no agrícola.
 *   E: tracción animal.
 *   F: vehículos institucionales (carabineros, FFAA).
 */
export const licenciaClaseEnum = pgEnum('licencia_clase', [
  'A1',
  'A2',
  'A3',
  'A4',
  'A5',
  'B',
  'C',
  'D',
  'E',
  'F',
]);

export const driverStatusEnum = pgEnum('estado_conductor', [
  'activo',
  'suspendido',
  'en_viaje',
  'fuera_servicio',
]);

/**
 * D6 — Tipos de documento del vehículo. Reflejan requisitos legales
 * chilenos de circulación (DS 170 + Ley Tránsito):
 *
 *   - revision_tecnica: anual obligatorio (DS 170 art 13)
 *   - permiso_circulacion: anual obligatorio (Ley Rentas Municipales)
 *   - soap: Seguro Obligatorio Accidentes Personales (anual)
 *   - padron: certificado del Registro Civil
 *   - seguro_carga: opcional, requerido para cargas peligrosas
 *   - poliza_responsabilidad: seguro responsabilidad civil opcional
 *   - certificado_emisiones: emisiones contaminantes (Plan PPDA Stgo)
 *   - otro: catch-all texto libre en `notas`
 */
export const documentoVehiculoTipoEnum = pgEnum('tipo_documento_vehiculo', [
  'revision_tecnica',
  'permiso_circulacion',
  'soap',
  'padron',
  'seguro_carga',
  'poliza_responsabilidad',
  'certificado_emisiones',
  'otro',
]);

/**
 * D6 — Tipos de documento del conductor.
 *
 *   - licencia_conducir: licencia clase A1-F (la clase específica vive en
 *     `conductores.licencia_clase` — este doc es la imagen/PDF de la licencia)
 *   - curso_b6: curso transporte cargas peligrosas (DS 298)
 *   - certificado_antecedentes: Registro Civil PJUD
 *   - examen_psicotecnico: requerido para A1-A5 cada 2-3 años
 *   - hoja_vida_conductor: hoja del conductor profesional
 *   - certificado_salud: prevención laboral
 *   - otro: catch-all
 */
export const documentoConductorTipoEnum = pgEnum('tipo_documento_conductor', [
  'licencia_conducir',
  'curso_b6',
  'certificado_antecedentes',
  'examen_psicotecnico',
  'hoja_vida_conductor',
  'certificado_salud',
  'otro',
]);

/**
 * D6 — Estado del documento. Calculado por el handler (read-time) en base
 * a `fecha_vencimiento` vs NOW(): vigente / por_vencer (≤ 30d) / vencido.
 * Persistido como columna también para queries rápidas del dashboard.
 */
export const documentoEstadoEnum = pgEnum('estado_documento', ['vigente', 'por_vencer', 'vencido']);

export const zoneTypeEnum = pgEnum('tipo_zona', ['recogida', 'entrega', 'ambos']);

export const cargoTypeEnum = pgEnum('tipo_carga', [
  'carga_seca',
  'perecible',
  'refrigerada',
  'congelada',
  'fragil',
  'peligrosa',
  'liquida',
  'construccion',
  'agricola',
  'ganado',
  'otra',
]);

/**
 * ADR-079 §2 — modalidad comercial de la carga: define la tasa de comisión
 * (spot > programada). Es el campo que el ADR llama `tipo_carga`; ese nombre
 * ya lo usa `cargoTypeEnum` (naturaleza de la carga). Migración 0059.
 */
export const modalidadCargaEnum = pgEnum('modalidad_carga', ['spot', 'programada']);

/** ADR-080 §5 — régimen con que se pagó una liquidación. */
export const modoFlujoEnum = pgEnum('modo_flujo', ['conector', 'mandato_cobro']);

/** ADR-080 §2 — eventos append-only del pago de un viaje bajo mandato de cobro. */
export const tipoEventoPagoEnum = pgEnum('tipo_evento_pago', [
  'recepcion_conforme',
  'cobro_registrado',
  'mora_registrada',
  'liberacion_booster',
  'anticipo_operador',
  'disputa_abierta',
  'disputa_resuelta',
]);

export const tripStatusEnum = pgEnum('estado_viaje', [
  'borrador',
  'esperando_match',
  'emparejando',
  'ofertas_enviadas',
  // ADR-095: hay postulantes y el generador todavía no elige (migración 0097).
  'esperando_eleccion',
  'asignado',
  'en_proceso',
  'entregado',
  'cancelado',
  'expirado',
]);

export const offerStatusEnum = pgEnum('estado_oferta', [
  'pendiente',
  'aceptada',
  'rechazada',
  'expirada',
  'reemplazada',
  // ADR-095 §2 (migración 0097): el transportista postuló y espera la
  // elección; el generador la eligió; el transportista la retiró.
  'postulada',
  'elegida',
  'retirada',
]);

/**
 * ADR-095 §1 — las cuatro formas de asignar. Texto con restricción y no enum
 * de Postgres, como las tablas recientes. Espejo de `FORMAS_ASIGNACION`
 * (`@booster-ai/matching-algorithm`); la paridad la fija
 * `test/unit/forma-asignacion-parity.test.ts`.
 */
export const FORMAS_ASIGNACION_DDL = ['automatica', 'elijo_yo', 'pido_ofertas', 'directa'] as const;
export type FormaAsignacionDdl = (typeof FORMAS_ASIGNACION_DDL)[number];

/** ADR-095 §4 — causas justificadas de un desistimiento. */
export const CAUSAS_DESISTIMIENTO = [
  'averia_o_accidente_vehiculo',
  'orden_de_autoridad',
  'corte_de_ruta',
  'enfermedad_o_accidente_conductor',
] as const;
export type CausaDesistimiento = (typeof CAUSAS_DESISTIMIENTO)[number];

export const offerResponseChannelEnum = pgEnum('canal_respuesta_oferta', [
  'web',
  'whatsapp',
  'api',
]);

export const assignmentStatusEnum = pgEnum('estado_asignacion', [
  'asignado',
  'recogido',
  'entregado',
  'cancelado',
]);

/** Estados de la ruta (ADR-088; transiciones en @booster-ai/route-planner). */
export const estadoRutaEnum = pgEnum('estado_ruta', [
  'planificada',
  'en_curso',
  'cerrada',
  'cancelada',
]);

export const tipoParadaEnum = pgEnum('tipo_parada', ['recogida', 'entrega']);

export const cancellationActorEnum = pgEnum('actor_cancelacion', [
  'transportista',
  'generador_carga',
  'admin_plataforma',
]);

export const tripEventTypeEnum = pgEnum('tipo_evento_viaje', [
  'intake_iniciado',
  'intake_capturado',
  'matching_iniciado',
  'ofertas_enviadas',
  'oferta_aceptada',
  'oferta_rechazada',
  'oferta_expirada',
  'asignacion_creada',
  /**
   * Carrier asigna (o reasigna) un conductor específico a un assignment.
   * Distinto de 'asignacion_creada' (que registra la creación del
   * assignment tras accept-offer, típicamente con driver_user_id=NULL).
   * Payload: { assignment_id, previous_driver_user_id, new_driver_user_id,
   *            driver_name, acting_user_id }.
   */
  'conductor_asignado',
  'recogida_confirmada',
  'entrega_confirmada',
  'cancelado',
  'carbono_calculado',
  'certificado_emitido',
  'telemetria_primera_recibida',
  'telemetria_perdida',
  'ruta_desviada',
  'disputa_abierta',
  /**
   * Phase 4 PR-K6 — Conductor reporta incidente operacional durante
   * el viaje (vía voice command "marcar incidente" o botón visual).
   * Subtipo va en payload.incident_type. Diferente de disputa_abierta
   * (legal); este es informativo + notifica al shipper.
   */
  'incidente_reportado',
  /**
   * editar-anular-cargas (0075). Payloads validados con Zod en
   * shared-schemas (cambio-carga): edición de datos de la carga, solicitud
   * de cambio después del match y su respuesta.
   */
  'carga_editada',
  'cambio_solicitado',
  'cambio_respondido',
  /** reemision-certificado (0082): una versión nueva del certificado reemplaza a la vigente. */
  'certificado_reemitido',
  /**
   * ADR-095 (migración 0098) — asignación en que el generador elige: un
   * transportista postuló o retiró su postulación, el generador eligió, o el
   * plazo para elegir venció.
   */
  'postulacion_recibida',
  'postulacion_retirada',
  'transportista_elegido',
  'plazo_eleccion_vencido',
  'transportista_desistio',
  'no_presentacion_declarada',
  'desistimiento_resuelto',
]);

export const tripEventSourceEnum = pgEnum('origen_evento_viaje', [
  'web',
  'whatsapp',
  'api',
  'sistema',
]);

export const whatsAppIntakeStatusEnum = pgEnum('estado_intake_whatsapp', [
  'en_progreso',
  'capturado',
  'convertido',
  'abandonado',
  'cancelado',
]);

export const precisionMethodEnum = pgEnum('metodo_precision', [
  'exacto_canbus',
  'modelado',
  'por_defecto',
]);

/**
 * Origen del polyline real recorrido por el viaje (ADR-028 §1).
 * Es la segunda dimensión ortogonal a `metodo_precision`. Junto con
 * `coverage_pct` determina si el viaje califica para certificado primario.
 *
 *   - teltonika_gps: pings GPS del dispositivo Teltonika (única fuente
 *     que califica para nivel primario verificable, y solo con CAN bus
 *     y cobertura ≥ 95 % — ADR-077 §2).
 *   - maps_directions: ruta sintetizada por Google Routes API.
 *   - manual_declared: declaración del cliente sin telemetría ni simulación.
 *   - movil_gps: polyline real medido por la Geolocation API del móvil del
 *     conductor (`posiciones_movil_conductor`), para vehículos sin Teltonika
 *     (ADR-077 §1, migración 0055). Distancia medida pero consumo modelado y
 *     sensor no fijo al vehículo: NUNCA produce `primario_verificable`,
 *     sin importar la cobertura (ADR-077 §2).
 */
export const routeDataSourceEnum = pgEnum('fuente_dato_ruta', [
  'teltonika_gps',
  'maps_directions',
  'manual_declared',
  'movil_gps',
]);

/**
 * Nivel de certificación derivado al cierre del trip (ADR-028 §2).
 * NO es self-declared — lo computa `derivarNivelCertificacion()` del
 * package @booster-ai/carbon-calculator. Selecciona el template del
 * cert-generator (primario verificable vs secundario estimativo).
 */
export const certificationLevelEnum = pgEnum('nivel_certificacion', [
  'primario_verificable',
  'secundario_modeled',
  'secundario_default',
]);

export const reportingStandardEnum = pgEnum('estandar_reporte', [
  'GLEC_V3',
  'GHG_PROTOCOL',
  'ISO_14064',
  'GRI',
  'SASB',
  'CDP',
]);

/**
 * Tipo de evento de conducción capturado por el FMC150 vía IO 253/255
 * (Phase 2 PR-I2). Usado en `eventos_conduccion_verde`.
 *
 * Mapeo desde el codec8-parser (inglés) al DB (español sin tildes):
 *   harsh_acceleration → aceleracion_brusca
 *   harsh_braking      → frenado_brusco
 *   harsh_cornering    → curva_brusca
 *   over_speed         → exceso_velocidad
 */
export const tipoEventoConduccionEnum = pgEnum('tipo_evento_conduccion', [
  'aceleracion_brusca',
  'frenado_brusco',
  'curva_brusca',
  'exceso_velocidad',
]);

export const stakeholderTypeEnum = pgEnum('tipo_stakeholder', [
  'mandante_corporativo',
  'sostenibilidad_interna',
  'auditor',
  'regulador',
  'inversor',
]);

export const reportCadenceEnum = pgEnum('cadencia_reporte', [
  'mensual',
  'trimestral',
  'anual',
  'bajo_demanda',
]);

export const consentScopeTypeEnum = pgEnum('tipo_alcance_consentimiento', [
  'generador_carga',
  'transportista',
  'portafolio_viajes',
  'organizacion',
]);

export const consentDataCategoryEnum = pgEnum('categoria_dato_consentimiento', [
  'emisiones_carbono',
  'rutas',
  'distancias',
  'combustibles',
  'certificados',
  'perfiles_vehiculos',
]);

/**
 * Estado del flujo de aprobación de un dispositivo Teltonika que conectó
 * al gateway pero todavía no está asociado a un vehículo.
 */
export const pendingDeviceStatusEnum = pgEnum('estado_dispositivo_pendiente', [
  'pendiente',
  'aprobado',
  'rechazado',
  'reemplazado',
]);

/**
 * Tipo de mensaje en el chat shipper↔transportista (P3).
 *   - texto: contenido en `texto`.
 *   - foto: URI GCS en `foto_gcs_uri`.
 *   - ubicacion: lat+lng en `ubicacion_lat`+`ubicacion_lng`.
 *
 * El backend valida que solo el campo correspondiente al tipo esté
 * poblado (CHECK constraint en la tabla).
 */
export const chatMessageTypeEnum = pgEnum('tipo_mensaje_chat', ['texto', 'foto', 'ubicacion']);

/**
 * Rol del remitente en el chat. Sigue el patrón de `actor_cancelacion`.
 * Sirve para que el cliente sepa de qué lado renderizar la burbuja sin
 * tener que consultar la membership del sender_user_id.
 */
export const chatSenderRoleEnum = pgEnum('rol_remitente_chat', [
  'transportista',
  'generador_carga',
]);

/**
 * Estado de una subscription Web Push (P3.c). Usado para soft-disable
 * cuando el push service devuelve 410 Gone (subscription expirada o
 * revocada por el browser); en vez de borrar el row, lo marcamos
 * 'inactive' para conservar audit trail. Si el user re-suscribe, se
 * reactiva con un UPSERT por endpoint.
 */
export const pushSubscriptionStatusEnum = pgEnum('estado_push_subscription', [
  'activa',
  'inactiva',
]);

/**
 * SEC-001 Sprint 2b H1.2 — estado enum para solicitudes_registro
 * (migration 0039). Signup público gated por admin-approval — ver
 * docs/adr/052-signup-migration-admin-sdk-gate.md. Values Spanish per
 * CLAUDE.md §Reglas naming bilingüe.
 *
 * Transiciones permitidas (service layer T10 enforced):
 *   pendiente_aprobacion → aprobado   (admin approve)
 *   pendiente_aprobacion → rechazado  (admin reject)
 * Sin transiciones desde estados terminales.
 */
export const estadoSolicitudRegistroEnum = pgEnum('estado_solicitud_registro', [
  'pendiente_aprobacion',
  'aprobado',
  'rechazado',
]);

/** Qué hace quien pide acceso (`.specs/frente4-alta-primer-viaje` §1, migración 0103). */
export const tipoSolicitanteRegistroEnum = pgEnum('tipo_solicitante_registro', [
  'envia_carga',
  'transporta_carga',
]);

// =============================================================================
// BILLING / AUTH
// =============================================================================

export const plans = pgTable('planes', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: planSlugEnum('slug').notNull().unique(),
  name: varchar('nombre', { length: 100 }).notNull(),
  description: text('descripcion').notNull(),
  monthlyPriceClp: integer('precio_mensual_clp').notNull(),
  features: jsonb('caracteristicas').notNull(),
  isActive: boolean('es_activo').notNull().default(true),
  createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Empresa = tenant raíz. Una empresa puede ser generador de carga,
 * transportista, o ambos. Incluye perfil ESG (meta de reducción de
 * carbono, certificaciones previas, estándares de reporte requeridos).
 */
export const empresas = pgTable(
  'empresas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    legalName: varchar('razon_social', { length: 200 }).notNull(),
    rut: varchar('rut', { length: 20 }).notNull().unique(),
    contactEmail: varchar('email_contacto', { length: 255 }).notNull(),
    contactPhone: varchar('telefono_contacto', { length: 20 }).notNull(),
    addressStreet: varchar('direccion_calle', { length: 200 }).notNull(),
    addressCity: varchar('direccion_ciudad', { length: 100 }).notNull(),
    addressRegion: varchar('direccion_region', { length: 4 }).notNull(),
    addressPostalCode: varchar('direccion_codigo_postal', { length: 20 }),
    isGeneradorCarga: boolean('es_generador_carga').notNull().default(false),
    isTransportista: boolean('es_transportista').notNull().default(false),
    /**
     * Historia 0 — quién y cuándo prendió `es_generador_carga` sobre un
     * transportista que ya existía. NULL si el flag vino del alta o si
     * todavía no es generador. Una segunda activación no reescribe estos
     * campos.
     */
    generadorCargaActivadoEn: timestamp('generador_carga_activado_en', {
      withTimezone: true,
    }),
    generadorCargaActivadoPor: text('generador_carga_activado_por'),
    /**
     * ADR-079 §2 — contrato programado habilitado por el platform-admin (con
     * quién y cuándo). Solo estos generadores pueden publicar
     * `modalidad_carga = 'programada'` (tasa menor). NULL = no habilitado.
     */
    contratoProgramadoActivadoEn: timestamp('contrato_programado_activado_en', {
      withTimezone: true,
    }),
    contratoProgramadoActivadoPor: text('contrato_programado_activado_por'),
    /**
     * ADR-079 §4 — Booster Fleet, el plan de transportista con gestión de
     * flota (tarifa por camión mayor). Lo activa el platform-admin; null =
     * plan base. La pantalla del dueño no depende de esta bandera.
     */
    gestionFlotaActivadaEn: timestamp('gestion_flota_activada_en', { withTimezone: true }),
    gestionFlotaActivadaPor: text('gestion_flota_activada_por'),
    /**
     * Servicio de ofertas de carga (`.specs/servicios-por-empresa`, migración
     * 0089). `false` = la empresa transportista no participa del matching ni
     * ve ofertas ni finanzas: opera con Booster Fleet y sus viajes propios.
     * Lo cambia el platform-admin; los otros dos campos guardan quién y
     * cuándo, y quedan en NULL mientras nadie lo haya cambiado.
     */
    recibeOfertasCarga: boolean('recibe_ofertas_carga').notNull().default(true),
    recibeOfertasCargaCambiadoEn: timestamp('recibe_ofertas_carga_cambiado_en', {
      withTimezone: true,
    }),
    recibeOfertasCargaCambiadoPor: text('recibe_ofertas_carga_cambiado_por'),
    /**
     * ADR-095 §4 (migración 0097) — hasta cuándo la empresa no recibe cargas
     * de Booster Spot por desistimientos tardíos. NULL = sin suspensión.
     */
    spotSuspendidaHasta: timestamp('spot_suspendida_hasta', { withTimezone: true }),
    /**
     * Impersonación auditada — marca de empresa de USUARIOS DE PRUEBA. Es el
     * ÚNICO flag que autoriza la escritura de una sesión impersonada (el
     * write-guard) y el ÚNICO que el picker lista como target (ADR-053). No es
     * login-reachable por ninguna superficie pública: solo la alcanza el mint
     * admin-gated de impersonación.
     */
    isTestUser: boolean('es_usuario_prueba').notNull().default(false),
    /**
     * D6 — Opt-in del transportista para activar el módulo de compliance
     * (documentos + mantenimientos preventivos del carrier). Cuando true,
     * las queries del dashboard de cumplimiento aplican; cuando false, el
     * módulo no aparece en la UI. El shipper puede solicitarlo via flag
     * `compliance_requested_by_shipper_at` (futuro).
     */
    complianceEnabled: boolean('compliance_habilitado').notNull().default(false),
    /**
     * Opt-in de la empresa para medir la huella de carbono de sus viajes
     * (Task 1, plan medicion-huella-segmento). Default false: la medición se
     * activa explícitamente por cliente; un viaje puede overridear vía
     * `trips.carbon_measurement_override`. Naming inglés total (decisión PO):
     * columna en inglés, divergiendo a propósito de las legadas en español.
     */
    carbonMeasurementEnabled: boolean('carbon_measurement_enabled').notNull().default(false),
    /**
     * Umbral de golpe único (L) para el aviso «posible robo combustible».
     * NULL = default de dominio (8 L). Rango persistible 5–20. El 2 % del
     * estanque, si se conoce, sigue como piso al evaluar.
     */
    umbralRoboGolpeL: integer('umbral_robo_golpe_l'),
    /**
     * Umbral de robo hormiga (L). NULL = default de dominio (10 L).
     * Rango persistible 8–30. Aplica a todos los vehículos de la empresa.
     */
    umbralRoboHormigaL: integer('umbral_robo_hormiga_l'),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id),
    status: empresaStatusEnum('estado').notNull().default('pendiente_verificacion'),
    timezone: varchar('zona_horaria', { length: 50 }).notNull().default('America/Santiago'),
    maxConcurrentOffersOverride: integer('max_ofertas_concurrentes_override'),
    /** Meta declarada de reducción de huella de carbono (% vs baseline). */
    carbonReductionTargetPct: numeric('meta_reduccion_carbono_pct', { precision: 5, scale: 2 }),
    /** Año objetivo de la meta. */
    carbonReductionTargetYear: integer('meta_reduccion_carbono_anio'),
    /** Lista libre de certificaciones declaradas (ISO 14001, B Corp, etc.). */
    priorCertifications: jsonb('certificaciones_previas').notNull().default(sql`'[]'::jsonb`),
    /** Estándares de reporte requeridos por la empresa. */
    requiredReportingStandards: reportingStandardEnum('estandares_reporte_requeridos')
      .array()
      .notNull()
      .default(sql`'{}'::estandar_reporte[]`),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    planIdx: index('idx_empresas_plan').on(table.planId),
    statusIdx: index('idx_empresas_estado').on(table.status),
    isGeneradorCargaIdx: index('idx_empresas_es_generador_carga').on(table.isGeneradorCarga),
    isTransportistaIdx: index('idx_empresas_es_transportista').on(table.isTransportista),
    umbralGolpeCheck: check(
      'empresas_umbral_robo_golpe_l_rango',
      sql`${table.umbralRoboGolpeL} IS NULL OR (${table.umbralRoboGolpeL} >= 5 AND ${table.umbralRoboGolpeL} <= 20)`,
    ),
    umbralHormigaCheck: check(
      'empresas_umbral_robo_hormiga_l_rango',
      sql`${table.umbralRoboHormigaL} IS NULL OR (${table.umbralRoboHormigaL} >= 8 AND ${table.umbralRoboHormigaL} <= 30)`,
    ),
  }),
);

/**
 * Usuarios. Auth via Firebase (firebase_uid). Pertenecen a empresas vía
 * memberships.
 */
export const users = pgTable(
  'usuarios',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firebaseUid: varchar('firebase_uid', { length: 128 }).notNull().unique(),
    email: varchar('email', { length: 255 }).notNull().unique(),
    fullName: varchar('nombre_completo', { length: 200 }).notNull(),
    phone: varchar('telefono', { length: 20 }),
    /** Número WhatsApp del usuario en formato E.164. */
    whatsappE164: varchar('whatsapp_e164', { length: 20 }),
    rut: varchar('rut', { length: 20 }),
    status: userStatusEnum('estado').notNull().default('pendiente_verificacion'),
    isPlatformAdmin: boolean('es_admin_plataforma').notNull().default(false),
    /**
     * Rol del personal de Booster (ADR-102). NULL en toda cuenta que no es del
     * personal. Quién es del personal lo sigue diciendo `es_admin_plataforma`:
     * una cuenta marcada sin rol entra al panel como `operaciones`. Se escribe
     * al marcar la cuenta y se borra al desmarcarla.
     */
    rolPersonalBooster: rolPersonalBoosterEnum('rol_personal_booster'),
    /**
     * D9 — Hash scrypt del PIN de activación emitido por el carrier al
     * crear el conductor. Solo presente mientras el `firebase_uid` es
     * placeholder `pending-rut:...`. Se borra al completar el flujo
     * driver-activate. Formato: `salt$N$r$p$keylen$derived` (hex).
     *
     * NULL para users que no son conductores o ya activaron.
     */
    activationPinHash: text('activacion_pin_hash'),
    /**
     * ADR-035 — Hash scrypt de la clave numérica (6 dígitos) del usuario.
     * Usado por `/auth/login-rut` (auth universal). Distinto de
     * `activationPinHash` (que solo aplica al PIN de activación inicial
     * del conductor y se borra al activarse). La clave numérica persiste
     * y puede rotarse desde `/perfil/seguridad`.
     */
    claveNumericaHash: text('clave_numerica_hash'),
    /**
     * Hasta cuándo vale el código de activación de una cuenta del personal de
     * Booster (`.specs/alta-personal-booster`, migración 0074). Ese código no
     * viene de una invitación a empresa, así que `/auth/activar` no tiene un
     * `invitado_en` del que sacar el plazo de 7 días. Se borra al activar.
     * NULL para el resto de las cuentas.
     */
    activacionVenceEn: timestamp('activacion_vence_en', { withTimezone: true }),
    /**
     * ADR-035 — Hash scrypt del OTP de recovery enviado por WhatsApp
     * cuando el usuario olvidó su clave numérica. Single-use; expira en
     * 10 minutos vía `recoveryOtpExpiresAt`.
     */
    recoveryOtpHash: text('recovery_otp_hash'),
    recoveryOtpExpiresAt: timestamp('recovery_otp_expires_at', { withTimezone: true }),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
    lastLoginAt: timestamp('ultimo_login_en', { withTimezone: true }),
  },
  (table) => ({
    firebaseUidIdx: index('idx_usuarios_firebase_uid').on(table.firebaseUid),
    emailIdx: index('idx_usuarios_email').on(table.email),
    statusIdx: index('idx_usuarios_estado').on(table.status),
    /**
     * Un RUT, una persona. Varios NULL siguen permitidos (ADR-034: el
     * stakeholder internacional puede no tener RUT). Migración 0058.
     */
    rutUnique: uniqueIndex('uq_usuarios_rut').on(table.rut),
  }),
);

/**
 * Membership = User pertenece a Empresa con un role. Composite UNIQUE
 * (user_id, empresa_id).
 */
/**
 * Tipos de organización stakeholder — ADR-034. Distintos de `empresas`
 * (que son entidades comerciales del marketplace). Capturan reguladores
 * estatales, gremios, observatorios académicos, ONGs ambientales y
 * departamentos ESG corporativos. Cada uno tiene scope distinto sobre los
 * datos agregados que se les exponen.
 */
export const stakeholderOrgTypeEnum = pgEnum('tipo_organizacion_stakeholder', [
  'regulador',
  'gremio',
  'observatorio_academico',
  'ong',
  'corporativo_esg',
]);

/**
 * Tipo de zona stakeholder — D11 / ADR-041. Determina icono/label en la
 * UI; el filtro de viajes opera por bounding box, no por tipo.
 */
export const tipoZonaStakeholderEnum = pgEnum('tipo_zona_stakeholder', [
  'puerto',
  'mercado_abastos',
  'polo_industrial',
  'zona_franca',
]);

/**
 * Organizaciones stakeholder — entidades de pertenencia para usuarios con
 * rol `stakeholder_sostenibilidad`. Paralelas a `empresas` (no hijas).
 * Alta solo por platform-admin; soft-delete via `eliminado_en`.
 *
 * `region_ambito`: código ISO 3166-2:CL (e.g. `CL-RM`) o NULL = ámbito
 * nacional. Determina el filtro geográfico de los datos agregados.
 *
 * `sector_ambito`: slug libre (`transporte-carga`, `manufactura`) o NULL =
 * todos los sectores. Determina el filtro sectorial.
 */
export const organizacionesStakeholder = pgTable(
  'organizaciones_stakeholder',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    nombreLegal: varchar('nombre_legal', { length: 200 }).notNull(),
    tipo: stakeholderOrgTypeEnum('tipo').notNull(),
    regionAmbito: varchar('region_ambito', { length: 50 }),
    sectorAmbito: varchar('sector_ambito', { length: 100 }),
    createdByAdminId: uuid('creado_por_admin_id').references(() => users.id),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('eliminado_en', { withTimezone: true }),
  },
  (table) => ({
    tipoIdx: index('idx_organizaciones_stakeholder_tipo').on(table.tipo),
    regionIdx: index('idx_organizaciones_stakeholder_region').on(table.regionAmbito),
    nombreLegalCheck: check(
      'organizaciones_stakeholder_nombre_legal_check',
      sql`length(${table.nombreLegal}) >= 3`,
    ),
  }),
);

/**
 * Zonas stakeholder — D11 / ADR-041. Geografía curada por migration para
 * agregaciones del rol `stakeholder_sostenibilidad`. Bounding box
 * axis-aligned en lat/lng WGS84. No relacionada con `zones` (zonas
 * operativas del transportista).
 *
 * El `slug` es estable y URL-safe — la UI del drill-down navega a
 * `/app/stakeholder/zonas/$slug`. CHECK constraints garantizan
 * `lat_min < lat_max` y `lng_min < lng_max` a nivel DB; el schema Zod
 * (`packages/shared-schemas/src/domain/zona-stakeholder.ts`) replica la
 * validación para feedback temprano antes de la INSERT.
 */
export const zonasStakeholder = pgTable(
  'zonas_stakeholder',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: varchar('slug', { length: 60 }).notNull().unique(),
    nombre: varchar('nombre', { length: 120 }).notNull(),
    regionCode: varchar('region_code', { length: 8 }).notNull(),
    tipo: tipoZonaStakeholderEnum('tipo').notNull(),
    latMin: numeric('lat_min', { precision: 10, scale: 7, mode: 'number' }).notNull(),
    latMax: numeric('lat_max', { precision: 10, scale: 7, mode: 'number' }).notNull(),
    lngMin: numeric('lng_min', { precision: 10, scale: 7, mode: 'number' }).notNull(),
    lngMax: numeric('lng_max', { precision: 10, scale: 7, mode: 'number' }).notNull(),
    comunaCodes: text('comuna_codes').array().notNull().default(sql`ARRAY[]::text[]`),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    activeIdx: index('idx_zonas_stakeholder_active').on(table.isActive),
    tipoIdx: index('idx_zonas_stakeholder_tipo').on(table.tipo),
    bboxLatCheck: check('zonas_stakeholder_bbox_lat_check', sql`${table.latMin} < ${table.latMax}`),
    bboxLngCheck: check('zonas_stakeholder_bbox_lng_check', sql`${table.lngMin} < ${table.lngMax}`),
  }),
);

/**
 * Memberships — relación N:M entre usuario y entidad de pertenencia.
 *
 * ADR-034 introduce XOR entre `empresaId` y `organizacionStakeholderId`:
 * una membership pertenece a una empresa O a una organización stakeholder,
 * nunca a ambas, nunca a ninguna. El CHECK constraint en DB lo enforce
 * (migration 0031).
 */
export const memberships = pgTable(
  'membresias',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('usuario_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /**
     * Empresa a la que pertenece la membership. NULL si la membership es
     * de tipo stakeholder (ver `organizacionStakeholderId`). Aplica XOR
     * constraint en DB.
     */
    empresaId: uuid('empresa_id').references(() => empresas.id, { onDelete: 'restrict' }),
    /**
     * Organización stakeholder a la que pertenece la membership. NULL si
     * la membership pertenece a una empresa comercial. Aplica XOR
     * constraint en DB con `empresaId`.
     */
    organizacionStakeholderId: uuid('organizacion_stakeholder_id').references(
      () => organizacionesStakeholder.id,
      { onDelete: 'restrict' },
    ),
    role: membershipRoleEnum('rol').notNull(),
    /**
     * El despachador puede aceptar o rechazar ofertas solo con este flag.
     * Dueño y admin no lo consultan: aceptan por rol. Default false para
     * no abrir el contrato a membresías que ya existían (migración 0071).
     */
    puedeAceptarOfertas: boolean('puede_aceptar_ofertas').notNull().default(false),
    status: membershipStatusEnum('estado').notNull().default('pendiente_invitacion'),
    invitedByUserId: uuid('invitado_por_id').references(() => users.id),
    invitedAt: timestamp('invitado_en', { withTimezone: true }).notNull().defaultNow(),
    joinedAt: timestamp('unido_en', { withTimezone: true }),
    removedAt: timestamp('removido_en', { withTimezone: true }),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userEmpresaUnique: unique('uq_membresias_usuario_empresa').on(table.userId, table.empresaId),
    // SQL-only (0040): uq_membresias_usuario_org_stakeholder — unique
    // parcial (usuario_id, organizacion_stakeholder_id) WHERE org IS NOT
    // NULL. Drizzle no representa índices parciales; convención del repo.
    userIdx: index('idx_membresias_usuario').on(table.userId),
    empresaIdx: index('idx_membresias_empresa').on(table.empresaId),
    orgStakeholderIdx: index('idx_membresias_org_stakeholder').on(table.organizacionStakeholderId),
    roleIdx: index('idx_membresias_rol').on(table.role),
    statusIdx: index('idx_membresias_estado').on(table.status),
    empresaXorStakeholder: check(
      'chk_membresia_empresa_xor_stakeholder',
      sql`(${table.empresaId} IS NOT NULL AND ${table.organizacionStakeholderId} IS NULL)
          OR (${table.empresaId} IS NULL AND ${table.organizacionStakeholderId} IS NOT NULL)`,
    ),
  }),
);

// =============================================================================
// CAPACIDADES TRANSPORTISTA
// =============================================================================

/**
 * Vehículos de un transportista. Cada vehículo pertenece a una empresa.
 * Incluye perfil energético (tipo combustible, peso vacío, consumo
 * baseline) — insumo del carbon-calculator.
 */
export const vehicles = pgTable(
  'vehiculos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    plate: varchar('patente', { length: 12 }).notNull().unique(),
    vehicleType: vehicleTypeEnum('tipo_vehiculo').notNull(),
    capacityKg: integer('capacidad_kg').notNull(),
    capacityM3: integer('capacidad_m3'),
    year: integer('anio'),
    brand: varchar('marca', { length: 50 }),
    model: varchar('modelo', { length: 100 }),
    fuelType: fuelTypeEnum('tipo_combustible'),
    /**
     * VIN (migración 0106). NULL = no declarado. Se guarda normalizado: 17
     * caracteres en mayúsculas, sin I, O ni Q. Único entre los no nulos.
     */
    vin: varchar('vin', { length: 17 }),
    /** Peso en vacío del vehículo, kg. Insumo carbon-calculator. */
    curbWeightKg: integer('peso_vacio_kg'),
    /** Consumo base L/100km a carga normal. Null = no declarado. */
    consumptionLPer100kmBaseline: numeric('consumo_l_por_100km_base', { precision: 5, scale: 2 }),
    teltonikaImei: varchar('teltonika_imei', { length: 20 }).unique(),
    /**
     * D1 — IMEI **espejo**: cuando se setea, los endpoints de lectura
     * (`/ubicacion`, `/flota`, `/telemetria`) leen `telemetria_puntos`
     * filtrando por `imei = teltonika_imei_espejo` en vez de por
     * `vehiculo_id`. Esto permite que un vehículo "mire" el stream
     * telemetry de otro vehículo físico sin contaminar su data ni romper
     * el FK de `telemetria_puntos.vehiculo_id`.
     *
     * Caso de uso: demo en producción que muestra los datos reales del
     * Teltonika de Van Oosterwyk en un vehículo sintético del carrier
     * demo, mientras Van Oosterwyk sigue recibiendo su data normal.
     *
     * Mutuamente excluyente con `teltonika_imei`: un vehículo o tiene
     * device propio (escribe data nueva) o mira un IMEI ajeno (lee data
     * existente). Validado en runtime, no en BD (para evitar trigger).
     */
    teltonikaImeiEspejo: varchar('teltonika_imei_espejo', { length: 20 }),
    /**
     * Provisioning de la sonda Dallas (IO 72) cableada al Teltonika (migración
     * 0051). true → el endpoint expone `temperatura_c`; false → `null` sin
     * importar el crudo (0°C es lectura válida de cadena de frío, indistinguible
     * por VALOR de "sin sensor" — ver `.specs/sensor-temperatura-flag/`).
     * Desacoplado de `bodyType='refrigerado'` (carrocería ≠ sonda cableada).
     */
    tieneSensorTemperatura: boolean('tiene_sensor_temperatura').notNull().default(false),
    /**
     * Litros del estanque (migración 0057). NULL = no declarada: un AVL 84
     * leído como porcentaje no se convierte a litros. Rango (0, 2000].
     */
    capacidadEstanqueL: numeric('capacidad_estanque_l', {
      precision: 7,
      scale: 2,
      mode: 'number',
    }),
    /**
     * IO CAN que se puede usar para combustible. `sin_sensor` (default) no
     * inventa litros aunque el ping traiga 84/83/89. NULL legado = sin_sensor.
     */
    fuenteCombustibleCan: text('fuente_combustible_can').default('sin_sensor'),
    lastInspectionAt: timestamp('ultima_inspeccion_en', { withTimezone: true }),
    inspectionExpiresAt: timestamp('inspeccion_expira_en', { withTimezone: true }),
    vehicleStatus: vehicleStatusEnum('estado_vehiculo').notNull().default('activo'),
    /**
     * W4a (migración 0048, ADR-073) — motriz vs arrastre. DEFAULT 'motriz'
     * clasifica correctamente 8 de los 9 tipos legacy (solo semi_remolque
     * es arrastre, corregido por el backfill de la migración).
     */
    unitCategory: categoriaUnidadEnum('categoria_unidad').notNull().default('motriz'),
    /**
     * Subtipo dentro de `unitCategory`. NULL solo en filas legacy backfilled
     * best-effort (caveat D4.1: camion_pesado/refrigerado/tanque pueden
     * estar mal clasificados, revisar en W4b UI). Toda escritura nueva lo
     * exige vía Zod (D4.2) — el NOT NULL retroactivo es la fase contract.
     */
    unitType: tipoUnidadEnum('tipo_unidad'),
    /** Carrocería, ortogonal a categoría/tipo. NULL = no declarada. */
    bodyType: tipoCarroceriaEnum('carroceria'),
    /**
     * Unidad de un tercero (migración 0079, ADR-090 decisión 2): un vehículo
     * que la transportista registra y opera sin ser suyo. Se declara en la
     * ruta igual que uno propio; responde la empresa que aceptó la carga.
     */
    esDeTercero: boolean('es_de_tercero').notNull().default(false),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // Índice compuesto del hot path de matching (runMatching → best-fit de
    // vehículos aptos): WHERE empresa_id IN (...) AND estado_vehiculo='activo'
    // AND capacidad_kg >= X  ORDER BY capacidad_kg, id. Las columnas en este
    // orden permiten: igualdad sobre empresa_id (IN) + estado_vehiculo, rango
    // sobre capacidad_kg, y entregan el orden (capacidad_kg, id) que hace el
    // best-fit determinista (skill empty-leg-matching §7). Creado en 0041.
    empresaEstadoCapacidadIdx: index('idx_vehiculos_empresa_estado_capacidad').on(
      table.empresaId,
      table.vehicleStatus,
      table.capacityKg,
      table.id,
    ),
    // idx_vehiculos_empresa (single-column) dropeado en 0041: el compuesto de
    // arriba lo cubre como prefijo (empresa_id es su columna líder), así que
    // toda query por empresa_id solo —incl. el check del FK a empresas— sigue
    // indexada. Mismo criterio anti-redundancia que 0040.
    typeIdx: index('idx_vehiculos_tipo').on(table.vehicleType),
    statusIdx: index('idx_vehiculos_estado').on(table.vehicleStatus),
    // idx_vehiculos_teltonika_imei dropeado en 0040: duplicaba el UNIQUE
    // implícito de .unique() en la columna.
    // W4a (migración 0048) — espejo runtime en
    // packages/shared-schemas/src/domain/vehicle.ts
    // (validarCoherenciaUnidadVehiculo) + Zod local de
    // apps/api/src/routes/vehiculos.ts (422 antes de BD). Tolerante a NULL:
    // una fila legacy sin tipo_unidad no viola el CHECK.
    tipoCategoriaCheck: check(
      'chk_vehiculos_tipo_categoria',
      sql`${table.unitType} IS NULL OR ((${table.unitCategory} = 'arrastre') = (${table.unitType} IN ('semirremolque', 'remolque')))`,
    ),
    capacidadEstanqueCheck: check(
      'chk_vehiculos_capacidad_estanque_l',
      sql`${table.capacidadEstanqueL} IS NULL OR (${table.capacidadEstanqueL} > 0 AND ${table.capacidadEstanqueL} <= 2000)`,
    ),
    vinCheck: check(
      'chk_vehiculos_vin',
      sql`${table.vin} IS NULL OR ${table.vin} ~ '^[A-HJ-NPR-Z0-9]{17}$'`,
    ),
    vinUq: uniqueIndex('uq_vehiculos_vin').on(table.vin).where(sql`vin IS NOT NULL`),
    fuenteCombustibleCanCheck: check(
      'chk_vehiculos_fuente_combustible_can',
      sql`${table.fuenteCombustibleCan} IS NULL OR ${table.fuenteCombustibleCan} IN ('84', '83', '89', 'sin_sensor')`,
    ),
  }),
);

/**
 * Sucursales de un generador de carga. Permite que un shipper tenga
 * múltiples puntos de origen/destino físicos — ej. una cadena de retail
 * con bodegas en distintas ciudades, o un fabricante que mueve producto
 * desde planta a centro de distribución (intra-empresa).
 *
 * Una oferta puede asociarse opcionalmente a una sucursal origen y/o
 * destino (FK nullable en `ofertas`, futuro). Eso permite que el carrier
 * vea contexto adicional ("Recogida en Sucursal Maipú") y que el shipper
 * filtre estadísticas por sucursal.
 */
export const sucursalesEmpresa = pgTable(
  'sucursales_empresa',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    nombre: varchar('nombre', { length: 100 }).notNull(),
    addressStreet: varchar('direccion_calle', { length: 200 }).notNull(),
    addressCity: varchar('direccion_ciudad', { length: 100 }).notNull(),
    addressRegion: varchar('direccion_region', { length: 4 }).notNull(),
    /**
     * Coordenadas centrado del punto de origen/destino. NULL si el shipper
     * todavía no las completó. La UI las pide cuando se intenta usar la
     * sucursal en una oferta — sin coords no se puede calcular distancia
     * ni eco-route.
     */
    latitude: numeric('latitud', { precision: 10, scale: 7 }),
    longitude: numeric('longitud', { precision: 10, scale: 7 }),
    /**
     * Horario de operación libre en español (ej. "L-V 8-18, S 9-14").
     * MVP es texto; iteraremos a horarios estructurados cuando el matching
     * los necesite para auto-rechazar ofertas fuera de ventana.
     */
    operatingHours: varchar('horario_operacion', { length: 200 }),
    isActive: boolean('es_activa').notNull().default(true),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('eliminado_en', { withTimezone: true }),
  },
  (table) => ({
    empresaIdx: index('idx_sucursales_empresa').on(table.empresaId),
    activeIdx: index('idx_sucursales_activas')
      .on(table.empresaId, table.isActive)
      .where(sql`${table.deletedAt} IS NULL`),
  }),
);

/**
 * D6 — Documentos legales/operacionales del vehículo. Reflejan los
 * requisitos del DS 170 + Ley Tránsito Chile: revisión técnica anual,
 * permiso circulación, SOAP, etc.
 *
 * Para demo: `archivo_url` es texto libre (acepta links de Google Drive,
 * Dropbox, etc.). Upload directo a GCS + signed URLs queda como follow-up.
 *
 * `estado` se persiste y se actualiza al crear/editar para que el
 * dashboard de cumplimiento pueda hacer queries rápidas sin recalcular
 * vs NOW() cada vez.
 */
export const documentosVehiculo = pgTable(
  'documentos_vehiculo',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    vehicleId: uuid('vehiculo_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'cascade' }),
    tipo: documentoVehiculoTipoEnum('tipo').notNull(),
    /**
     * URL externa al archivo (Google Drive, Dropbox, Box, S3 público).
     * Demo accepta cualquier URL https. Validación real (GCS signed URLs)
     * en follow-up.
     */
    archivoUrl: text('archivo_url'),
    fechaEmision: date('fecha_emision', { mode: 'string' }),
    /**
     * Para documentos sin vencimiento (e.g. padrón) queda NULL. La query
     * del dashboard ignora estos (estado siempre 'vigente').
     */
    fechaVencimiento: date('fecha_vencimiento', { mode: 'string' }),
    estado: documentoEstadoEnum('estado').notNull().default('vigente'),
    notas: text('notas'),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    vehicleIdx: index('idx_docs_vehiculo_vehiculo').on(table.vehicleId),
    expiryIdx: index('idx_docs_vehiculo_vencimiento').on(table.fechaVencimiento),
    estadoIdx: index('idx_docs_vehiculo_estado').on(table.estado),
  }),
);

/**
 * D6 — Documentos del conductor (licencia, antecedentes, psicotécnico,
 * curso B6, etc.). Mismo patrón que `documentos_vehiculo`.
 */
export const documentosConductor = pgTable(
  'documentos_conductor',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conductorId: uuid('conductor_id')
      .notNull()
      .references(() => conductores.id, { onDelete: 'restrict' }),
    tipo: documentoConductorTipoEnum('tipo').notNull(),
    archivoUrl: text('archivo_url'),
    fechaEmision: date('fecha_emision', { mode: 'string' }),
    fechaVencimiento: date('fecha_vencimiento', { mode: 'string' }),
    estado: documentoEstadoEnum('estado').notNull().default('vigente'),
    notas: text('notas'),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    conductorIdx: index('idx_docs_conductor_conductor').on(table.conductorId),
    expiryIdx: index('idx_docs_conductor_vencimiento').on(table.fechaVencimiento),
    estadoIdx: index('idx_docs_conductor_estado').on(table.estado),
  }),
);

/**
 * Booster Fleet — mantenciones que programa el dueño del transportista.
 * La vigencia (vencida / próxima / programada / realizada) se calcula al
 * leer; acá solo se persiste el cierre. Expand-only, migración 0086.
 */
export const mantencionesVehiculo = pgTable(
  'mantenciones_vehiculo',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    vehiculoId: uuid('vehiculo_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'restrict' }),
    tipo: text('tipo').notNull(),
    titulo: varchar('titulo', { length: 160 }).notNull(),
    programadaPara: date('programada_para', { mode: 'string' }).notNull(),
    kilometrajeObjetivo: integer('kilometraje_objetivo'),
    /** Horas de motor desde que se programa (migración 0109). */
    horasMotorObjetivo: integer('horas_motor_objetivo'),
    /** Lo ya contado desde la telemetría, y hasta cuándo (NULL: desde `creado_en`). */
    segundosMotor: integer('segundos_motor').notNull().default(0),
    motorContadoHasta: timestamp('motor_contado_hasta', { withTimezone: true }),
    realizadaEn: timestamp('realizada_en', { withTimezone: true }),
    kilometrajeRealizado: integer('kilometraje_realizado'),
    canceladaEn: timestamp('cancelada_en', { withTimezone: true }),
    notas: text('notas'),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    empresaFechaIdx: index('idx_mantenciones_empresa_fecha').on(
      table.empresaId,
      table.programadaPara,
    ),
    vehiculoIdx: index('idx_mantenciones_vehiculo').on(table.vehiculoId),
    tipoCheck: check(
      'ck_mantenciones_tipo',
      sql`${table.tipo} IN ('preventiva', 'correctiva', 'inspeccion')`,
    ),
    tituloCheck: check('ck_mantenciones_titulo', sql`char_length(${table.titulo}) >= 3`),
    kmObjetivoCheck: check(
      'ck_mantenciones_km_objetivo',
      sql`${table.kilometrajeObjetivo} IS NULL OR ${table.kilometrajeObjetivo} >= 0`,
    ),
    horasMotorObjetivoCheck: check(
      'ck_mantenciones_horas_motor_objetivo',
      sql`${table.horasMotorObjetivo} IS NULL OR ${table.horasMotorObjetivo} >= 1`,
    ),
    kmRealizadoCheck: check(
      'ck_mantenciones_km_realizado',
      sql`${table.kilometrajeRealizado} IS NULL OR ${table.kilometrajeRealizado} >= 0`,
    ),
    cierreCheck: check(
      'ck_mantenciones_cierre',
      sql`${table.realizadaEn} IS NULL OR ${table.canceladaEn} IS NULL`,
    ),
  }),
);

/**
 * D2 — Posiciones GPS reportadas por el browser del conductor para vehículos
 * SIN Teltonika asociado. Stream paralelo a `telemetria_puntos` (que es el
 * canal Teltonika). Los endpoints de lectura `/vehiculos/:id/ubicacion` y
 * `/vehiculos/flota` consultan ambos streams y devuelven el más reciente.
 *
 * Source siempre 'browser' por ahora; campo reservado para futuros canales
 * (e.g. driver app nativa, IoT plug-and-play sin Teltonika).
 */
export const posicionesMovilConductor = pgTable(
  'posiciones_movil_conductor',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    assignmentId: uuid('asignacion_id'),
    vehicleId: uuid('vehiculo_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'restrict' }),
    /**
     * User id del conductor que reporta (en lugar de driver_id del
     * conductor.id) para mantener trazabilidad incluso cuando se borra el
     * registro `conductores` por baja del carrier.
     */
    userId: uuid('usuario_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    timestampDevice: timestamp('timestamp_device', { withTimezone: true }).notNull(),
    timestampReceivedAt: timestamp('timestamp_recibido_en', { withTimezone: true })
      .notNull()
      .defaultNow(),
    latitude: numeric('latitud', { precision: 10, scale: 7 }).notNull(),
    longitude: numeric('longitud', { precision: 10, scale: 7 }).notNull(),
    /** Precisión reportada por el browser en metros. Null si no disponible. */
    accuracyM: numeric('precision_m', { precision: 8, scale: 2 }),
    speedKmh: numeric('velocidad_kmh', { precision: 6, scale: 2 }),
    headingDeg: smallint('rumbo_deg'),
    source: varchar('fuente', { length: 20 }).notNull().default('browser'),
  },
  (table) => ({
    vehicleTsIdx: index('idx_posmovil_vehiculo_ts').on(table.vehicleId, table.timestampDevice),
    userTsIdx: index('idx_posmovil_usuario_ts').on(table.userId, table.timestampDevice),
  }),
);

/**
 * Eco-routing en tiempo real (T10-23, ADR-012 Capa 1). Una fila por
 * congestión detectada durante un viaje activo: si hubo alternativa material
 * (`estado = sugerida`) lleva la ruta propuesta y la respuesta explícita del
 * conductor; si no, queda como `congestion_sin_alternativa` (registro de la
 * detección). Adopción = sugeridas con respuesta `aceptada` / sugeridas
 * enviadas. Sin `empresa_id`: se accede siempre por asignación y conductor.
 */
export const estadoSugerenciaRutaEnum = pgEnum('estado_sugerencia_ruta', [
  'congestion_sin_alternativa',
  'sugerida',
]);
export const motivoSugerenciaRutaEnum = pgEnum('motivo_sugerencia_ruta', ['emisiones', 'tiempo']);
export const respuestaSugerenciaRutaEnum = pgEnum('respuesta_sugerencia_ruta', [
  'aceptada',
  'rechazada',
]);

export const sugerenciasRuta = pgTable(
  'sugerencias_ruta',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assignmentId: uuid('asignacion_id')
      .notNull()
      .references(() => assignments.id, { onDelete: 'cascade' }),
    tripId: uuid('viaje_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    estado: estadoSugerenciaRutaEnum('estado').notNull(),
    /** Inicio de la racha lenta (< 10 km/h sostenido). */
    congestionDesde: timestamp('congestion_desde', { withTimezone: true }).notNull(),
    detectedAt: timestamp('detectada_en', { withTimezone: true }).notNull().defaultNow(),
    latitude: numeric('posicion_lat', { precision: 10, scale: 7 }).notNull(),
    longitude: numeric('posicion_lng', { precision: 10, scale: 7 }).notNull(),
    averageSpeedKmh: numeric('velocidad_media_kmh', { precision: 6, scale: 2 }).notNull(),
    motivo: motivoSugerenciaRutaEnum('motivo'),
    alternativePolyline: text('polyline_alternativa'),
    savingSeconds: integer('ahorro_segundos'),
    savingKgco2e: numeric('ahorro_kgco2e', { precision: 10, scale: 3 }),
    currentKgco2e: numeric('kgco2e_actual', { precision: 10, scale: 3 }),
    /** Cuándo se despachó el Web Push (null si el conductor no tiene suscripción). */
    sentAt: timestamp('enviada_en', { withTimezone: true }),
    respuesta: respuestaSugerenciaRutaEnum('respuesta'),
    respondedAt: timestamp('respondida_en', { withTimezone: true }),
  },
  (table) => ({
    asignacionDetectadaIdx: index('idx_sugerencias_ruta_asignacion_detectada').on(
      table.assignmentId,
      table.detectedAt,
    ),
    sugeridaCompletaCheck: check(
      'ck_sugerencias_ruta_sugerida_completa',
      sql`${table.estado} <> 'sugerida' OR (${table.motivo} IS NOT NULL AND ${table.alternativePolyline} IS NOT NULL AND ${table.savingSeconds} IS NOT NULL)`,
    ),
    respuestaConFechaCheck: check(
      'ck_sugerencias_ruta_respuesta_con_fecha',
      sql`(${table.respuesta} IS NULL) = (${table.respondedAt} IS NULL)`,
    ),
  }),
);

/**
 * Conductores — perfil profesional separado de `users` (que es la identidad
 * Firebase / auth). Un user puede ser conductor en una sola empresa
 * transportista (UNIQUE user_id) — si cambia de carrier, se da de baja y se
 * crea de nuevo. La empresa debe ser transportista (validado en runtime, no
 * en BD para mantener flexibilidad cuando una empresa cambia su flag).
 *
 * NO relación 1:1 conductor↔vehículo: la asignación de un conductor a un
 * viaje específico vive en `asignaciones`. Un mismo conductor puede operar
 * varios vehículos (turnos, reemplazos) y un mismo vehículo puede ser
 * operado por varios conductores. La validación de "licencia vencida" o
 * "extranjero en ruta a puerto restringido" se hace al crear la asignación,
 * no en este modelo.
 *
 * Soft delete vía `deletedAt`: cuando un conductor deja la empresa quedan
 * referenciado por sus asignaciones históricas para auditoría.
 */
export const conductores = pgTable(
  'conductores',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('usuario_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'restrict' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    licenseClass: licenciaClaseEnum('licencia_clase').notNull(),
    licenseNumber: varchar('licencia_numero', { length: 50 }).notNull(),
    /**
     * Vencimiento de la licencia. DATE en Postgres (sin hora) — la
     * resolución diaria es suficiente y simplifica chequeos contra NOW().
     */
    // DATE en la base (migración 0021, a propósito: fecha sin hora). Se declara
    // como `date` en modo string ("YYYY-MM-DD"): declararla `timestamp` hacía que
    // Drizzle le pegara "+0000" al valor del driver y produjera un Date INVÁLIDO
    // (500 en GET /conductores/:id, vencimientos en null en la lista — 2026-09-14).
    licenseExpiry: date('licencia_vencimiento', { mode: 'string' }).notNull(),
    /**
     * `true` si el conductor no es chileno residente. Algunos puertos
     * (San Antonio, Valparaíso) y plantas industriales bloquean el ingreso
     * de conductores extranjeros — se valida al asignar viaje, no acá.
     */
    isExtranjero: boolean('es_extranjero').notNull().default(false),
    driverStatus: driverStatusEnum('estado_conductor').notNull().default('activo'),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
    /** Soft delete — cuando el conductor deja la empresa. */
    deletedAt: timestamp('eliminado_en', { withTimezone: true }),
  },
  (table) => ({
    empresaIdx: index('idx_conductores_empresa').on(table.empresaId),
    statusIdx: index('idx_conductores_estado').on(table.driverStatus),
    expiryIdx: index('idx_conductores_licencia_vencimiento').on(table.licenseExpiry),
    notDeletedIdx: index('idx_conductores_no_eliminados')
      .on(table.empresaId, table.driverStatus)
      .where(sql`${table.deletedAt} IS NULL`),
  }),
);

/**
 * Zonas operativas de un transportista. Define dónde puede operar.
 */
export const zones = pgTable(
  'zonas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    regionCode: varchar('codigo_region', { length: 4 }).notNull(),
    /** Códigos comuna DPA INE Chile. NULL = toda la región. */
    comunaCodes: text('codigos_comuna').array(),
    zoneType: zoneTypeEnum('tipo_zona').notNull(),
    isActive: boolean('es_activa').notNull().default(true),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    empresaIdx: index('idx_zonas_empresa').on(table.empresaId),
    regionIdx: index('idx_zonas_region').on(table.regionCode),
    typeIdx: index('idx_zonas_tipo').on(table.zoneType),
  }),
);

// =============================================================================
// OPERACIONES
// =============================================================================

/**
 * Trip request canónico (`viajes` en SQL). Las métricas ESG NO viven acá
 * — tabla aparte `metricas_viaje` (1:1).
 */
export const trips = pgTable(
  'viajes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    trackingCode: varchar('codigo_seguimiento', { length: 12 }).notNull().unique(),
    /** Empresa generador de carga. Null si todavía es draft anónimo (WhatsApp pre-binding). */
    generadorCargaEmpresaId: uuid('generador_carga_empresa_id').references(() => empresas.id),
    /** Para trazabilidad cuando viene por WhatsApp anónimo. */
    generadorCargaWhatsapp: varchar('generador_carga_whatsapp', { length: 20 }),
    createdByUserId: uuid('creado_por_id').references(() => users.id),
    originAddressRaw: text('origen_direccion_raw').notNull(),
    originRegionCode: varchar('origen_codigo_region', { length: 4 }),
    originComunaCode: varchar('origen_codigo_comuna', { length: 10 }),
    /**
     * Lat/lng del origen geocodificado (Task 2, plan medicion-huella-segmento):
     * ancla del geofence de recogida. NULL = sin geocodificar (viaje previo a
     * la migración, o geocodificación degradada en T4) — nunca 0/0. Misma
     * precisión que `posiciones_movil_conductor`. Naming inglés total (PO).
     */
    originLatitude: numeric('origin_latitude', { precision: 10, scale: 7 }),
    originLongitude: numeric('origin_longitude', { precision: 10, scale: 7 }),
    destinationAddressRaw: text('destino_direccion_raw').notNull(),
    destinationRegionCode: varchar('destino_codigo_region', { length: 4 }),
    destinationComunaCode: varchar('destino_codigo_comuna', { length: 10 }),
    /**
     * Lat/lng del destino marcado por el generador (sugerencia, pin o link).
     * NULL = sin punto (viaje previo a 0064, o solo texto). Misma precisión
     * y el mismo naming inglés que origin_latitude / origin_longitude.
     */
    destinationLatitude: numeric('destination_latitude', { precision: 10, scale: 7 }),
    destinationLongitude: numeric('destination_longitude', { precision: 10, scale: 7 }),
    cargoType: cargoTypeEnum('tipo_carga').notNull(),
    cargoWeightKg: integer('carga_peso_kg'),
    cargoVolumeM3: integer('carga_volumen_m3'),
    cargoDescription: text('carga_descripcion'),
    pickupDateRaw: varchar('recogida_fecha_raw', { length: 200 }).notNull(),
    pickupWindowStart: timestamp('recogida_ventana_inicio', { withTimezone: true }),
    pickupWindowEnd: timestamp('recogida_ventana_fin', { withTimezone: true }),
    /**
     * Precio sugerido por generador de carga o admin. Null si pricing-engine
     * sugerirá. En viajes que congelaron tasa (`comision_pct_aplicada`) es el
     * precio del viaje: el neto que paga el generador (ADR-094 §1).
     */
    proposedPriceClp: integer('precio_propuesto_clp'),
    /**
     * Phase 5 PR-L3b — Datos opcionales del consignee. Si presentes,
     * el WhatsApp tracking link se envía DIRECTO al destinatario al
     * asignar (vs forwarding manual del shipper). Opt-in deliberado
     * por privacy: shipper decide si quiere experiencia Uber-like
     * para su recipient.
     */
    consigneeName: varchar('destinatario_nombre', { length: 100 }),
    consigneeWhatsappE164: varchar('destinatario_whatsapp_e164', { length: 20 }),
    // seguimiento-por-correo (0073): correo opcional del destinatario.
    consigneeEmail: varchar('destinatario_email', { length: 254 }),
    // editar-anular-cargas (0075): datos libres de la carga (§12-P4).
    notes: text('notas'),
    reference: varchar('referencia', { length: 100 }),
    /**
     * Override por viaje del opt-in de medición de huella. NULL = heredar el
     * default de la empresa (`empresas.carbon_measurement_enabled`); true/false
     * fuerza/desactiva la medición para este viaje (Task 1, plan
     * medicion-huella-segmento). Naming inglés total (decisión PO).
     */
    carbonMeasurementOverride: boolean('carbon_measurement_override'),
    /**
     * ADR-079 §2 — modalidad fijada al publicar (default spot). `programada`
     * solo para generadores con contrato programado habilitado.
     */
    modalidadCarga: modalidadCargaEnum('modalidad_carga').notNull().default('spot'),
    /** ADR-079 §2 — tasa congelada al publicar; un cambio de config no la mueve. */
    comisionPctAplicada: numeric('comision_pct_aplicada', { precision: 5, scale: 2 }),
    /** ADR-079 §2 — versión de configuración comercial vigente al publicar. */
    configuracionComercialId: uuid('configuracion_comercial_id').references(
      () => configuracionComercial.id,
    ),
    /**
     * BARH-24 — origen del alta. `marketplace` (default) pasa por matching;
     * `propio_transportista` lo crea el carrier fuera del matching.
     */
    origenAlta: text('origen_alta').notNull().default('marketplace'),
    /** Cliente externo (solo cuando origen_alta = propio_transportista). */
    clienteExternoNombre: text('cliente_externo_nombre'),
    clienteExternoRut: text('cliente_externo_rut'),
    clienteExternoContacto: text('cliente_externo_contacto'),
    /** Correo del cliente externo (`.specs/frente2-cierre` D2): ahí se le envía el certificado. */
    clienteExternoCorreo: varchar('cliente_externo_correo', { length: 254 }),
    /**
     * ADR-095 §1 (migración 0097) — cómo se asigna la carga. `automatica` es
     * la de siempre: queda asignado el primero que acepta. Las otras tres las
     * usan los frentes 3 a 6 de `.specs/asignacion-el-generador-elige`.
     */
    formaAsignacion: varchar('forma_asignacion', { length: 20 })
      .$type<FormaAsignacionDdl>()
      .notNull()
      .default('automatica'),
    /** Hasta cuándo puede elegir el generador (`elijo_yo`, `pido_ofertas`, `directa`). */
    plazoEleccionHasta: timestamp('plazo_eleccion_hasta', { withTimezone: true }),
    /** A cuántos transportistas se invita. NULL = todos los que cumplen. */
    invitadosMax: integer('invitados_max'),
    /** Tope del precio del viaje en `pido_ofertas` (lo que paga el generador, neto). */
    precioMaximoClp: integer('precio_maximo_clp'),
    /** `directa`: el transportista al que el generador invita. */
    transportistaInvitadoEmpresaId: uuid('transportista_invitado_empresa_id').references(
      () => empresas.id,
      { onDelete: 'restrict' },
    ),
    /** `directa`: a qué forma pasa la carga si el invitado no acepta. */
    formaSiNoAcepta: varchar('forma_si_no_acepta', { length: 20 }).$type<FormaAsignacionDdl>(),
    status: tripStatusEnum('estado').notNull().default('esperando_match'),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    generadorCargaEmpresaIdx: index('idx_viajes_generador_carga_empresa').on(
      table.generadorCargaEmpresaId,
    ),
    generadorCargaWhatsappIdx: index('idx_viajes_generador_carga_whatsapp').on(
      table.generadorCargaWhatsapp,
    ),
    statusIdx: index('idx_viajes_estado').on(table.status),
    notasLargoCheck: check(
      'ck_viajes_notas_largo',
      sql`${table.notes} IS NULL OR char_length(${table.notes}) <= 1000`,
    ),
    origenAltaCheck: check(
      'ck_viajes_origen_alta',
      sql`${table.origenAlta} IN ('marketplace', 'propio_transportista')`,
    ),
    clientePropioCheck: check(
      'ck_viajes_cliente_propio',
      sql`${table.origenAlta} = 'marketplace'
        OR (
          ${table.origenAlta} = 'propio_transportista'
          AND (
            (
              ${table.generadorCargaEmpresaId} IS NOT NULL
              AND ${table.clienteExternoNombre} IS NULL
              AND ${table.clienteExternoRut} IS NULL
              AND ${table.clienteExternoContacto} IS NULL
            )
            OR (
              ${table.generadorCargaEmpresaId} IS NULL
              AND ${table.clienteExternoNombre} IS NOT NULL
            )
          )
        )`,
    ),
    originRegionIdx: index('idx_viajes_origen_region').on(table.originRegionCode),
    createdIdx: index('idx_viajes_creado').on(table.createdAt),
  }),
);

/**
 * Offer = matching engine output, enviada al transportista.
 *
 * UNIQUE (viaje_id, empresa_id): un mismo transportista no recibe dos
 * ofertas para la misma carga.
 */
export const offers = pgTable(
  'ofertas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tripId: uuid('viaje_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'restrict' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    suggestedVehicleId: uuid('vehiculo_sugerido_id').references(() => vehicles.id),
    /** Score 0-1 multiplicado por 1000 (entero) para evitar floats. */
    score: integer('puntaje').notNull(),
    status: offerStatusEnum('estado').notNull().default('pendiente'),
    responseChannel: offerResponseChannelEnum('canal_respuesta'),
    rejectionReason: text('razon_rechazo'),
    /**
     * Lo que recibe el transportista. NULL solo en una invitación de «Pido
     * ofertas» que el transportista todavía no responde (migración 0101).
     */
    proposedPriceClp: integer('precio_propuesto_clp'),
    /**
     * ADR-095 §2 (migración 0098) — la oferta es una postulación vigente
     * (`postulada` o `elegida`). Existe para el índice único: Postgres no deja
     * usar en un índice un valor de enum creado en la misma tanda de
     * migraciones, y una base nueva las aplica todas juntas.
     */
    postulacionViva: boolean('postulacion_viva').notNull().default(false),
    /** El matching vio a este transportista yendo hacia el origen (v2). NULL = sin dato. */
    retornoConCarga: boolean('retorno_con_carga'),
    sentAt: timestamp('enviado_en', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expira_en', { withTimezone: true }).notNull(),
    respondedAt: timestamp('respondido_en', { withTimezone: true }),
    /** Timestamp del envío exitoso del template WhatsApp al transportista. */
    notifiedAt: timestamp('notificado_en', { withTimezone: true }),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // Solo una oferta pendiente por transportista y viaje: tras una edición el
    // re-matching vuelve a ofertar a la misma empresa (migración 0076, M2).
    tripEmpresaPendienteUnique: uniqueIndex('uq_ofertas_viaje_empresa_pendiente')
      .on(table.tripId, table.empresaId)
      .where(sql`estado = 'pendiente'`),
    // ADR-095 §2: una sola postulación viva por transportista y viaje.
    tripEmpresaPostulacionUnique: uniqueIndex('uq_ofertas_viaje_empresa_postulacion_viva')
      .on(table.tripId, table.empresaId)
      .where(sql`postulacion_viva`),
    tripIdx: index('idx_ofertas_viaje').on(table.tripId),
    empresaIdx: index('idx_ofertas_empresa').on(table.empresaId),
    statusIdx: index('idx_ofertas_estado').on(table.status),
    expiresIdx: index('idx_ofertas_expira').on(table.expiresAt),
  }),
);

/**
 * Assignment = offer aceptada. Una sola vigente por viaje (0099, 0100).
 */
export const assignments = pgTable(
  'asignaciones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /**
     * Sin UNIQUE desde la 0100 (ADR-095 §4): un viaje acumula la asignación de
     * quien desistió y la del reemplazo. Una sola sin sustituir, por el índice
     * `uq_asignaciones_viaje_vigente`.
     */
    tripId: uuid('viaje_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'restrict' }),
    /**
     * Nullable desde 0085 (BARH-24): viaje propio no pasa por oferta.
     * Marketplace sigue insertando oferta_id NOT NULL a nivel de aplicación.
     */
    offerId: uuid('oferta_id')
      .unique()
      .references(() => offers.id, { onDelete: 'restrict' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    /**
     * Opcional desde la migración 0079 (ADR-090): la empresa acepta la carga y
     * declara el vehículo al despachar. Hasta la parte 4 de la spec
     * matching-desde-la-carga, aceptar sigue fijándolo y ninguna fila lo tiene
     * nulo.
     */
    vehicleId: uuid('vehiculo_id').references(() => vehicles.id, { onDelete: 'restrict' }),
    driverUserId: uuid('conductor_id').references(() => users.id),
    status: assignmentStatusEnum('estado').notNull().default('asignado'),
    agreedPriceClp: integer('precio_acordado_clp').notNull(),
    pickupEvidenceUrl: text('evidencia_recogida_url'),
    deliveryEvidenceUrl: text('evidencia_entrega_url'),
    /**
     * Evidencia de posición al confirmar la entrega (migración 0095,
     * `.specs/viaje-por-fases`): `en_destino` | `lejos` | `sin_posicion` |
     * `sin_destino`. Solo `en_destino` es evidencia. NULL = sin dato (entrega
     * anterior a la regla o viaje sin entregar).
     */
    deliveryPositionStatus: varchar('entrega_posicion_estado', { length: 20 }),
    deliveryDistanceM: integer('entrega_distancia_m'),
    deliveryLatitude: numeric('entrega_latitud', { precision: 10, scale: 7 }),
    deliveryLongitude: numeric('entrega_longitud', { precision: 10, scale: 7 }),
    deliveryPositionSource: varchar('entrega_posicion_fuente', { length: 20 }),
    /** Quién recibió la carga, anotado por el conductor al confirmar (opcional). */
    deliveryReceiverName: varchar('entrega_receptor_nombre', { length: 120 }),
    cancelledByActor: cancellationActorEnum('cancelado_por_actor'),
    cancellationReason: text('razon_cancelacion'),
    acceptedAt: timestamp('aceptado_en', { withTimezone: true }).notNull().defaultNow(),
    pickedUpAt: timestamp('recogido_en', { withTimezone: true }),
    deliveredAt: timestamp('entregado_en', { withTimezone: true }),
    cancelledAt: timestamp('cancelado_en', { withTimezone: true }),
    /**
     * Phase 5 PR-L1 — Token público opaco (UUID v4) para que el
     * generador de carga + consignee (futuro) puedan tracker el viaje
     * vía link sin auth: GET /public/tracking/:token. Se genera en el
     * INSERT de la assignment (offer-actions.ts). NULLABLE para
     * backwards-compat con assignments pre-Phase-5; los nuevos siempre
     * lo tienen.
     */
    publicTrackingToken: uuid('tracking_token_publico'),
    // seguimiento-por-correo (0073): idempotencia del envío del enlace, una
    // marca por canal para que la caída de uno no frene al otro.
    trackingLinkSentAt: timestamp('tracking_link_enviado_en', { withTimezone: true }),
    trackingLinkEmailSentAt: timestamp('tracking_link_email_enviado_en', { withTimezone: true }),
    /**
     * matching-desde-la-carga §3.9 / §11-3 (migración 0083): marcas de
     * idempotencia del job de recordatorios cuando la asignación sigue sin
     * vehículo. Una por etapa (24 h, 2 h, ventana iniciada → generador).
     */
    vehicleReminder24hAt: timestamp('recordatorio_vehiculo_24h_en', { withTimezone: true }),
    vehicleReminder2hAt: timestamp('recordatorio_vehiculo_2h_en', { withTimezone: true }),
    vehicleMissingGeneratorNotifiedAt: timestamp('aviso_generador_sin_vehiculo_en', {
      withTimezone: true,
    }),
    /**
     * Fix privacidad tracking público (migración 0052). Override explícito de
     * expiración del `publicTrackingToken`: NULL = derivar en el servicio
     * (entregado/cancelado + N días, cap absoluto desde `aceptado_en` —
     * `get-public-tracking.computeTokenExpiry`). Si se setea, gana; setearlo a
     * un instante pasado invalida el token (revocación manual, sin endpoint).
     */
    trackingTokenExpiresAt: timestamp('tracking_token_expira_en', { withTimezone: true }),
    /**
     * Phase 1 PR-H5b — Polyline encoded de Routes API capturada al
     * momento de aceptar la oferta. Persistida para evitar re-fetch
     * en cada visita del driver a la asignación (Routes API factura
     * ~$5/1000 calls). NULLABLE para backwards-compat con assignments
     * pre-PR-H5b (sin la columna) y para casos donde Routes API
     * falló al momento del accept (el INSERT del assignment no se
     * bloquea por un servicio externo).
     */
    ecoRoutePolylineEncoded: text('eco_route_polyline_encoded'),
    /**
     * W4a (migración 0048, ADR-073) — unidad de arrastre (semirremolque/
     * remolque) enganchada en la configuración efectiva de este servicio,
     * 0..1 (deuda 0..N/bitrén declarada en
     * .specs/_followups/flota-bitren-0-n-arrastres.md, D1.1). NULL =
     * configuración motriz sola. Vive en `asignaciones` (no en `viajes`,
     * corrección D4 vs el plan original) porque el vehículo del servicio
     * ya vive acá (`vehicleId`). ON DELETE RESTRICT: no se puede borrar un
     * vehículo mientras esté enganchado como arrastre de una asignación
     * viva.
     */
    unidadArrastreId: uuid('unidad_arrastre_id').references(() => vehicles.id, {
      onDelete: 'restrict',
    }),
    /**
     * ADR-088 (migración 0078) — la ruta a la que pertenece el servicio. Toda
     * asignación nueva nace con una ruta de dos paradas. NULL solo en las
     * asignaciones anteriores a la 0078, hasta el relleno (spec
     * ruta-parada-servicio §7, parte 3). Vehículo, arrastre y conductor siguen
     * leyéndose de esta tabla hasta la parte 4.
     */
    rutaId: uuid('ruta_id').references((): AnyPgColumn => rutas.id, { onDelete: 'restrict' }),
    /**
     * ADR-095 §4 (migración 0099): cuándo esta asignación dejó de ser la del
     * viaje, porque su transportista desistió y la carga volvió a buscar otro.
     * NULL = es la asignación del viaje. Una consulta que llega a la asignación
     * desde el viaje usa `asignacionDelViaje` (`db/asignacion-del-viaje.ts`).
     */
    sustituidaEn: timestamp('sustituida_en', { withTimezone: true }),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    rutaIdx: index('idx_asignaciones_ruta').on(table.rutaId),
    // Una sola asignación no sustituida por viaje (0099).
    viajeVigenteUq: uniqueIndex('uq_asignaciones_viaje_vigente')
      .on(table.tripId)
      .where(sql`sustituida_en IS NULL`),
    // Índice compuesto del histórico 7d de matching v2 (lookupCarriersForV2 →
    // agregación por empresa, matching-v2-lookups.ts): WHERE empresa_id IN (...)
    // AND entregado_en >= now() - interval '7 days' GROUP BY empresa_id.
    // empresa_id (igualdad/IN) + entregado_en (rango) → index range scan por
    // empresa sin escanear asignaciones viejas. Creado en 0042 (audit P1-K).
    empresaEntregadoIdx: index('idx_asignaciones_empresa_entregado').on(
      table.empresaId,
      table.deliveredAt,
    ),
    // idx_asignaciones_empresa (single-column) dropeado en 0042: el compuesto
    // de arriba lo cubre como prefijo (empresa_id es su columna líder), incl.
    // el check del FK a empresas. Mismo criterio anti-redundancia que 0040/0041.
    statusIdx: index('idx_asignaciones_estado').on(table.status),
    driverIdx: index('idx_asignaciones_conductor').on(table.driverUserId),
    // W4a (migración 0048) — índice parcial: solo asignaciones con arrastre
    // efectivamente enganchado (la mayoría, piloto mes 8 sin bitrén, tendrá
    // NULL — indexar solo el subconjunto relevante evita inflar el índice).
    unidadArrastreIdx: index('idx_asignaciones_unidad_arrastre')
      .on(table.unidadArrastreId)
      .where(sql`${table.unidadArrastreId} IS NOT NULL`),
    // D1 condición 3 / D4 condición 3 — CHECK same-row: la unidad de
    // arrastre no puede ser literalmente el mismo vehículo que la unidad
    // motriz de la misma asignación. La coherencia de categoría (vehicleId
    // debe ser motriz, unidadArrastreId debe ser arrastre) y la
    // compatibilidad tracto↔semirremolque/rígido↔remolque se validan en
    // runtime al armar la configuración (W4c) — no hay write path de
    // asignación en W4a.
    arrastreDistintoCheck: check(
      'chk_asignaciones_arrastre_distinto',
      sql`${table.unidadArrastreId} IS NULL OR ${table.unidadArrastreId} <> ${table.vehicleId}`,
    ),
  }),
);

/**
 * ADR-088 (migración 0078) — el recorrido de una configuración de vehículo
 * con un conductor, de una empresa transportista. Un servicio que viaja solo
 * es una ruta de dos paradas. Vehículo y conductor son opcionales mientras
 * está `planificada`; la regla «en curso exige los dos» la valida
 * @booster-ai/route-planner, no un CHECK (el relleno de la parte 3 trae
 * asignaciones históricas sin conductor).
 */
export const rutas = pgTable(
  'rutas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    vehicleId: uuid('vehiculo_id').references(() => vehicles.id, { onDelete: 'restrict' }),
    unidadArrastreId: uuid('unidad_arrastre_id').references(() => vehicles.id, {
      onDelete: 'restrict',
    }),
    driverUserId: uuid('conductor_id').references(() => users.id),
    status: estadoRutaEnum('estado').notNull().default('planificada'),
    plannedPolylineEncoded: text('polilinea_planificada'),
    startedAt: timestamp('iniciada_en', { withTimezone: true }),
    closedAt: timestamp('cerrada_en', { withTimezone: true }),
    cancelledAt: timestamp('cancelada_en', { withTimezone: true }),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    empresaEstadoIdx: index('idx_rutas_empresa_estado').on(table.empresaId, table.status),
    vehiculoIdx: index('idx_rutas_vehiculo').on(table.vehicleId),
    conductorIdx: index('idx_rutas_conductor').on(table.driverUserId),
  }),
);

/**
 * ADR-088 — punto ordenado de una ruta. Dirección, ventana y contacto se leen
 * del servicio (`viajes`); no se copian. `uq_paradas_ruta_orden` es DEFERRABLE
 * INITIALLY DEFERRED en la base (0078) para reordenar dentro de una
 * transacción; Drizzle no expresa esa cláusula.
 */
export const paradasRuta = pgTable(
  'paradas_ruta',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    rutaId: uuid('ruta_id')
      .notNull()
      .references(() => rutas.id, { onDelete: 'restrict' }),
    orden: integer('orden').notNull(),
    tipo: tipoParadaEnum('tipo').notNull(),
    tripId: uuid('viaje_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'restrict' }),
    resolvedAt: timestamp('resuelta_en', { withTimezone: true }),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    ordenUnico: unique('uq_paradas_ruta_orden').on(table.rutaId, table.orden),
    servicioTipoUnico: unique('uq_paradas_ruta_servicio_tipo').on(
      table.rutaId,
      table.tripId,
      table.tipo,
    ),
    viajeIdx: index('idx_paradas_ruta_viaje').on(table.tripId),
    ordenNoNegativo: check('ck_paradas_ruta_orden', sql`orden >= 0`),
  }),
);

/** ADR-088 — quién cambió qué en una ruta y cuándo. */
export const eventosRuta = pgTable(
  'eventos_ruta',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    rutaId: uuid('ruta_id')
      .notNull()
      .references(() => rutas.id, { onDelete: 'restrict' }),
    tipo: varchar('tipo_evento', { length: 40 }).notNull(),
    payload: jsonb('payload').notNull().default({}),
    recordedByUserId: uuid('registrado_por_id').references(() => users.id),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    rutaIdx: index('idx_eventos_ruta_ruta').on(table.rutaId, table.createdAt),
    tipoValido: check(
      'ck_eventos_ruta_tipo',
      sql`tipo_evento IN ('ruta_creada', 'servicio_agregado', 'servicio_quitado', 'paradas_reordenadas', 'configuracion_declarada', 'estado_cambiado')`,
    ),
  }),
);

/**
 * TripEvent = log inmutable del lifecycle. Append-only.
 */
export const tripEvents = pgTable(
  'eventos_viaje',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tripId: uuid('viaje_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'restrict' }),
    assignmentId: uuid('asignacion_id').references(() => assignments.id),
    eventType: tripEventTypeEnum('tipo_evento').notNull(),
    payload: jsonb('payload').notNull().default(sql`'{}'::jsonb`),
    source: tripEventSourceEnum('origen').notNull(),
    recordedByUserId: uuid('registrado_por_id').references(() => users.id),
    recordedAt: timestamp('registrado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tripIdx: index('idx_eventos_viaje_viaje').on(table.tripId),
    assignmentIdx: index('idx_eventos_viaje_asignacion').on(table.assignmentId),
    typeIdx: index('idx_eventos_viaje_tipo').on(table.eventType),
    recordedIdx: index('idx_eventos_viaje_registrado').on(table.recordedAt),
  }),
);

/** editar-anular-cargas M3 — ciclo de vida de una solicitud de cambio. */
export const tripChangeRequestStatusEnum = pgEnum('estado_solicitud_cambio', [
  'pendiente',
  'aceptada',
  'rechazada',
  'retirada',
  'invalidada',
]);

/**
 * Solicitudes de cambio de una carga ya asignada (editar-anular-cargas M3).
 * El generador propone; el transportista acepta o rechaza. Mientras está
 * `pendiente` el viaje conserva los datos originales y la recogida queda
 * bloqueada. `cambios` y `valores_anteriores` se validan con Zod
 * (`cambioPropuestoSchema`) al escribir y al leer.
 */
export const tripChangeRequests = pgTable(
  'solicitudes_cambio_viaje',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tripId: uuid('viaje_id')
      .notNull()
      .references(() => trips.id),
    assignmentId: uuid('asignacion_id')
      .notNull()
      .references(() => assignments.id),
    requestedByUserId: uuid('solicitado_por_id')
      .notNull()
      .references(() => users.id),
    status: tripChangeRequestStatusEnum('estado').notNull().default('pendiente'),
    changes: jsonb('cambios').notNull(),
    previousValues: jsonb('valores_anteriores').notNull(),
    respondedByUserId: uuid('respondido_por_id').references(() => users.id),
    respondedAt: timestamp('respondido_en', { withTimezone: true }),
    responseReason: text('razon_respuesta'),
    invalidationReason: varchar('motivo_invalidacion', { length: 40 }),
    lastReminderAt: timestamp('ultimo_recordatorio_en', { withTimezone: true }),
    remindersSent: integer('recordatorios_enviados').notNull().default(0),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('cerrado_en', { withTimezone: true }),
  },
  (table) => ({
    pendienteUnica: uniqueIndex('uq_solicitud_cambio_pendiente')
      .on(table.tripId)
      .where(sql`estado = 'pendiente'`),
    asignacionIdx: index('idx_solicitudes_cambio_asignacion').on(table.assignmentId, table.status),
    pendientesIdx: index('idx_solicitudes_cambio_pendientes')
      .on(table.createdAt)
      .where(sql`estado = 'pendiente'`),
    cerrada: check(
      'ck_solicitud_cambio_cerrada',
      sql`(estado = 'pendiente') = (cerrado_en IS NULL)`,
    ),
    respondida: check(
      'ck_solicitud_cambio_respondida',
      sql`estado NOT IN ('aceptada', 'rechazada') OR (respondido_por_id IS NOT NULL AND respondido_en IS NOT NULL)`,
    ),
    motivoInvalidacion: check(
      'ck_solicitud_cambio_motivo_invalidacion',
      sql`motivo_invalidacion IS NULL OR motivo_invalidacion IN ('viaje_cancelado', 'datos_cambiaron', 'viaje_no_asignado')`,
    ),
  }),
);

/**
 * TripMetrics = métricas ESG por viaje (1:1 con trips). Moat ESG.
 *
 * Estimadas: al confirmar pickup, basadas en perfil del vehículo +
 * distancia planificada.
 *
 * Reales: actualizadas al confirmar entrega con telemetría/datos reales.
 */
export const tripMetrics = pgTable(
  'metricas_viaje',
  {
    tripId: uuid('viaje_id')
      .primaryKey()
      .references(() => trips.id, { onDelete: 'restrict' }),
    distanceKmEstimated: numeric('distancia_km_estimada', { precision: 10, scale: 2 }),
    distanceKmActual: numeric('distancia_km_real', { precision: 10, scale: 2 }),
    carbonEmissionsKgco2eEstimated: numeric('emisiones_kgco2e_estimadas', {
      precision: 10,
      scale: 3,
    }),
    carbonEmissionsKgco2eActual: numeric('emisiones_kgco2e_reales', { precision: 10, scale: 3 }),
    // HC-003 T1 (0068) — desglose del cálculo vigente (real si existe, si no estimado).
    emisionesKgco2eTtw: numeric('emisiones_kgco2e_ttw', { precision: 10, scale: 3 }),
    emisionesKgco2eWtt: numeric('emisiones_kgco2e_wtt', { precision: 10, scale: 3 }),
    intensidadGco2ePorTkm: numeric('intensidad_gco2e_por_tkm', { precision: 12, scale: 3 }),
    factoresFuente: text('factores_fuente'),
    // Referencia HuellaChile 2025 (por litro de diésel), solo para mostrar.
    ttwRef: numeric('ttw_ref', { precision: 6, scale: 3 }),
    wttRef: numeric('wtt_ref', { precision: 6, scale: 3 }),
    fuenteRef: text('fuente_ref'),
    fuelConsumedLEstimated: numeric('combustible_consumido_l_estimado', {
      precision: 10,
      scale: 2,
    }),
    fuelConsumedLActual: numeric('combustible_consumido_l_real', { precision: 10, scale: 2 }),
    precisionMethod: precisionMethodEnum('metodo_precision'),
    glecVersion: varchar('version_glec', { length: 10 }),
    emissionFactorUsed: numeric('factor_emision_usado', { precision: 8, scale: 5 }),
    /** @deprecated Reemplazado por `route_data_source` (ADR-028). Mantenido
     *  por backwards-compat hasta que el backfill complete y se ejecute la
     *  drop column en una migración posterior. */
    source: varchar('fuente_datos', { length: 20 }),
    /**
     * ADR-028 §1: origen del polyline real recorrido. Independiente de
     * `precision_method` (que captura calidad de medición de combustible).
     */
    routeDataSource: routeDataSourceEnum('fuente_dato_ruta'),
    /**
     * ADR-028 §2: fracción del viaje cubierta por la fuente principal,
     * en porcentaje [0..100]. Para trips sin telemetría se setea a 0.
     * Junto con `precision_method` y `route_data_source` determina el
     * nivel de certificación.
     */
    coveragePct: numeric('cobertura_pct', { precision: 5, scale: 2 }),
    /**
     * ADR-028 §2: nivel de certificación derivado al cierre del trip.
     * Computed por carbon-calculator.derivarNivelCertificacion(); no debe
     * setearse manualmente por el cliente (greenwashing prevention).
     * Alimenta el selector de template en cert-generator.
     */
    certificationLevel: certificationLevelEnum('nivel_certificacion'),
    /**
     * ADR-028 §3: factor de incertidumbre publicado en el cert.
     * Decimal en [0, 1]. Ej: 0.05 = ±5%. Calculado por
     * carbon-calculator.calcularFactorIncertidumbre().
     */
    uncertaintyFactor: numeric('factor_incertidumbre', { precision: 4, scale: 3 }),
    calculatedAt: timestamp('calculado_en', { withTimezone: true }),
    certificatePdfUrl: text('certificado_pdf_url'),
    certificateSha256: char('certificado_sha256', { length: 64 }),
    certificateKmsKeyVersion: varchar('certificado_kms_version', { length: 50 }),
    certificateIssuedAt: timestamp('certificado_emitido_en', { withTimezone: true }),
    /** HC-001 p3a: versión vigente en certificados_viaje; las 4 columnas de arriba la espejan. */
    certificadoVigenteId: uuid('certificado_vigente_id').references(
      (): AnyPgColumn => certificadosViaje.id,
      { onDelete: 'restrict' },
    ),
    // Empty backhaul allocation (GLEC v3.0 §6.4) — alimentado por
    // calcularEmptyBackhaul() del package @booster-ai/carbon-calculator.
    // Nullable: pre-existing rows + viajes sin matching de retorno.
    factorMatchingAplicado: numeric('factor_matching_aplicado', { precision: 3, scale: 2 }),
    emisionesEmptyBackhaulKgco2eWtw: numeric('emisiones_empty_backhaul_kgco2e_wtw', {
      precision: 10,
      scale: 3,
    }),
    ahorroCo2eVsSinMatchingKgco2e: numeric('ahorro_co2e_vs_sin_matching_kgco2e', {
      precision: 10,
      scale: 3,
    }),
    /**
     * Phase 2 PR-I4 — Driver behavior score [0, 100]. Computed por
     * @booster-ai/driver-scoring a partir de `eventos_conduccion_verde`
     * filtrados por (vehículo, ventana del trip). Nullable: trips sin
     * Teltonika (Basic tier) no tienen score; trips legacy pre-PR-I4
     * tampoco hasta el primer recálculo.
     */
    behaviorScore: numeric('puntaje_conduccion', { precision: 5, scale: 2 }),
    /**
     * Bucket cualitativo del score: 'excelente' | 'bueno' | 'regular' | 'malo'.
     * Persistido en vez de derivado en query para que la UI pueda hacer
     * filtros tipo "transportistas con nivel bueno o mejor" sin recomputar.
     */
    behaviorScoreNivel: varchar('puntaje_conduccion_nivel', { length: 20 }),
    /**
     * Desglose completo del score (counts por tipo, penalizacionTotal,
     * eventosPorHora) en JSONB. Permite drill-down en el dashboard sin
     * re-cargar los eventos individuales. Shape espejo de
     * ResultadoScore.desglose del package driver-scoring.
     */
    behaviorScoreBreakdown: jsonb('puntaje_conduccion_desglose'),
    /**
     * Phase 3 PR-J2 — Mensaje de coaching para el conductor, generado
     * post-entrega. ≤320 chars (cabe en SMS/WhatsApp). Generado por
     * @booster-ai/coaching-generator con Gemini API o fallback de
     * plantilla determinística (ver coachingFuente).
     */
    coachingMensaje: text('coaching_mensaje'),
    /**
     * Foco principal del feedback: 'frenado' | 'aceleracion' | 'curvas' |
     * 'velocidad' | 'felicitacion' | 'multiple'. Para tagging en analytics
     * + filtros de UI ("trips con coaching de frenado este mes").
     */
    coachingFoco: varchar('coaching_foco', { length: 20 }),
    /** 'gemini' | 'plantilla' — para distinguir cobertura AI vs fallback. */
    coachingFuente: varchar('coaching_fuente', { length: 20 }),
    /** Nombre del modelo Gemini (e.g. 'gemini-1.5-flash'). NULL si fuente='plantilla'. */
    coachingModelo: varchar('coaching_modelo', { length: 50 }),
    /** Timestamp de generación. Para SLO + cache invalidation. */
    coachingGeneradoEn: timestamp('coaching_generado_en', { withTimezone: true }),
    /** HC-001: decisión de fuente (`decidirFuenteHuella`); NULL = no registrada. */
    fuenteDistancia: varchar('fuente_distancia', { length: 20 }),
    fuenteEnergia: varchar('fuente_energia', { length: 20 }),
    motivoFallback: varchar('motivo_fallback', { length: 40 }),
    decisionVersion: smallint('decision_version'),
    decididoEn: timestamp('decidido_en', { withTimezone: true }),
    /** HC-001 N2: peso declarado al decidir (peso_ausente puede quedar tapado en motivo_fallback). */
    pesoDeclarado: boolean('peso_declarado'),
    /** HC-001 parte 2: ALERTAS_DECISION (p. ej. discrepancia_can); '{}' = sin alertas. */
    alertasDecision: varchar('alertas_decision', { length: 40 }).array(),
    /**
     * Reparto de la huella de la ruta (migración 0080, ADR-089). La ruta de la
     * que sale la parte de este servicio; NULL mientras el cálculo sea por
     * viaje (hasta la parte 3 de la spec huella-consolidada).
     */
    rutaId: uuid('ruta_id').references((): AnyPgColumn => rutas.id, { onDelete: 'restrict' }),
    /** Actividad del servicio: toneladas × km de distancia directa. */
    actividadTkm: numeric('actividad_tkm', { precision: 14, scale: 3 }),
    /** Participación del servicio en la huella de su ruta, en porcentaje [0, 100]. */
    participacion: numeric('participacion', { precision: 5, scale: 2 }),
    /** `VERSION_METODO_REPARTO` de carbon-calculator con que se repartió. */
    versionMetodoReparto: varchar('version_metodo_reparto', { length: 40 }),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    precisionIdx: index('idx_metricas_viaje_metodo_precision').on(table.precisionMethod),
    calculatedIdx: index('idx_metricas_viaje_calculado').on(table.calculatedAt),
    behaviorScoreIdx: index('idx_metricas_viaje_puntaje_conduccion').on(table.behaviorScore),
    rutaIdx: index('idx_metricas_viaje_ruta').on(table.rutaId),
    actividadCheck: check(
      'ck_metricas_viaje_actividad',
      sql`${table.actividadTkm} IS NULL OR ${table.actividadTkm} >= 0`,
    ),
    participacionCheck: check(
      'ck_metricas_viaje_participacion',
      sql`${table.participacion} IS NULL OR (${table.participacion} >= 0 AND ${table.participacion} <= 100)`,
    ),
  }),
);

/**
 * Huella de una ruta completa (migración 0080, ADR-089, spec
 * huella-consolidada §3.1 y §4). Se calcula una vez por ruta y se reparte
 * entre sus servicios; la parte de cada uno queda en `metricas_viaje`.
 *
 * Los tipos numéricos repiten los de `metricas_viaje`: una ruta de un solo
 * servicio guarda las mismas cifras en los dos lados.
 *
 * No tiene `empresa_id`: se lee siempre por `ruta_id`, de una ruta ya validada
 * contra la empresa.
 */
export const metricasRuta = pgTable(
  'metricas_ruta',
  {
    rutaId: uuid('ruta_id')
      .primaryKey()
      .references(() => rutas.id, { onDelete: 'restrict' }),
    distanceKmEstimated: numeric('distancia_km_estimada', { precision: 10, scale: 2 }),
    distanceKmActual: numeric('distancia_km_real', { precision: 10, scale: 2 }),
    /** Actividad de transporte de la ruta: Σ toneladas a bordo × km de cada tramo. */
    actividadTkm: numeric('actividad_tkm', { precision: 14, scale: 3 }),
    carbonEmissionsKgco2eEstimated: numeric('emisiones_kgco2e_estimadas', {
      precision: 10,
      scale: 3,
    }),
    carbonEmissionsKgco2eActual: numeric('emisiones_kgco2e_reales', { precision: 10, scale: 3 }),
    /** Desglose del cálculo vigente (real si existe, si no estimado). */
    emisionesKgco2eTtw: numeric('emisiones_kgco2e_ttw', { precision: 10, scale: 3 }),
    emisionesKgco2eWtt: numeric('emisiones_kgco2e_wtt', { precision: 10, scale: 3 }),
    intensidadGco2ePorTkm: numeric('intensidad_gco2e_por_tkm', { precision: 12, scale: 3 }),
    fuelConsumedLEstimated: numeric('combustible_consumido_l_estimado', {
      precision: 10,
      scale: 2,
    }),
    fuelConsumedLActual: numeric('combustible_consumido_l_real', { precision: 10, scale: 2 }),
    precisionMethod: precisionMethodEnum('metodo_precision'),
    glecVersion: varchar('version_glec', { length: 10 }),
    emissionFactorUsed: numeric('factor_emision_usado', { precision: 8, scale: 5 }),
    factoresFuente: text('factores_fuente'),
    /** La fuente más débil entre los tramos de la ruta (spec §3.8). */
    routeDataSource: routeDataSourceEnum('fuente_dato_ruta'),
    /** Cobertura de los tramos ponderada por distancia, en porcentaje [0, 100]. */
    coveragePct: numeric('cobertura_pct', { precision: 5, scale: 2 }),
    /** Derivado por `derivarNivelRuta`; lo heredan todos los servicios de la ruta. */
    certificationLevel: certificationLevelEnum('nivel_certificacion'),
    uncertaintyFactor: numeric('factor_incertidumbre', { precision: 4, scale: 3 }),
    versionMetodoReparto: varchar('version_metodo_reparto', { length: 40 }),
    calculatedAt: timestamp('calculado_en', { withTimezone: true }),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    calculatedIdx: index('idx_metricas_ruta_calculado').on(table.calculatedAt),
    actividadCheck: check(
      'ck_metricas_ruta_actividad',
      sql`${table.actividadTkm} IS NULL OR ${table.actividadTkm} >= 0`,
    ),
    coberturaCheck: check(
      'ck_metricas_ruta_cobertura',
      sql`${table.coveragePct} IS NULL OR (${table.coveragePct} >= 0 AND ${table.coveragePct} <= 100)`,
    ),
  }),
);

export type MetricasRutaRow = typeof metricasRuta.$inferSelect;
export type NewMetricasRutaRow = typeof metricasRuta.$inferInsert;

// =============================================================================
// SOSTENIBILIDAD (Stakeholders + consentimientos)
// =============================================================================

/**
 * Sustainability Stakeholder = mandante / sostenibilidad interna /
 * auditor / regulador / inversor que necesita ver datos ESG agregados o
 * por viaje. Se le otorga acceso vía consentimientos por scope.
 */
export const stakeholders = pgTable(
  'stakeholders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('usuario_id')
      .notNull()
      .references(() => users.id),
    organizationName: varchar('organizacion_nombre', { length: 200 }).notNull(),
    organizationRut: varchar('organizacion_rut', { length: 20 }),
    stakeholderType: stakeholderTypeEnum('tipo_stakeholder').notNull(),
    reportingStandards: reportingStandardEnum('estandares_reporte')
      .array()
      .notNull()
      .default(sql`'{}'::estandar_reporte[]`),
    reportCadence: reportCadenceEnum('cadencia_reporte').notNull().default('bajo_demanda'),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userIdx: index('idx_stakeholders_usuario').on(table.userId),
    typeIdx: index('idx_stakeholders_tipo').on(table.stakeholderType),
  }),
);

export const consents = pgTable(
  'consentimientos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    grantedByUserId: uuid('otorgado_por_id')
      .notNull()
      .references(() => users.id),
    stakeholderId: uuid('stakeholder_id')
      .notNull()
      .references(() => stakeholders.id),
    scopeType: consentScopeTypeEnum('tipo_alcance').notNull(),
    scopeId: uuid('alcance_id').notNull(),
    dataCategories: consentDataCategoryEnum('categorias_datos').array().notNull(),
    grantedAt: timestamp('otorgado_en', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expira_en', { withTimezone: true }),
    revokedAt: timestamp('revocado_en', { withTimezone: true }),
    consentDocumentUrl: text('documento_consentimiento_url').notNull(),
    // Evidencia verificable Ley 21.719 (versión del aviso vigente + IP/UA del
    // otorgamiento). Nullable sin default: los consents existentes no tienen
    // evidencia retroactiva y no se backfillean. Ver ADR-068 + migración 0043.
    noticeVersion: varchar('version_aviso', { length: 20 }),
    grantIp: text('ip_otorgamiento'),
    grantUserAgent: text('user_agent_otorgamiento'),
  },
  (table) => ({
    stakeholderIdx: index('idx_consentimientos_stakeholder').on(table.stakeholderId),
    grantedByIdx: index('idx_consentimientos_otorgado_por').on(table.grantedByUserId),
    dataCategoriesCheck: check(
      'consentimientos_categorias_datos_check',
      sql`array_length(${table.dataCategories}, 1) >= 1`,
    ),
  }),
);

/**
 * Audit log de cada acceso de stakeholder a data PII/ESG. Cierra ADR-028
 * §"Acciones derivadas §8" — sink BigQuery para análisis posterior.
 *
 * Patrón: cada handler que sirve data ESG a stakeholder llama
 * `checkStakeholderConsent()` que (1) valida grant válido y (2) inserta
 * row acá. Sin la insertion, NO se sirve la data (auditabilidad
 * bloqueante).
 *
 * No se borra (append-only). Para cumplir Ley 19.628 derecho de borrado
 * sin invalidar audit, los `actor_email` y `target_recurso_id` aquí
 * pueden anonymizarse en un proceso separado a 5 años de retención
 * (legal pendiente).
 */
export const stakeholderAccessLog = pgTable(
  'log_acceso_stakeholder',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    accessedAt: timestamp('accedido_en', { withTimezone: true }).notNull().defaultNow(),
    stakeholderId: uuid('stakeholder_id')
      .notNull()
      .references(() => stakeholders.id),
    consentId: uuid('consentimiento_id')
      .notNull()
      .references(() => consents.id),
    /** Tipo de recurso accedido (espejo de consentScopeType: trip, empresa, portafolio_viajes, etc.) */
    targetScopeType: consentScopeTypeEnum('tipo_alcance').notNull(),
    targetScopeId: uuid('alcance_id').notNull(),
    /** Categoría de dato servida (emisiones, rutas, ...). Una row por categoría servida. */
    dataCategory: consentDataCategoryEnum('categoria_dato').notNull(),
    /** HTTP path que generó el acceso (ej. `/me/stakeholder/portfolio/123/emissions`) */
    httpPath: varchar('http_path', { length: 500 }).notNull(),
    /** firebase_uid del stakeholder al momento del request (denormalizado, in case user borra cuenta) */
    actorFirebaseUid: varchar('actor_firebase_uid', { length: 128 }).notNull(),
    /** Bytes servidos al stakeholder en este request (útil para tracking volumétrico). */
    bytesServed: integer('bytes_servidos').notNull().default(0),
  },
  (table) => ({
    accessedAtIdx: index('idx_log_acceso_stakeholder_accedido_en').on(table.accessedAt),
    stakeholderIdx: index('idx_log_acceso_stakeholder_stakeholder').on(table.stakeholderId),
    consentIdx: index('idx_log_acceso_stakeholder_consentimiento').on(table.consentId),
  }),
);

// =============================================================================
// INTAKE LEGACY (pre-empresa anonymous WhatsApp)
// =============================================================================

/**
 * Intake draft pre-empresa — viene del bot WhatsApp anónimo. Al binding
 * del generador de carga con una empresa se promueve a `viajes`.
 */
export const whatsAppIntakeDrafts = pgTable(
  'borradores_whatsapp',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    trackingCode: varchar('codigo_seguimiento', { length: 10 }).notNull().unique(),
    generadorCargaWhatsapp: varchar('generador_carga_whatsapp', { length: 20 }).notNull(),
    originAddressRaw: text('origen_direccion_raw').notNull(),
    destinationAddressRaw: text('destino_direccion_raw').notNull(),
    cargoType: cargoTypeEnum('tipo_carga').notNull(),
    pickupDateRaw: varchar('recogida_fecha_raw', { length: 200 }).notNull(),
    status: whatsAppIntakeStatusEnum('estado').notNull().default('capturado'),
    promotedToTripId: uuid('promovido_a_viaje_id').references(() => trips.id),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    generadorCargaIdx: index('idx_borradores_whatsapp_generador_carga').on(
      table.generadorCargaWhatsapp,
    ),
    statusIdx: index('idx_borradores_whatsapp_estado').on(table.status),
    createdIdx: index('idx_borradores_whatsapp_creado').on(table.createdAt),
  }),
);

// =============================================================================
// TELEMETRÍA TELTONIKA (Phase 2)
// =============================================================================

/**
 * Buffer entre "device se conecta al gateway por primera vez" y "admin
 * lo asocia a un vehículo". El gateway hace upsert por IMEI cuando un
 * device conecta sin asociación previa; cantidad_conexiones es proxy
 * de actividad para que el admin priorize.
 */
export const pendingDevices = pgTable(
  'dispositivos_pendientes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    imei: varchar('imei', { length: 20 }).notNull().unique(),
    firstConnectionAt: timestamp('primera_conexion_en', { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastConnectionAt: timestamp('ultima_conexion_en', { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSourceIp: inet('ultima_ip_origen'),
    connectionCount: integer('cantidad_conexiones').notNull().default(1),
    detectedModel: varchar('modelo_detectado', { length: 50 }),
    status: pendingDeviceStatusEnum('estado').notNull().default('pendiente'),
    assignedToVehicleId: uuid('asignado_a_vehiculo_id').references(() => vehicles.id),
    assignedAt: timestamp('asignado_en', { withTimezone: true }),
    assignedByUserId: uuid('asignado_por_id').references(() => users.id),
    notes: text('notas'),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    statusIdx: index('idx_dispositivos_pendientes_estado').on(table.status),
    lastConnectionIdx: index('idx_dispositivos_pendientes_ultima_conexion').on(
      table.lastConnectionAt,
    ),
  }),
);

/**
 * Un row por record AVL recibido (un punto GPS del Teltonika). Volumen
 * estimado piloto: 1 record/min/device × 50 devices × 30 días ≈ 2.16M
 * rows/mes. Postgres es OK hasta ~10M rows con buenos indexes; migrar
 * a BigQuery si la flota crece >500 devices.
 *
 * io_data jsonb: el codec8-parser entrega {id: value} para todos los
 * IO entries (catalog-agnostic). El catálogo semántico (id 239 =
 * ignición, id 16 = total odometer, etc.) vive en código y se aplica
 * en lectura, no en escritura. Esto permite que devices configurados
 * con IDs distintos se persistan sin loss y el catalog evolucione sin
 * migration de datos.
 */
export const telemetryPoints = pgTable(
  'telemetria_puntos',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    vehicleId: uuid('vehiculo_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'restrict' }),
    imei: varchar('imei', { length: 20 }).notNull(),
    timestampDevice: timestamp('timestamp_device', { withTimezone: true }).notNull(),
    timestampReceivedAt: timestamp('timestamp_recibido_en', { withTimezone: true })
      .notNull()
      .defaultNow(),
    priority: smallint('prioridad').notNull(),
    longitude: numeric('longitud', { precision: 10, scale: 7 }),
    latitude: numeric('latitud', { precision: 10, scale: 7 }),
    altitudeM: smallint('altitud_m'),
    angleDeg: smallint('rumbo_deg'),
    satellites: smallint('satelites'),
    speedKmh: smallint('velocidad_kmh'),
    eventIoId: integer('event_io_id'),
    ioData: jsonb('io_data').notNull().default(sql`'{}'::jsonb`),
  },
  (table) => ({
    imeiTsUnique: unique('uq_telemetria_imei_ts').on(table.imei, table.timestampDevice),
    vehicleTsIdx: index('idx_telemetria_vehiculo_ts').on(table.vehicleId, table.timestampDevice),
    // idx_telemetria_imei_ts e idx_telemetria_vehiculo_recibido dropeados
    // en 0040 (redundantes: duplicaban el UNIQUE / columna solo en
    // proyecciones).
    // 0070: solo filas con fix. La última posición no camina los 0,0.
    // Un insert sin fix no agrega hoja en estos dos. DESC igual que el SQL:
    // el LIMIT 1 lee la hoja más nueva.
    gpsValidoVehiculoIdx: index('idx_telemetria_vehiculo_gps_valido')
      .on(table.vehicleId, table.timestampDevice.desc())
      .where(
        sql`${table.latitude} IS NOT NULL AND ${table.longitude} IS NOT NULL AND ${table.latitude} <> 0 AND ${table.longitude} <> 0`,
      ),
    gpsValidoImeiIdx: index('idx_telemetria_imei_gps_valido')
      .on(table.imei, table.timestampDevice.desc())
      .where(
        sql`${table.latitude} IS NOT NULL AND ${table.longitude} IS NOT NULL AND ${table.latitude} <> 0 AND ${table.longitude} <> 0`,
      ),
    priorityCheck: check('prioridad_check', sql`${table.priority} IN (0, 1, 2)`),
  }),
);

/**
 * Eventos de conducción captados por el FMC150 (Phase 2 PR-I2).
 *
 * El device emite vía IO 253 (harsh accel/brake/cornering) e IO 255
 * (over-speeding). El telemetry-processor extrae esos eventos del
 * AvlRecord usando @booster-ai/codec8-parser/extractGreenDrivingEvents
 * y los persiste acá. Tabla aparte de `telemetria_puntos` porque:
 *
 *   - Cardinalidad muy distinta: telemetría = ~1 ping/30s; eventos =
 *     5-50 por trip típico. Mezclarlos rompe planes de query.
 *   - Semántica distinta: puntos son state-of-world; eventos son
 *     transiciones discretas. Indexes y queries son diferentes.
 *   - Driver scoring (PR-I3) agrega solo desde acá; no quiere ruido
 *     de los puntos periódicos.
 *
 * Dedup: UNIQUE (vehiculo_id, timestamp_device, tipo). Si por algún
 * retry el processor procesa dos veces el mismo packet, el INSERT
 * cae en ON CONFLICT DO NOTHING en el caller.
 */
export const greenDrivingEvents = pgTable(
  'eventos_conduccion_verde',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    vehicleId: uuid('vehiculo_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'restrict' }),
    imei: varchar('imei', { length: 20 }).notNull(),
    /** Timestamp del evento según el reloj del device (autoritativo). */
    timestampDevice: timestamp('timestamp_device', { withTimezone: true }).notNull(),
    /** Timestamp de recepción server-side (para SLO de pipeline). */
    timestampReceivedAt: timestamp('timestamp_recibido_en', { withTimezone: true })
      .notNull()
      .defaultNow(),
    type: tipoEventoConduccionEnum('tipo').notNull(),
    /**
     * Magnitud del evento en su unidad nativa:
     *   - aceleracion/frenado/curva: pico en mG (positivo)
     *   - exceso_velocidad: km/h del momento
     */
    severity: numeric('severidad', { precision: 8, scale: 2 }).notNull(),
    /** 'mG' para harsh; 'km/h' para over_speed. Explícito para evitar confusión. */
    unit: varchar('unidad', { length: 8 }).notNull(),
    /** GPS en el momento del evento (opcional — defensivo si pasa fix=0). */
    latitude: numeric('latitud', { precision: 10, scale: 7 }),
    longitude: numeric('longitud', { precision: 10, scale: 7 }),
    speedKmh: smallint('velocidad_kmh'),
  },
  (table) => ({
    // Dedup natural — un device físicamente no puede emitir dos eventos
    // del mismo tipo en el mismo timestamp_device (el reloj del device
    // tiene resolución 1s). Si llega duplicado vía retry, ON CONFLICT.
    vehicleTsTypeUnique: unique('uq_eventos_conduccion_vehiculo_ts_tipo').on(
      table.vehicleId,
      table.timestampDevice,
      table.type,
    ),
    // idx_eventos_conduccion_vehiculo_ts dropeado en 0040: era prefijo del
    // UNIQUE (vehiculo, ts, tipo) que cubre las queries de scoring.
    typeTsIdx: index('idx_eventos_conduccion_tipo_ts').on(table.type, table.timestampDevice),
  }),
);

// =============================================================================
// CHAT (P3) — comunicación shipper↔transportista por assignment
// =============================================================================

/**
 * Mensajes de chat dentro del contexto de un assignment.
 *
 * Diseño:
 *   - 1 chat = 1 assignment. Cuando el assignment cierra (status='entregado'
 *     o 'cancelado'), el chat queda read-only (la lógica de write está en
 *     el endpoint POST, que valida el status del assignment antes de aceptar).
 *   - Cada mensaje tiene 1 sender (empresa + user) + 1 tipo (texto / foto /
 *     ubicación). El campo correspondiente al tipo es notNull; los otros
 *     son null. CHECK constraint enforza esto a nivel DB.
 *   - `read_at` se setea cuando el OTRO lado del chat marca el mensaje
 *     como leído. Permite contar no-leídos por (assignment, role) con un
 *     simple count(*) WHERE read_at IS NULL AND sender_role <> :role.
 *   - `whatsapp_notif_sent_at` lo usa el cron de fallback (P3.d) para
 *     evitar mandar el WhatsApp dos veces si el cron corre múltiples veces.
 *
 * Audit: no agregamos updated_at — los mensajes son inmutables una vez
 * enviados (no edit, no soft-delete). Si en el futuro queremos "borrar
 * para mí" o "borrar para todos", agregar `deleted_at` notNull a default
 * '1970-01-01' o algo así, con un nuevo enum.
 */
export const chatMessages = pgTable(
  'mensajes_chat',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assignmentId: uuid('asignacion_id')
      .notNull()
      .references(() => assignments.id, { onDelete: 'restrict' }),
    senderEmpresaId: uuid('remitente_empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    senderUserId: uuid('remitente_usuario_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    senderRole: chatSenderRoleEnum('rol_remitente').notNull(),
    messageType: chatMessageTypeEnum('tipo_mensaje').notNull(),
    /** Solo poblado si messageType='texto'. Hasta 4000 chars (límite generoso). */
    textContent: text('texto'),
    /**
     * Solo poblado si messageType='foto'. URI gs:// (o https:// si en el
     * futuro servimos via signed URL pre-cacheada). El cliente pide signed
     * URL al endpoint para mostrar la imagen.
     */
    photoGcsUri: text('foto_gcs_uri'),
    /** Solo poblado si messageType='ubicacion'. WGS84 decimal degrees. */
    locationLat: numeric('ubicacion_lat', { precision: 9, scale: 6 }),
    locationLng: numeric('ubicacion_lng', { precision: 9, scale: 6 }),
    /**
     * Timestamp en que el OTRO lado del chat marcó este mensaje como leído.
     * Null = no leído todavía. El propio sender NO marca sus mensajes (eso
     * sería trivialmente leído por uno mismo).
     */
    readAt: timestamp('leido_en', { withTimezone: true }),
    /**
     * Timestamp en que el cron de fallback (P3.d) mandó la notificación
     * WhatsApp por este mensaje no leído. Null = no se mandó (todavía no
     * pasaron 5 min, o el destinatario lo leyó antes, o el push notif
     * cubrió). Sirve para idempotencia del cron.
     */
    whatsappNotifSentAt: timestamp('whatsapp_notif_enviado_en', { withTimezone: true }),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // Index principal: traer mensajes de un chat ordenados desc para paginación.
    assignmentCreatedIdx: index('idx_mensajes_chat_asignacion_creado').on(
      table.assignmentId,
      table.createdAt,
    ),
    // Index para el query del cron de fallback WhatsApp (P3.d).
    unreadOldIdx: index('idx_mensajes_chat_no_leidos_viejos').on(
      table.readAt,
      table.whatsappNotifSentAt,
      table.createdAt,
    ),
    // CHECK: el campo correspondiente al tipo debe estar notNull, los otros
    // null. Defensa-en-profundidad — el endpoint POST también valida.
    typeContentCheck: check(
      'tipo_contenido_check',
      sql`(
        (${table.messageType} = 'texto' AND ${table.textContent} IS NOT NULL
          AND ${table.photoGcsUri} IS NULL
          AND ${table.locationLat} IS NULL AND ${table.locationLng} IS NULL)
        OR
        (${table.messageType} = 'foto' AND ${table.photoGcsUri} IS NOT NULL
          AND ${table.textContent} IS NULL
          AND ${table.locationLat} IS NULL AND ${table.locationLng} IS NULL)
        OR
        (${table.messageType} = 'ubicacion'
          AND ${table.locationLat} IS NOT NULL AND ${table.locationLng} IS NOT NULL
          AND ${table.textContent} IS NULL
          AND ${table.photoGcsUri} IS NULL)
      )`,
    ),
    // CHECK: texto entre 1 y 4000 chars cuando aplica.
    textLengthCheck: check(
      'texto_length_check',
      sql`${table.textContent} IS NULL OR (length(${table.textContent}) BETWEEN 1 AND 4000)`,
    ),
    // CHECK: lat/lng en rangos WGS84 válidos cuando aplica.
    locationRangeCheck: check(
      'ubicacion_rango_check',
      sql`(${table.locationLat} IS NULL AND ${table.locationLng} IS NULL)
        OR (${table.locationLat} BETWEEN -90 AND 90 AND ${table.locationLng} BETWEEN -180 AND 180)`,
    ),
  }),
);

/**
 * Subscriptions Web Push (P3.c) — una row por user × device.
 *
 * El browser registra una "subscription" con su push service (FCM Web,
 * Mozilla autopush, etc.) y nos da:
 *   - endpoint: URL del push service donde POSTear la notificación.
 *   - p256dh: ECDH public key del browser (para encriptar el payload).
 *   - auth: secret compartido (para validar la integridad).
 *
 * El api mantiene esto en DB y al insertar un mensaje de chat, hace
 * lookup de las subscriptions del destinatario (el OTRO lado del chat)
 * y manda push a cada endpoint via la lib `web-push` con VAPID JWT.
 *
 * Múltiples devices: un mismo user puede tener varias subscriptions
 * (PWA en celular + browser desktop). Cada una se identifica por su
 * endpoint único; UPSERT por (user_id, endpoint) evita duplicados al
 * re-suscribirse.
 *
 * Cleanup: si el push service devuelve 410 Gone, marcamos como
 * 'inactive' (el browser revocó). El user puede re-suscribir y
 * volvemos a 'activa'.
 */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('usuario_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /**
     * URL del push service (provider-specific). Ej. para Chrome:
     * https://fcm.googleapis.com/wp/[id]. Es el campo "natural key" de
     * la subscription — usamos UNIQUE para que UPSERT por endpoint sea
     * atómico.
     */
    endpoint: text('endpoint').notNull(),
    /**
     * Public key ECDH del browser, base64url-encoded. La librería
     * web-push la usa para derivar el shared secret y encriptar el
     * payload.
     */
    p256dhKey: text('p256dh_key').notNull(),
    /**
     * Auth secret del browser, base64url-encoded. Usado por web-push
     * en el HMAC del payload encriptado.
     */
    authKey: text('auth_key').notNull(),
    /**
     * User-agent del browser al momento de subscribir. Útil para que el
     * user pueda identificar "esta es mi laptop" vs "este es mi
     * teléfono" en /perfil al ofrecer disable.
     */
    userAgent: text('user_agent'),
    status: pushSubscriptionStatusEnum('estado').notNull().default('activa'),
    /** Timestamp del último 410 Gone recibido (para auditoría). */
    lastFailedAt: timestamp('ultimo_fallo_en', { withTimezone: true }),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    endpointUnique: unique('uq_push_subscriptions_endpoint').on(table.endpoint),
    userActiveIdx: index('idx_push_subscriptions_user_activa').on(table.userId, table.status),
  }),
);

// =============================================================================
// PRICING V2 (ADR-030)
// =============================================================================

/**
 * Catálogo inmutable de tiers de membresía del transportista (ADR-026 §2).
 * Las 4 filas se siembran via migration 0014_pricing_v2.sql. Cambios
 * estructurales bumpean pricing_methodology_version y se hacen via
 * migration nueva con tiers slug distintos.
 */
export const membershipTiers = pgTable('membership_tiers', {
  slug: text('slug').primaryKey(),
  displayName: text('display_name').notNull(),
  feeMonthlyClp: integer('fee_monthly_clp').notNull(),
  commissionPct: numeric('commission_pct', { precision: 4, scale: 2 }).notNull(),
  matchingPriorityBoost: integer('matching_priority_boost').notNull().default(0),
  trustScoreBoost: integer('trust_score_boost').notNull().default(0),
  deviceTeltonikaIncluded: boolean('device_teltonika_included').notNull().default(false),
  createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Membresía activa del carrier. Solo UNA `activa` por empresa
 * (unique partial index aplicado en SQL). Upgrade/downgrade crea
 * nueva fila + cancela la anterior.
 *
 * `consentTermsV2AceptadoEn` es prerequisito para que liquidaciones
 * de esta empresa emitan DTE real (ADR-030 §1).
 */
export const carrierMemberships = pgTable(
  'carrier_memberships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    tierSlug: text('tier_slug')
      .notNull()
      .references(() => membershipTiers.slug),
    status: text('status').notNull(),
    consentTermsV2AceptadoEn: timestamp('consent_terms_v2_aceptado_en', { withTimezone: true }),
    consentTermsV2Ip: text('consent_terms_v2_ip'),
    consentTermsV2UserAgent: text('consent_terms_v2_user_agent'),
    activadaEn: timestamp('activada_en', { withTimezone: true }).notNull().defaultNow(),
    suspendidaEn: timestamp('suspendida_en', { withTimezone: true }),
    suspendidaMotivo: text('suspendida_motivo'),
    canceladaEn: timestamp('cancelada_en', { withTimezone: true }),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    statusCheck: check(
      'chk_carrier_memberships_status',
      sql`${table.status} IN ('activa','suspendida','cancelada')`,
    ),
    empresaStatusIdx: index('idx_carrier_memberships_empresa_status').on(
      table.empresaId,
      table.status,
    ),
  }),
);

/**
 * Una liquidación por assignment "liquidable" (1:1 con UNIQUE
 * constraint). Captura comision + IVA + neto + versión de
 * metodología al momento del cierre. INMUTABLE después de creada.
 */
export const liquidaciones = pgTable(
  'liquidaciones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    asignacionId: uuid('asignacion_id')
      .notNull()
      .unique()
      .references(() => assignments.id, { onDelete: 'restrict' }),
    empresaCarrierId: uuid('empresa_carrier_id')
      .notNull()
      .references(() => empresas.id),
    /**
     * Tier v2 aplicado. Nullable desde 0059: una liquidación v3 (ADR-079) no
     * tiene tier. @deprecated para filas nuevas con PRICING_V3_ACTIVATED.
     */
    tierSlugAplicado: text('tier_slug_aplicado').references(() => membershipTiers.slug),
    montoBrutoClp: integer('monto_bruto_clp').notNull(),
    comisionPct: numeric('comision_pct', { precision: 4, scale: 2 }).notNull(),
    comisionClp: integer('comision_clp').notNull(),
    montoNetoCarrierClp: integer('monto_neto_carrier_clp').notNull(),
    ivaComisionClp: integer('iva_comision_clp').notNull(),
    totalFacturaBoosterClp: integer('total_factura_booster_clp').notNull(),
    pricingMethodologyVersion: text('pricing_methodology_version').notNull(),
    /** ADR-079 §6 — v3: lo que recibe el transportista, íntegro. */
    precioTransportistaClp: integer('precio_transportista_clp'),
    /** ADR-079 §6 — v3: precio del transportista + comisión. */
    precioGeneradorClp: integer('precio_generador_clp'),
    /** ADR-079 §6 — v3: comisión + IVA facturados al generador. */
    totalFacturaGeneradorClp: integer('total_factura_generador_clp'),
    /** ADR-079 §6 — v3: modalidad de la carga liquidada. */
    modalidadCarga: modalidadCargaEnum('modalidad_carga'),
    /** ADR-079 §6 — v3: versión de configuración con que se liquidó. */
    configuracionComercialId: uuid('configuracion_comercial_id').references(
      () => configuracionComercial.id,
    ),
    /**
     * ADR-080 §5 — `mandato_cobro` solo con MANDATO_COBRO_ACTIVATED y
     * liquidación v3; en otro caso `conector` (default, también en filas
     * previas a 0061).
     */
    modoFlujo: modoFlujoEnum('modo_flujo').notNull().default('conector'),
    status: text('status').notNull(),
    /**
     * @deprecated ADR-069 — Booster dejó de emitir DTE (remoción Sovos).
     * Columna legacy: conserva datos históricos, ya no se escribe. No DROP
     * (O-2: deprecación sin migración destructiva).
     */
    dteFacturaBoosterFolio: text('dte_factura_booster_folio'),
    /**
     * @deprecated ADR-069 — ver `dteFacturaBoosterFolio`. Legacy, sin
     * escritura, sin DROP.
     */
    dteFacturaBoosterEmitidoEn: timestamp('dte_factura_booster_emitido_en', {
      withTimezone: true,
    }),
    payoutCarrierMetodo: text('payout_carrier_metodo'),
    payoutCarrierPagadoEn: timestamp('payout_carrier_pagado_en', { withTimezone: true }),
    disputaAbiertaEn: timestamp('disputa_abierta_en', { withTimezone: true }),
    disputaMotivo: text('disputa_motivo'),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // `dte_emitido` es un valor LEGACY del enum (ADR-069): Booster dejó de
    // emitir DTE (remoción Sovos), por lo que el flujo ya no transiciona a
    // este status. Se conserva en el CHECK para no invalidar filas
    // históricas que quedaron en `dte_emitido` (O-2: sin migración
    // destructiva).
    statusCheck: check(
      'chk_liquidaciones_status',
      sql`${table.status} IN ('pending_consent','lista_para_dte','dte_emitido','pagada_al_carrier','disputa')`,
    ),
    empresaStatusIdx: index('idx_liquidaciones_empresa_status').on(
      table.empresaCarrierId,
      table.status,
    ),
    pricingVersionIdx: index('idx_liquidaciones_pricing_version').on(
      table.pricingMethodologyVersion,
    ),
  }),
);

/**
 * Facturas que Booster emite a empresas (dos tipos discriminados):
 *   - 'comision_trip'      : derivada de una liquidación específica
 *   - 'membership_mensual' : cuota mensual del tier (Free skip)
 *
 * Idempotencia mensual aplicada por unique partial index a nivel SQL
 * (no representable en Drizzle puro hoy).
 */
export const facturasBoosterClp = pgTable(
  'facturas_booster_clp',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    empresaDestinoId: uuid('empresa_destino_id')
      .notNull()
      .references(() => empresas.id),
    tipo: text('tipo').notNull(),
    liquidacionId: uuid('liquidacion_id').references(() => liquidaciones.id),
    periodoMes: text('periodo_mes'),
    subtotalClp: integer('subtotal_clp').notNull(),
    ivaClp: integer('iva_clp').notNull(),
    totalClp: integer('total_clp').notNull(),
    /** ADR-079 §4 — suscripción declarada en UF (null en facturas CLP). */
    montoUf: numeric('monto_uf', { precision: 12, scale: 4 }),
    /** ADR-079 §4 — valor UF del día de emisión (fuente SII), capturado. */
    ufValorClp: numeric('uf_valor_clp', { precision: 12, scale: 2 }),
    /**
     * @deprecated ADR-069 — columnas DTE legacy. Booster dejó de emitir
     * DTE (remoción Sovos): existían por la emisión vía proveedor SII, que
     * fue removida. Conservan datos históricos, ya no se escriben. NO DROP
     * (O-2: deprecación sin migración destructiva; la migración 0019 y el
     * índice `idx_facturas_dte_status` quedan inertes).
     */
    dteTipo: integer('dte_tipo').notNull().default(33),
    /** @deprecated ADR-069 — ver `dteTipo`. Legacy, sin escritura, sin DROP. */
    dteFolio: text('dte_folio'),
    /** @deprecated ADR-069 — ver `dteTipo`. Legacy, sin escritura, sin DROP. */
    dteEmitidaEn: timestamp('dte_emitida_en', { withTimezone: true }),
    /** @deprecated ADR-069 — ver `dteTipo`. Legacy, sin escritura, sin DROP. */
    dtePdfGcsUri: text('dte_pdf_gcs_uri'),
    /** @deprecated ADR-069 — ver `dteTipo`. Legacy, sin escritura, sin DROP. */
    dteProvider: text('dte_provider'),
    /** @deprecated ADR-069 — ver `dteTipo`. Legacy, sin escritura, sin DROP. */
    dteProviderTrackId: text('dte_provider_track_id'),
    /** @deprecated ADR-069 — ver `dteTipo`. Legacy, sin escritura, sin DROP. */
    dteStatus: text('dte_status'),
    status: text('status').notNull(),
    /**
     * Sub-estado de COBRANZA (dunning) del cobro de membresía, separado del
     * `status` contable de la factura (migración 0045, ADR-031). El cron
     * `cobrar-memberships-mensual` lo avanza vía `decidirSiguienteDunning`.
     * Mientras `MembershipPaymentGateway` sea el stub no-op (no existe
     * `payment-provider`), las facturas paran en `pending_payment_provider`
     * (NO cobradas). Valores: pendiente_cobro | pending_payment_provider |
     * reintentando | morosa | cobrada.
     */
    cobroEstado: text('cobro_estado').notNull().default('pendiente_cobro'),
    /** Nº de intentos de cobro realizados (dunning, máx 3 → morosa). */
    cobroIntentos: integer('cobro_intentos').notNull().default(0),
    /** Timestamp del último intento de cobro. */
    cobroUltimoIntentoEn: timestamp('cobro_ultimo_intento_en', { withTimezone: true }),
    /** Timestamp del próximo reintento agendado (backoff 7d). NULL si terminó. */
    cobroProximoIntentoEn: timestamp('cobro_proximo_intento_en', { withTimezone: true }),
    /**
     * Ref opaca del provider de pago real. NULL mientras el gateway sea el
     * stub no-op (no se mueve dinero hasta que exista `payment-provider`).
     */
    cobroGatewayRef: text('cobro_gateway_ref'),
    venceEn: timestamp('vence_en', { withTimezone: true }).notNull(),
    pagadaEn: timestamp('pagada_en', { withTimezone: true }),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tipoCheck: check(
      'chk_facturas_tipo',
      sql`${table.tipo} IN ('comision_trip','membership_mensual')`,
    ),
    statusCheck: check(
      'chk_facturas_status',
      sql`${table.status} IN ('pendiente','emitida','pagada','vencida','anulada')`,
    ),
    cobroEstadoCheck: check(
      'chk_facturas_cobro_estado',
      sql`${table.cobroEstado} IN ('pendiente_cobro','pending_payment_provider','reintentando','morosa','cobrada')`,
    ),
    empresaStatusIdx: index('idx_facturas_empresa_status').on(table.empresaDestinoId, table.status),
    statusVenceIdx: index('idx_facturas_status_vence').on(table.status, table.venceEn),
    cobroReintentoIdx: index('idx_facturas_cobro_reintento')
      .on(table.cobroProximoIntentoEn)
      .where(sql`${table.cobroEstado} IN ('pending_payment_provider', 'reintentando')`),
  }),
);

/**
 * ADR-079 §4 — valor de la UF por día (migración 0060). Fuente CMF con
 * respaldo SII; la factura captura su propio `uf_valor_clp`.
 */
export const valoresUf = pgTable(
  'valores_uf',
  {
    fecha: date('fecha').primaryKey(),
    valorClp: numeric('valor_clp', { precision: 12, scale: 2 }).notNull(),
    fuente: text('fuente').notNull(),
    obtenidoEn: timestamp('obtenido_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    valorCheck: check('chk_valores_uf_valor', sql`${table.valorClp} > 0`),
    fuenteCheck: check('chk_valores_uf_fuente', sql`${table.fuente} IN ('cmf', 'sii')`),
  }),
);

// =============================================================================
// FACTORING V1 (ADR-029 + ADR-032)
// =============================================================================

/**
 * Underwriting cacheado por shipper. Decisión vigente única por
 * empresa (unique partial index aplicado en SQL). Decisiones expiradas
 * quedan en BD para auditoría histórica.
 */
export const shipperCreditDecisions = pgTable(
  'shipper_credit_decisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    empresaShipperId: uuid('empresa_shipper_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    approved: boolean('approved').notNull(),
    limitExposureClp: integer('limit_exposure_clp').notNull().default(0),
    currentExposureClp: integer('current_exposure_clp').notNull().default(0),
    equifaxScore: integer('equifax_score'),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
    decidedBy: text('decided_by').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    motivo: text('motivo'),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    decidedByCheck: check(
      'chk_shipper_credit_decisions_decided_by',
      sql`${table.decidedBy} IN ('automatico','manual')`,
    ),
    expiresIdx: index('idx_shipper_credit_decisions_expires').on(table.expiresAt),
  }),
);

/**
 * Adelantos de pronto pago al carrier (Booster Cobra Hoy). 1:1 con
 * assignment (UNIQUE constraint). Captura tarifa + monto adelantado +
 * versión de metodología al momento del adelanto, INMUTABLE.
 */
export const adelantosCarrier = pgTable(
  'adelantos_carrier',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    asignacionId: uuid('asignacion_id')
      .notNull()
      .unique()
      .references(() => assignments.id, { onDelete: 'restrict' }),
    liquidacionId: uuid('liquidacion_id').references(() => liquidaciones.id),
    empresaCarrierId: uuid('empresa_carrier_id')
      .notNull()
      .references(() => empresas.id),
    empresaShipperId: uuid('empresa_shipper_id')
      .notNull()
      .references(() => empresas.id),
    montoNetoClp: integer('monto_neto_clp').notNull(),
    plazoDiasShipper: integer('plazo_dias_shipper').notNull(),
    tarifaPct: numeric('tarifa_pct', { precision: 4, scale: 2 }).notNull(),
    tarifaClp: integer('tarifa_clp').notNull(),
    montoAdelantadoClp: integer('monto_adelantado_clp').notNull(),
    partnerSlug: text('partner_slug'),
    partnerRequestId: text('partner_request_id'),
    status: text('status').notNull(),
    rechazoMotivo: text('rechazo_motivo'),
    desembolsadoEn: timestamp('desembolsado_en', { withTimezone: true }),
    cobradoAShipperEn: timestamp('cobrado_a_shipper_en', { withTimezone: true }),
    moraDesde: timestamp('mora_desde', { withTimezone: true }),
    factoringMethodologyVersion: text('factoring_methodology_version').notNull(),
    // ADR-032 / admin UI: notas append-only del operador platform-admin
    // en cada transición. Formato libre con tag [ISO8601 admin_email] al
    // inicio de cada línea.
    notasAdmin: text('notas_admin'),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    statusCheck: check(
      'chk_adelantos_carrier_status',
      sql`${table.status} IN ('solicitado','aprobado','desembolsado','cobrado_a_shipper','mora','cancelado','rechazado')`,
    ),
    empresaStatusIdx: index('idx_adelantos_carrier_empresa_status').on(
      table.empresaCarrierId,
      table.status,
    ),
    shipperStatusIdx: index('idx_adelantos_carrier_shipper_status').on(
      table.empresaShipperId,
      table.status,
    ),
    methodologyIdx: index('idx_adelantos_carrier_methodology').on(
      table.factoringMethodologyVersion,
    ),
  }),
);

/**
 * ADR-080 §2 — pago de un viaje bajo mandato de cobro. Append-only: un trigger
 * (0061) rechaza UPDATE y DELETE; una corrección es un evento nuevo. El
 * estado vigente lo reduce `reducirPagoViaje` (@booster-ai/factoring-engine)
 * en orden de `secuencia`. Cada evento lleva evidencia obligatoria.
 */
export const eventosPagoViaje = pgTable(
  'eventos_pago_viaje',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    secuencia: bigint('secuencia', { mode: 'number' }).generatedAlwaysAsIdentity().notNull(),
    asignacionId: uuid('asignacion_id')
      .notNull()
      .references(() => assignments.id, { onDelete: 'restrict' }),
    tipo: tipoEventoPagoEnum('tipo').notNull(),
    montoClp: integer('monto_clp'),
    evidenciaTipo: text('evidencia_tipo').notNull(),
    evidenciaRef: text('evidencia_ref').notNull(),
    detalle: text('detalle'),
    ocurridoEn: timestamp('ocurrido_en', { withTimezone: true }).notNull(),
    registradoEn: timestamp('registrado_en', { withTimezone: true }).notNull().defaultNow(),
    registradoPor: text('registrado_por').notNull(),
  },
  (table) => ({
    asignacionIdx: index('idx_eventos_pago_viaje_asignacion').on(
      table.asignacionId,
      table.secuencia,
    ),
    recepcionUnica: uniqueIndex('uq_eventos_pago_viaje_recepcion')
      .on(table.asignacionId)
      .where(sql`${table.tipo} = 'recepcion_conforme'`),
    evidenciaCheck: check(
      'chk_eventos_pago_viaje_evidencia',
      sql`length(trim(${table.evidenciaTipo})) > 0 AND length(trim(${table.evidenciaRef})) > 0`,
    ),
    montoCheck: check(
      'chk_eventos_pago_viaje_monto',
      sql`${table.montoClp} IS NULL OR ${table.montoClp} > 0`,
    ),
    registradoPorCheck: check(
      'chk_eventos_pago_viaje_registrado_por',
      sql`length(trim(${table.registradoPor})) > 0`,
    ),
  }),
);

// =============================================================================
// MATCHING V2 — BACKTEST RUNS (ADR-033 §8)
// =============================================================================

/**
 * Estado del lifecycle de una corrida de backtest del matching engine.
 * Mappea a enum SQL `estado_backtest_run` creado en migration 0027.
 */
export const estadoBacktestRunEnum = pgEnum('estado_backtest_run', [
  'pendiente',
  'ejecutando',
  'completada',
  'fallida',
]);

/**
 * Una fila = una corrida completa (set de trips analizados con v1 vs v2).
 * El detalle por-trip va en `resultados` (JSONB) — no relacional para no
 * over-engineerear MVP. Ver migration 0027 para diseño completo.
 */
export const matchingBacktestRuns = pgTable(
  'matching_backtest_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdByEmail: varchar('created_by_email', { length: 255 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),

    /** Ventana temporal de muestreo. NULL en ambos = todos los trips terminales. */
    tripsDesde: timestamp('trips_desde', { withTimezone: true }),
    tripsHasta: timestamp('trips_hasta', { withTimezone: true }),

    /** Cap de trips a procesar; defendido 1..5000 a nivel SQL. */
    tripsLimit: integer('trips_limit').notNull().default(500),

    /** WeightsV2 custom (si NULL → DEFAULT_WEIGHTS_V2). */
    pesosUsados: jsonb('pesos_usados'),

    estado: estadoBacktestRunEnum('estado').notNull().default('pendiente'),
    errorMessage: text('error_message'),

    tripsProcesados: integer('trips_procesados').notNull().default(0),
    tripsConCandidatosV2: integer('trips_con_candidatos_v2').notNull().default(0),
    tripsConCandidatosV1: integer('trips_con_candidatos_v1').notNull().default(0),

    /** MetricasResumen del servicio (shape estable, alimenta UI). */
    metricasResumen: jsonb('metricas_resumen'),

    /** Detalle por trip (array, capped al `tripsLimit`). */
    resultados: jsonb('resultados'),
  },
  (table) => ({
    estadoIdx: index('idx_matching_backtest_runs_estado').on(table.estado),
    createdAtIdx: index('idx_matching_backtest_runs_created_at').on(table.createdAt),
    createdByIdx: index('idx_matching_backtest_runs_created_by').on(table.createdByEmail),
  }),
);

// =============================================================================
// ADR-039 — Site Settings Runtime Configuration
// =============================================================================
//
// Tabla `configuracion_sitio` para editar marca + copy desde admin UI
// sin redeploy. Versionada (cada publish crea fila nueva) y singleton
// sobre publicada=true (index unique parcial). Cualquiera puede leer la
// versión publicada vía GET /public/site-settings (cache 5min); solo
// platform-admin puede crear drafts y publicar.

/**
 * ADR-079 §3 — configuración comercial versionada (espejo de
 * `configuracion_sitio`). Cada cambio es una fila nueva con nota y autor;
 * nunca UPDATE de una publicada. Singleton sobre `publicada = true`
 * (índice único parcial en 0059). `config` valida con
 * `configuracionComercialSchema`. Global de plataforma: sin empresa_id.
 */
export const configuracionComercial = pgTable('configuracion_comercial', {
  id: uuid('id').defaultRandom().primaryKey(),
  version: integer('version').notNull().unique(),
  config: jsonb('config').notNull().$type<ConfiguracionComercial>(),
  publicada: boolean('publicada').notNull().default(false),
  vigenteDesde: timestamp('vigente_desde', { withTimezone: true }).notNull().defaultNow(),
  notaCambio: text('nota_cambio').notNull(),
  creadoPorEmail: text('creado_por_email').notNull(),
  creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
});

export const configuracionSitio = pgTable('configuracion_sitio', {
  id: uuid('id').defaultRandom().primaryKey(),
  version: integer('version').notNull(),
  config: jsonb('config').notNull().$type<SiteConfig>(),
  publicada: boolean('publicada').notNull().default(false),
  notaPublicacion: text('nota_publicacion'),
  creadoPorEmail: text('creado_por_email').notNull(),
  creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
});

// =============================================================================
// SEC-001 Sprint 2b H1.2 — solicitudes_registro (migration 0039)
// =============================================================================
//
// Tabla DB-driven que sustenta el flow signup-request → admin-approval gate
// definido en docs/adr/052-signup-migration-admin-sdk-gate.md. POST
// /api/v1/signup-request (T8) inserta row con estado=pendiente_aprobacion;
// admin approve/reject (T10) actualiza estado + approver email + timestamp.
//
// Email enumeration defense (SC-1.2.5): la response del endpoint NO depende
// de si el email ya existe en users o solicitudes_registro — el dedup vive
// en service layer (T8) sin signal lateral.

export const solicitudesRegistro = pgTable(
  'solicitudes_registro',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: varchar('email', { length: 320 }).notNull(),
    nombreCompleto: varchar('nombre_completo', { length: 200 }).notNull(),
    /**
     * Frente 4 §1 (migración 0103): qué hace, empresa y teléfono, como los
     * escribió la persona. Anulables: las solicitudes anteriores no los tienen
     * y el alta por exención no los pide.
     */
    tipoSolicitante: tipoSolicitanteRegistroEnum('tipo_solicitante'),
    empresaNombre: varchar('empresa_nombre', { length: 200 }),
    telefono: varchar('telefono', { length: 20 }),
    estado: estadoSolicitudRegistroEnum('estado').notNull().default('pendiente_aprobacion'),
    solicitadoEn: timestamp('solicitado_en', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Email del admin que aprobó (o rechazó). NULL mientras pending. NOT NULL
     * post-decision. La service layer (T10) garantiza la invariante; aquí no
     * lo enforce-amos via CHECK porque la condición es bi-columnar
     * (estado + aprobado_por NOT NULL) y service-layer es el único writer.
     */
    aprobadoPor: text('aprobado_por'),
    aprobadoEn: timestamp('aprobado_en', { withTimezone: true }),
    // ---------------------------------------------------------------------------
    // onboarding-flow-redesign Fase 1 (migration 0040) — estado del token one-shot
    // que autoriza el onboarding admin-provisioned SIN reabrir SEC-001. El predicado
    // NO es por email: es este token (emitido en el approve, consumido atómicamente
    // en onboardEmpresa). Todas NULLABLE: con ADMIN_PROVISIONED_ONBOARDING_ENABLED
    // en OFF (default), approve no las escribe → deployable commit-a-commit.
    // ---------------------------------------------------------------------------
    /** Hash del token one-shot (NO el token en claro). NULL = sin token emitido. */
    tokenHash: text('token_hash'),
    /** Consumo atómico del token (UPDATE WHERE consumido_en IS NULL). NULL = no consumido. */
    consumidoEn: timestamp('consumido_en', { withTimezone: true }),
    /** Expiración del token (TTL): vencido => verify rechaza (T1.2) + limpieza huérfano (T1.7). */
    expiraEn: timestamp('expira_en', { withTimezone: true }),
    /** uid Firebase creado en el approve; permite a T1.7 borrar el huérfano (review P0-5). */
    firebaseUid: text('firebase_uid'),
  },
  (table) => ({
    // Integridad one-shot: un token_hash emitido es único. Parcial WHERE NOT NULL
    // para no colisionar con las múltiples filas que legítimamente lo tienen NULL.
    tokenHashUq: uniqueIndex('solicitudes_registro_token_hash_uq')
      .on(table.tokenHash)
      .where(sql`${table.tokenHash} IS NOT NULL`),
  }),
);

// =============================================================================
// REPOSITORIO DOCUMENTAL DE TRANSPORTE (ADR-070, frente F4 — migration 0044)
// =============================================================================
// Booster RECIBE y ARCHIVA documentos tributarios de terceros (Guía de
// Despacho DTE 52, Factura 33, etc.) que amparan la carga de una orden. NO
// emite DTE ni se integra con el SII (ADR-069). El worker (4b) decodifica el
// TED PDF417 best-effort; el cierre flexible exige ≥1 documento subido.
//
// Naming bilingüe: tabla `documentos_transporte`; los valores de `doc_type`
// son códigos literales del SII (no se traducen); los demás enums en español.

/** Códigos de tipo de documento del SII + `other` para tipos no esperados. */
export const docTypeEnum = pgEnum('tipo_documento_transporte', [
  '33',
  '34',
  '52',
  '56',
  '61',
  'other',
]);

/** Estado de extracción del TED (lo mueve el worker 4b / manual-entry). */
export const extractionStatusEnum = pgEnum('estado_extraccion', [
  'pendiente',
  'procesando',
  'decodificado',
  'ingreso_manual',
  'fallido',
]);

/** Origen del documento. `xml_intercambio` reservado para el stub de 4c. */
export const documentSourceEnum = pgEnum('origen_documento', [
  'pdf_upload',
  'photo_upload',
  'xml_intercambio',
]);

export const transportDocuments = pgTable(
  'documentos_transporte',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // FK a `viajes`. `restrict`: NO cascada al borrar/cerrar la orden — la
    // retención legal (6a) prohíbe borrar un documento dentro del período.
    viajeId: uuid('viaje_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'restrict' }),
    // Objeto GCS (no URI completa; el bucket viene de env). Prefijo
    // `transport-documents/{viajeId}/{uuid}.{ext}`.
    filePath: text('file_path').notNull(),
    fileMime: text('file_mime').notNull(),
    docType: docTypeEnum('doc_type').notNull(),
    // Campos del `<DD>` del TED — nullable hasta decodificar / manual-entry.
    folio: text('folio'),
    rutEmisor: text('rut_emisor'),
    razonSocialEmisor: text('razon_social_emisor'),
    rutReceptor: text('rut_receptor'),
    razonSocialReceptor: text('razon_social_receptor'),
    // `<DD><FE>` — insumo del cálculo de `retention_until`.
    fechaEmision: date('fecha_emision'),
    // `<DD><MNT>` — CLP entero; scale 2 por defensa.
    montoTotal: numeric('monto_total', { precision: 14, scale: 2 }),
    // XML crudo del `<TED>` decodificado (4b). Nullable.
    tedRaw: text('ted_raw'),
    // NULL = firma no validada (flag off); true/false = validada (4b).
    tedSignatureValid: boolean('ted_signature_valid'),
    extractionStatus: extractionStatusEnum('extraction_status').notNull().default('pendiente'),
    source: documentSourceEnum('source').notNull(),
    // Política de custodia del archivador (ADR-070): fecha_emision + 6a
    // (fallback created_at + 6a). Sin purga automática en F4.
    retentionUntil: date('retention_until'),
    uploadedBy: uuid('subido_por').references(() => users.id),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    viajeIdx: index('idx_documentos_transporte_viaje').on(table.viajeId),
    // Para el worker/listados que filtran por estado de extracción.
    estadoIdx: index('idx_documentos_transporte_estado').on(table.extractionStatus),
  }),
);

/**
 * Instrucciones de retiro (spec `instrucciones-retiro`, migración 0072). El
 * generador sube el QR o comprobante que le entrega el lugar de retiro, con
 * el lugar y una nota, para que el conductor lo muestre al retirar. Una fila
 * por viaje (la vigente); reemplazar actualiza la fila.
 *
 * Va aparte de `documentos_transporte` por decisión del PO (2026-11-09): no
 * pasa por el TED, no tiene retención de 6 años y no cuenta para el cierre.
 */
export const pickupInstructions = pgTable(
  'instrucciones_retiro',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    viajeId: uuid('viaje_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'restrict' }),
    // Objeto GCS `instrucciones-retiro/{viajeId}/{uuid}.{ext}` en el bucket
    // INSTRUCCIONES_RETIRO_BUCKET. Va junto con `fileMime`.
    filePath: text('archivo_path'),
    fileMime: text('archivo_mime'),
    place: text('lugar'),
    note: text('nota'),
    uploadedBy: uuid('subido_por').references(() => users.id),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    viajeUnico: unique('uq_instrucciones_retiro_viaje').on(table.viajeId),
    contenidoCheck: check(
      'ck_instrucciones_retiro_contenido',
      sql`${table.filePath} IS NOT NULL OR ${table.note} IS NOT NULL`,
    ),
    archivoCheck: check(
      'ck_instrucciones_retiro_archivo',
      sql`(${table.filePath} IS NULL) = (${table.fileMime} IS NULL)`,
    ),
  }),
);

/**
 * Auditoría de impersonación (impersonación auditada). Cada inicio de una
 * sesión impersonada (POST /auth/impersonate) inserta una fila: quién
 * (`admin_id`), a quién (`usuario_impersonado_id`), sobre qué empresa
 * (`empresa_id`, nullable — la empresa activa la elige el cliente vía
 * X-Empresa-Id y puede variar), cuándo empezó (`iniciado_en`) y cuándo
 * terminó (`finalizado_en`, nullable — lo setea el "salir"). Las mutaciones
 * individuales durante la sesión se atribuyen vía el log estructurado del
 * `impersonation-write-guard` (evento con `impersonated_by`).
 *
 * FKs con `onDelete: 'restrict'`: un registro de auditoría nunca debe
 * desaparecer por el borrado de un usuario/empresa.
 */
export const eventosImpersonacion = pgTable(
  'eventos_impersonacion',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    adminUserId: uuid('admin_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    targetUserId: uuid('usuario_impersonado_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    empresaId: uuid('empresa_id').references(() => empresas.id, { onDelete: 'restrict' }),
    startedAt: timestamp('iniciado_en', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('finalizado_en', { withTimezone: true }),
  },
  (table) => ({
    adminIdx: index('idx_eventos_impersonacion_admin').on(table.adminUserId),
    targetIdx: index('idx_eventos_impersonacion_target').on(table.targetUserId),
    iniciadoIdx: index('idx_eventos_impersonacion_iniciado').on(table.startedAt),
  }),
);

/**
 * Descargas del informe de recorrido hechas desde el panel de plataforma
 * (`.specs/informe-recorrido-descargable`, D9). Solo se insertan filas: quién,
 * de qué camión y empresa, qué rango y con cuántos puntos. El recorrido de un
 * camión es un dato sensible del cliente; la fila se escribe antes de
 * entregar el PDF.
 */
export const descargasInformeRecorrido = pgTable(
  'descargas_informe_recorrido',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    vehiculoId: uuid('vehiculo_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'restrict' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    desde: timestamp('desde', { withTimezone: true }).notNull(),
    hasta: timestamp('hasta', { withTimezone: true }).notNull(),
    puntos: integer('puntos').notNull(),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    vehiculoIdx: index('idx_descargas_informe_recorrido_vehiculo').on(
      table.vehiculoId,
      table.creadoEn,
    ),
    creadoIdx: index('idx_descargas_informe_recorrido_creado').on(table.creadoEn),
  }),
);

// =============================================================================
// TYPE EXPORTS
// =============================================================================

/**
 * Cambio del email de contacto de un conductor. Append-only: quién, de qué
 * correo a cuál, si se reenvió la invitación y qué se hizo con Firebase.
 * No guarda el PIN.
 */
export const auditoriaEmailConductor = pgTable(
  'auditoria_email_conductor',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conductorId: uuid('conductor_id')
      .notNull()
      .references(() => conductores.id, { onDelete: 'restrict' }),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    actorUsuarioId: uuid('actor_usuario_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    emailAnterior: varchar('email_anterior', { length: 255 }).notNull(),
    emailNuevo: varchar('email_nuevo', { length: 255 }).notNull(),
    invitacionReenviada: boolean('invitacion_reenviada').notNull(),
    accionFirebase: varchar('accion_firebase', { length: 64 }).notNull(),
    createdAt: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    conductorIdx: index('idx_auditoria_email_conductor_conductor').on(
      table.conductorId,
      table.createdAt,
    ),
    empresaIdx: index('idx_auditoria_email_conductor_empresa').on(table.empresaId, table.createdAt),
  }),
);

export type AuditoriaEmailConductorRow = typeof auditoriaEmailConductor.$inferSelect;
export type NewAuditoriaEmailConductorRow = typeof auditoriaEmailConductor.$inferInsert;

export type EventoImpersonacionRow = typeof eventosImpersonacion.$inferSelect;
export type NewEventoImpersonacionRow = typeof eventosImpersonacion.$inferInsert;
export type PlanRow = typeof plans.$inferSelect;
export type NewPlanRow = typeof plans.$inferInsert;
export type EmpresaRow = typeof empresas.$inferSelect;
export type NewEmpresaRow = typeof empresas.$inferInsert;
export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type MembershipRow = typeof memberships.$inferSelect;
export type NewMembershipRow = typeof memberships.$inferInsert;
export type VehicleRow = typeof vehicles.$inferSelect;
export type NewVehicleRow = typeof vehicles.$inferInsert;
export type ZoneRow = typeof zones.$inferSelect;
export type NewZoneRow = typeof zones.$inferInsert;
export type TripRow = typeof trips.$inferSelect;
export type NewTripRow = typeof trips.$inferInsert;
export type OfferRow = typeof offers.$inferSelect;
export type NewOfferRow = typeof offers.$inferInsert;
export type AssignmentRow = typeof assignments.$inferSelect;
export type NewAssignmentRow = typeof assignments.$inferInsert;
export type TripEventRow = typeof tripEvents.$inferSelect;
export type NewTripEventRow = typeof tripEvents.$inferInsert;
export type TripMetricsRow = typeof tripMetrics.$inferSelect;
export type NewTripMetricsRow = typeof tripMetrics.$inferInsert;
export type StakeholderRow = typeof stakeholders.$inferSelect;
export type NewStakeholderRow = typeof stakeholders.$inferInsert;
export type ConductorRow = typeof conductores.$inferSelect;
export type NewConductorRow = typeof conductores.$inferInsert;
export type SucursalEmpresaRow = typeof sucursalesEmpresa.$inferSelect;
export type NewSucursalEmpresaRow = typeof sucursalesEmpresa.$inferInsert;
export type PosicionMovilConductorRow = typeof posicionesMovilConductor.$inferSelect;
export type NewPosicionMovilConductorRow = typeof posicionesMovilConductor.$inferInsert;
export type DocumentoVehiculoRow = typeof documentosVehiculo.$inferSelect;
export type NewDocumentoVehiculoRow = typeof documentosVehiculo.$inferInsert;
export type DocumentoConductorRow = typeof documentosConductor.$inferSelect;
export type NewDocumentoConductorRow = typeof documentosConductor.$inferInsert;
export type ConsentRow = typeof consents.$inferSelect;
export type NewConsentRow = typeof consents.$inferInsert;
export type WhatsAppIntakeRow = typeof whatsAppIntakeDrafts.$inferSelect;
export type NewWhatsAppIntakeRow = typeof whatsAppIntakeDrafts.$inferInsert;
export type PendingDeviceRow = typeof pendingDevices.$inferSelect;
export type NewPendingDeviceRow = typeof pendingDevices.$inferInsert;
export type TelemetryPointRow = typeof telemetryPoints.$inferSelect;
export type NewTelemetryPointRow = typeof telemetryPoints.$inferInsert;
export type ChatMessageRow = typeof chatMessages.$inferSelect;
export type NewChatMessageRow = typeof chatMessages.$inferInsert;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type NewPushSubscriptionRow = typeof pushSubscriptions.$inferInsert;

export type MembershipTierRow = typeof membershipTiers.$inferSelect;
export type NewMembershipTierRow = typeof membershipTiers.$inferInsert;
export type CarrierMembershipRow = typeof carrierMemberships.$inferSelect;
export type NewCarrierMembershipRow = typeof carrierMemberships.$inferInsert;
export type LiquidacionRow = typeof liquidaciones.$inferSelect;
export type NewLiquidacionRow = typeof liquidaciones.$inferInsert;
export type FacturaBoosterClpRow = typeof facturasBoosterClp.$inferSelect;
export type NewFacturaBoosterClpRow = typeof facturasBoosterClp.$inferInsert;

export type ShipperCreditDecisionRow = typeof shipperCreditDecisions.$inferSelect;
export type NewShipperCreditDecisionRow = typeof shipperCreditDecisions.$inferInsert;
export type AdelantoCarrierRow = typeof adelantosCarrier.$inferSelect;
export type NewAdelantoCarrierRow = typeof adelantosCarrier.$inferInsert;

export type MatchingBacktestRunRow = typeof matchingBacktestRuns.$inferSelect;
export type NewMatchingBacktestRunRow = typeof matchingBacktestRuns.$inferInsert;

export type ConfiguracionSitioRow = typeof configuracionSitio.$inferSelect;
export type NewConfiguracionSitioRow = typeof configuracionSitio.$inferInsert;

export type ZonaStakeholderRow = typeof zonasStakeholder.$inferSelect;
export type NewZonaStakeholderRow = typeof zonasStakeholder.$inferInsert;

// SEC-001 Sprint 2b H1.2 — solicitudes_registro (migration 0039)
export type SolicitudRegistroRow = typeof solicitudesRegistro.$inferSelect;
export type NewSolicitudRegistroRow = typeof solicitudesRegistro.$inferInsert;

// Repositorio documental de transporte — documentos_transporte (migration 0044)
export type RutaRow = typeof rutas.$inferSelect;
export type NewRutaRow = typeof rutas.$inferInsert;
export type ParadaRutaRow = typeof paradasRuta.$inferSelect;
export type EventoRutaRow = typeof eventosRuta.$inferSelect;
export type TransportDocumentRow = typeof transportDocuments.$inferSelect;
export type NewTransportDocumentRow = typeof transportDocuments.$inferInsert;

/**
 * Bitácora de reversibilidad del backfill de re-derivación de distancia real
 * (F0-0 paso 1, migration 0051). **TEMPORAL** — retiro planeado (backstop
 * 2026-09-30; ver header de la migración + adr-028-ext). Registra cada trip
 * procesado en write mode: before/after (para revert) + motivo_abort
 * (diagnóstico de qué no se reconstruyó y por qué) + llamadas a Routes por trip
 * (costo real). Sin FK (throwaway).
 */
export const bitacoraBackfillDistancia = pgTable(
  'bitacora_backfill_distancia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tripId: uuid('viaje_id').notNull(),
    coveragePctAntes: numeric('cobertura_pct_antes', { precision: 5, scale: 2 }),
    certificationLevelAntes: certificationLevelEnum('nivel_certificacion_antes'),
    distanceKmRealAntes: numeric('distancia_km_real_antes', { precision: 10, scale: 2 }),
    coveragePctDespues: numeric('cobertura_pct_despues', { precision: 5, scale: 2 }),
    certificationLevelDespues: certificationLevelEnum('nivel_certificacion_despues'),
    distanceKmRealDespues: numeric('distancia_km_real_despues', { precision: 10, scale: 2 }),
    /** abortReason del wiring; null si el trip se escribió OK. */
    motivoAbort: varchar('motivo_abort', { length: 20 }),
    llamadasRoutes: integer('llamadas_routes').notNull().default(0),
    procesadoEn: timestamp('procesado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    viajeIdx: index('idx_bitacora_backfill_distancia_viaje').on(table.tripId),
    procesadoIdx: index('idx_bitacora_backfill_distancia_procesado').on(table.procesadoEn),
  }),
);
export type BitacoraBackfillDistanciaRow = typeof bitacoraBackfillDistancia.$inferSelect;
export type NewBitacoraBackfillDistanciaRow = typeof bitacoraBackfillDistancia.$inferInsert;

/**
 * HC-001 p3a (decision.md 14:10): historial de versiones del certificado de un
 * viaje. La vigente es la única con estado 'vigente' (índice parcial). Una
 * reemisión marca la anterior 'reemplazado' y la reversa marca 'revertido'.
 */
export const certificadosViaje = pgTable(
  'certificados_viaje',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tripId: uuid('viaje_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    estado: varchar('estado', { length: 20 }).notNull().default('vigente'),
    sha256: char('sha256', { length: 64 }).notNull(),
    pdfUrl: text('pdf_url'),
    kmsVersion: varchar('kms_version', { length: 50 }),
    emitidoEn: timestamp('emitido_en', { withTimezone: true }).notNull(),
    reemplazadoEn: timestamp('reemplazado_en', { withTimezone: true }),
    reemplazadoPor: uuid('reemplazado_por').references((): AnyPgColumn => certificadosViaje.id, {
      onDelete: 'restrict',
    }),
    fuenteDistancia: varchar('fuente_distancia', { length: 20 }),
    motivoFallback: varchar('motivo_fallback', { length: 40 }),
    decisionVersion: smallint('decision_version'),
    /**
     * reemision-certificado (0082): por qué se reemitió. Nulo en la versión
     * 1; obligatorio y de la lista cerrada desde la 2.
     */
    motivoReemision: varchar('motivo_reemision', { length: 40 }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    versionUnica: unique('uq_certificados_viaje_version').on(table.tripId, table.version),
    vigenteUnica: uniqueIndex('uq_certificados_viaje_vigente')
      .on(table.tripId)
      .where(sql`estado = 'vigente'`),
    porSha: index('idx_certificados_viaje_sha256').on(table.sha256),
    versionPositiva: check('chk_certificados_viaje_version', sql`version >= 1`),
    estadoValido: check(
      'chk_certificados_viaje_estado',
      sql`estado IN ('vigente', 'reemplazado', 'revertido')`,
    ),
    motivoValido: check(
      'ck_certificados_viaje_motivo',
      sql`(version = 1 AND motivo_reemision IS NULL) OR (version > 1 AND motivo_reemision IS NOT NULL AND motivo_reemision IN ('factor_impreso_no_corresponde', 'distancia_medida_no_plausible'))`,
    ),
  }),
);

/**
 * Confirmaciones del acceso al panel de Booster (`.specs/confirmar-acceso-booster`,
 * migración `0081_confirmaciones_acceso_booster`). Cuando el panel del
 * personal da de alta una cuenta que ya tiene clave y vínculos con una
 * empresa, el acceso lo confirma la persona desde su sesión con un código de
 * 6 dígitos que el admin le entrega en persona. El código se guarda solo como
 * hash, vence a las 24 horas y deja de servir al quinto intento fallido. Una
 * sola confirmación pendiente (`consumido_en` NULL) por persona: emitir una
 * nueva borra la anterior.
 */
export const confirmacionesAccesoBooster = pgTable(
  'confirmaciones_acceso_booster',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    codigoHash: text('codigo_hash').notNull(),
    venceEn: timestamp('vence_en', { withTimezone: true }).notNull(),
    intentosFallidos: integer('intentos_fallidos').notNull().default(0),
    emitidoPorUsuarioId: uuid('emitido_por_usuario_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    consumidoEn: timestamp('consumido_en', { withTimezone: true }),
    /**
     * Rol que la cuenta recibe al confirmar (ADR-102). NULL: `operaciones`.
     * La confirmación lo lee; el alta todavía no lo escribe.
     */
    rol: rolPersonalBoosterEnum('rol'),
  },
  (table) => ({
    pendienteUnica: uniqueIndex('uq_confirmaciones_acceso_booster_pendiente')
      .on(table.usuarioId)
      .where(sql`consumido_en IS NULL`),
    intentosNoNegativos: check(
      'chk_confirmaciones_acceso_booster_intentos',
      sql`intentos_fallidos >= 0`,
    ),
  }),
);
export type ConfirmacionAccesoBoosterRow = typeof confirmacionesAccesoBooster.$inferSelect;

/**
 * Invitaciones por correo a la UI `/crear-cuenta` (ADR-093, migración 0084).
 * El admin invita con el correo; la persona consigna datos y clave Firebase.
 * Token solo como hash; una pendiente por email (`consumido_en` NULL).
 */
export const invitacionesCorreoCuenta = pgTable(
  'invitaciones_correo_cuenta',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: varchar('email', { length: 255 }).notNull(),
    tipo: text('tipo').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiraEn: timestamp('expira_en', { withTimezone: true }).notNull(),
    consumidoEn: timestamp('consumido_en', { withTimezone: true }),
    emitidoPorUsuarioId: uuid('emitido_por_usuario_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    organizacionStakeholderId: uuid('organizacion_stakeholder_id').references(
      () => organizacionesStakeholder.id,
      { onDelete: 'restrict' },
    ),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Rol con que nace la cuenta de una invitación del personal (ADR-102).
     * NULL: `operaciones`. Siempre NULL en las invitaciones de otro tipo. La
     * creación de la cuenta lo lee; la invitación todavía no lo escribe.
     */
    rol: rolPersonalBoosterEnum('rol'),
  },
  (table) => ({
    tokenHashUq: uniqueIndex('uq_invitaciones_correo_cuenta_token_hash').on(table.tokenHash),
    emailPendienteUq: uniqueIndex('uq_invitaciones_correo_cuenta_email_pendiente')
      .on(table.email)
      .where(sql`consumido_en IS NULL`),
    expiraIdx: index('idx_invitaciones_correo_cuenta_expira')
      .on(table.expiraEn)
      .where(sql`consumido_en IS NULL`),
    tipoCheck: check(
      'chk_invitaciones_correo_cuenta_tipo',
      sql`${table.tipo} IN ('personal_booster', 'stakeholder')`,
    ),
  }),
);
export type InvitacionCorreoCuentaRow = typeof invitacionesCorreoCuenta.$inferSelect;

/**
 * Mensajes cortos hacia quien conduce (`.specs/mensajes-cortos-conductor`,
 * migración 0096). Guarda el código del catálogo de shared-schemas, nunca
 * texto libre. `enviadoPor` es null para quien recibe (enlace público).
 */
export const mensajesCortosViaje = pgTable(
  'mensajes_cortos_viaje',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    asignacionId: uuid('asignacion_id')
      .notNull()
      .references(() => assignments.id, { onDelete: 'restrict' }),
    remitente: varchar('remitente', { length: 20 }).notNull(),
    codigo: varchar('codigo', { length: 40 }).notNull(),
    hora: varchar('hora', { length: 5 }),
    enviadoPor: uuid('enviado_por').references(() => users.id, { onDelete: 'restrict' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    leidoEn: timestamp('leido_en', { withTimezone: true }),
  },
  (table) => ({
    asignacionFechaIdx: index('idx_mensajes_cortos_asignacion_fecha').on(
      table.asignacionId,
      table.creadoEn.desc(),
    ),
    remitenteCheck: check(
      'chk_mensajes_cortos_remitente',
      sql`${table.remitente} IN ('generador', 'destinatario')`,
    ),
  }),
);

/**
 * «Pedir a Booster» (migración 0091, `.specs/frente2-cierre` §3.4): una
 * empresa pide al personal de Booster una configuración que ya no edita ella
 * (hoy, la fuente CAN de combustible del vehículo). Una abierta por vehículo y
 * tipo; el personal la marca resuelta desde su panel, con quién y cuándo.
 */
export const solicitudesBooster = pgTable(
  'solicitudes_booster',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    vehiculoId: uuid('vehiculo_id').references(() => vehicles.id, { onDelete: 'restrict' }),
    tipo: text('tipo').notNull(),
    estado: text('estado').notNull().default('abierta'),
    creadaPor: uuid('creada_por').references(() => users.id, { onDelete: 'restrict' }),
    creadaEn: timestamp('creada_en', { withTimezone: true }).notNull().defaultNow(),
    resueltaEn: timestamp('resuelta_en', { withTimezone: true }),
    resueltaPor: uuid('resuelta_por').references(() => users.id, { onDelete: 'restrict' }),
  },
  (table) => ({
    vehiculoTipoAbiertaUq: uniqueIndex('uq_solicitudes_booster_vehiculo_tipo_abierta')
      .on(table.vehiculoId, table.tipo)
      .where(sql`estado = 'abierta'`),
    empresaIdx: index('idx_solicitudes_booster_empresa').on(table.empresaId),
    tipoCheck: check(
      'chk_solicitudes_booster_tipo',
      sql`${table.tipo} IN ('configurar_fuente_combustible', 'configurar_equipo_combustible')`,
    ),
    estadoCheck: check(
      'chk_solicitudes_booster_estado',
      sql`${table.estado} IN ('abierta', 'resuelta')`,
    ),
  }),
);
export type SolicitudBoosterRow = typeof solicitudesBooster.$inferSelect;

/**
 * Desistimientos de un transportista asignado (ADR-095 §4;
 * `.specs/asignacion-el-generador-elige` §4.1, migración 0097). Una fila por
 * cada vez que una empresa deja un viaje que tenía asignado, o no se presenta.
 * Con ella se cuentan los tardíos de los últimos 90 días. La causa justificada
 * la declara el transportista y la acredita o rechaza el personal de Booster.
 */
export const desistimientosTransportista = pgTable(
  'desistimientos_transportista',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    asignacionId: uuid('asignacion_id')
      .notNull()
      .references(() => assignments.id, { onDelete: 'restrict' }),
    tripId: uuid('viaje_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'restrict' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    desistidoEn: timestamp('desistido_en', { withTimezone: true }).notNull().defaultNow(),
    /** Quién desistió. NULL en una no presentación, que declara el generador. */
    desistidoPor: uuid('desistido_por').references(() => users.id, { onDelete: 'restrict' }),
    tardio: boolean('tardio').notNull(),
    noPresentacion: boolean('no_presentacion').notNull().default(false),
    causa: varchar('causa', { length: 40 }).$type<CausaDesistimiento>(),
    causaDetalle: text('causa_detalle'),
    /** Respaldo de la causa: ruta del objeto guardado, nunca una URL pública. */
    evidenciaRuta: text('evidencia_ruta'),
    evidenciaSubidaEn: timestamp('evidencia_subida_en', { withTimezone: true }),
    /** `pendiente` mientras Booster no resuelve la causa; sin causa queda NULL. */
    resolucion: varchar('resolucion', { length: 20 }).$type<
      'pendiente' | 'acreditada' | 'rechazada'
    >(),
    resueltoPor: uuid('resuelto_por').references(() => users.id, { onDelete: 'restrict' }),
    resueltoEn: timestamp('resuelto_en', { withTimezone: true }),
  },
  (table) => ({
    asignacionUq: uniqueIndex('uq_desistimientos_asignacion').on(table.asignacionId),
    empresaFechaIdx: index('idx_desistimientos_empresa_fecha').on(
      table.empresaId,
      table.desistidoEn,
    ),
    causaCheck: check(
      'chk_desistimientos_causa',
      sql`${table.causa} IS NULL OR ${table.causa} IN ('averia_o_accidente_vehiculo', 'orden_de_autoridad', 'corte_de_ruta', 'enfermedad_o_accidente_conductor')`,
    ),
    resolucionCheck: check(
      'chk_desistimientos_resolucion',
      sql`${table.resolucion} IS NULL OR ${table.resolucion} IN ('pendiente', 'acreditada', 'rechazada')`,
    ),
  }),
);
export type DesistimientoTransportistaRow = typeof desistimientosTransportista.$inferSelect;

/**
 * Cargas de combustible registradas (`.specs/registro-cargas-combustible`,
 * D4 del PO). `cargada_en` llega truncada al minuto desde el api: el índice
 * único detecta la misma carga registrada dos veces. Anular no borra.
 */
export const cargasCombustible = pgTable(
  'cargas_combustible',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    vehiculoId: uuid('vehiculo_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'restrict' }),
    cargadaEn: timestamp('cargada_en', { withTimezone: true }).notNull(),
    litros: numeric('litros', { precision: 7, scale: 1, mode: 'number' }).notNull(),
    lugar: varchar('lugar', { length: 200 }),
    registradaPor: uuid('registrada_por').references(() => users.id, { onDelete: 'restrict' }),
    registradaEn: timestamp('registrada_en', { withTimezone: true }).notNull().defaultNow(),
    anuladaEn: timestamp('anulada_en', { withTimezone: true }),
    anuladaPor: uuid('anulada_por').references(() => users.id, { onDelete: 'restrict' }),
  },
  (table) => ({
    vigenteUq: uniqueIndex('uq_cargas_combustible_vigente')
      .on(table.vehiculoId, table.cargadaEn, table.litros)
      .where(sql`anulada_en IS NULL`),
    vehiculoFechaIdx: index('idx_cargas_combustible_vehiculo_fecha').on(
      table.vehiculoId,
      table.cargadaEn.desc(),
    ),
    litrosCheck: check(
      'chk_cargas_combustible_litros',
      sql`${table.litros} > 0 AND ${table.litros} <= 2000`,
    ),
  }),
);
export type CargaCombustibleRow = typeof cargasCombustible.$inferSelect;

/**
 * Análisis de combustible guardado por vehículo (entrega 3a de
 * `.specs/desviacion-combustible-confiable`). Derivado: lo recalcula
 * `/admin/jobs/analizar-combustible`. `resultado` se valida con
 * `analisisCombustibleSchema` al escribir y al leer.
 */
export const analisisCombustible = pgTable(
  'analisis_combustible',
  {
    vehiculoId: uuid('vehiculo_id')
      .primaryKey()
      .references(() => vehicles.id, { onDelete: 'cascade' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    versionMetodo: integer('version_metodo').notNull(),
    calculadoEn: timestamp('calculado_en', { withTimezone: true }).notNull(),
    desde: timestamp('desde', { withTimezone: true }).notNull(),
    hasta: timestamp('hasta', { withTimezone: true }).notNull(),
    resultado: jsonb('resultado').notNull(),
  },
  (table) => ({
    empresaIdx: index('idx_analisis_combustible_empresa').on(table.empresaId),
  }),
);
export type AnalisisCombustibleRow = typeof analisisCombustible.$inferSelect;

/**
 * Desviaciones de combustible guardadas (entrega 2 de
 * `.specs/informe-combustible-descargable`, D3). El trabajo del análisis crea
 * una fila por desviación la primera vez que la encuentra y la refresca hasta
 * que queda confirmada con su ventana de evidencia completa (`congelada_en`)
 * o sale de la ventana de 30 días. `datos` y `evidencia` se validan con
 * `datosDesviacionSchema` y `evidenciaDesviacionSchema`. La resolución (D2)
 * la escribe Booster.
 */
export const desviacionesCombustible = pgTable(
  'desviaciones_combustible',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    vehiculoId: uuid('vehiculo_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'cascade' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'cascade' }),
    inicio: timestamp('inicio', { withTimezone: true }).notNull(),
    fin: timestamp('fin', { withTimezone: true }).notNull(),
    estado: text('estado').notNull(),
    datos: jsonb('datos').notNull(),
    evidencia: jsonb('evidencia').notNull(),
    creadaEn: timestamp('creada_en', { withTimezone: true }).notNull().defaultNow(),
    actualizadaEn: timestamp('actualizada_en', { withTimezone: true }).notNull().defaultNow(),
    congeladaEn: timestamp('congelada_en', { withTimezone: true }),
    resolucion: text('resolucion'),
    causa: text('causa'),
    resueltaEn: timestamp('resuelta_en', { withTimezone: true }),
    resueltaPor: uuid('resuelta_por').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => ({
    vehiculoInicioUq: uniqueIndex('uq_desviaciones_combustible_vehiculo_inicio').on(
      table.vehiculoId,
      table.inicio,
    ),
    empresaIdx: index('idx_desviaciones_combustible_empresa').on(table.empresaId),
    estadoCheck: check(
      'chk_desviaciones_combustible_estado',
      sql`${table.estado} IN ('confirmada', 'sin_confirmar', 'descartada')`,
    ),
    resolucionCheck: check(
      'chk_desviaciones_combustible_resolucion',
      sql`(${table.resolucion} IS NULL AND ${table.causa} IS NULL AND ${table.resueltaEn} IS NULL)
        OR (${table.resolucion} IN ('confirmada', 'explicada') AND ${table.causa} IS NOT NULL AND ${table.resueltaEn} IS NOT NULL)`,
    ),
  }),
);
export type DesviacionCombustibleRow = typeof desviacionesCombustible.$inferSelect;
