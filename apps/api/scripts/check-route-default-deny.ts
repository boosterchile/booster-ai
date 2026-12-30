#!/usr/bin/env tsx
/**
 * T2 / SC-G1b — harness CI default-deny (spec sec-001-h1-2-google-boundary-closure T15).
 *
 * Reemplaza el backstop creation-time (la blocking function, ADR-054 →
 * superseded por ADR-057) por una **invariante de wiring durable**: cada
 * ruta montada en `apps/api/src/server.ts` DEBE estar clasificada. Si
 * aparece un mount nuevo sin clasificar, el build FALLA (exit 1) — forzando
 * a un humano a auditar y clasificar cada ruta nueva antes de que llegue a
 * `main`.
 *
 * Diseño (resuelve la objeción P1-1 del DA R2): el check de referencia
 * `collect-middlewares-per-path.ts` escanea SOLO `app.use('/path', …)`
 * (line-based) → NO ve `app.route()` ni los sub-mounts `<router>.route()`,
 * que es exactamente donde viven las rutas privilegio-relevantes fuera de
 * userContext (`meRouter.route('/consents', …)`, `meRouter.route('/',
 * …clave-numerica)`). Este harness clasifica **por factory** `create*Routes`
 * / `*Router` — la clave única y estable de cada mount — vía enumeración
 * multi-línea (no line-based; grep perdía ~14 mounts).
 *
 * Invariantes verificadas (cualquiera falla → exit 1):
 *   1. default-deny: todo factory/router enumerado en un `.route()` está en
 *      ROUTE_CLASSIFICATION (mount nuevo sin clasificar → fail). [T15]
 *   2. no-stale: toda entrada de ROUTE_CLASSIFICATION sigue montada en
 *      server.ts (la tabla no oculta rutas removidas).
 *   3. rationale: toda entrada NO-ENFORCED tiene rationale no vacío (la
 *      excepción a userContext exige justificación por entrada).
 *
 * La tabla ROUTE_CLASSIFICATION proviene del audit T1 (`route-boundary-audit.md`).
 *
 * Ejecución directa:
 *   pnpm --filter @booster-ai/api exec tsx scripts/check-route-default-deny.ts
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SERVER_FILE = new URL('../src/server.ts', import.meta.url).pathname;

/**
 * Categorías del boundary (SC-G1, definiciones estrictas del audit T1):
 * - ENFORCED: userContext (fila `users` resuelta) precede el mount.
 * - GATED-CLOSED: bare firebaseAuth, pero el handler niega/no-opera para un
 *   token no-provisionado (resolución por `firebase_uid` → 404, allowlist, o flag).
 * - INTENTIONAL-OPEN: público por diseño; no sirve datos sensibles ni otorga privilegio.
 * - INTERNAL: auth de servicio (OIDC SA) o cron (no end-user).
 * - MIXED: el mount combina sub-paths públicos read-only + auth-required (rationale obligatorio).
 */
export type RouteCategory = 'ENFORCED' | 'GATED-CLOSED' | 'INTENTIONAL-OPEN' | 'INTERNAL' | 'MIXED';

export interface RouteMount {
  path: string;
  /** Factory (`create*`) o router-var (`meRouter`/`assignmentsRouter`/`chatRouter`). */
  key: string;
}

export interface RouteClassificationEntry {
  category: RouteCategory;
  /** Justificación por entrada. Vacío SOLO permitido para ENFORCED (userContext precede). */
  rationale: string;
}

/**
 * Clasificación de cada factory/router montado en server.ts. Default-deny:
 * lo que no esté acá rompe el build. ENFORCED no requiere rationale (la
 * propiedad la da el userContext en el chain); el resto sí.
 */
export const ROUTE_CLASSIFICATION: Record<string, RouteClassificationEntry> = {
  // --- ENFORCED (userContext precede el mount) ---
  createMePushSubscriptionRoutes: { category: 'ENFORCED', rationale: '' },
  createCobraHoyMeRoutes: { category: 'ENFORCED', rationale: '' },
  createMeLiquidacionesRoutes: { category: 'ENFORCED', rationale: '' },
  createMeWakeWordRoutes: { category: 'ENFORCED', rationale: '' },
  createTripRequestsV2Routes: { category: 'ENFORCED', rationale: '' },
  createOfferRoutes: { category: 'ENFORCED', rationale: '' },
  createMarketplaceReclamarRoutes: { category: 'ENFORCED', rationale: '' },
  createViajesPropiosRoutes: { category: 'ENFORCED', rationale: '' },
  createCobraHoyAssignmentsRoutes: { category: 'ENFORCED', rationale: '' },
  createAdminDispositivosRoutes: { category: 'ENFORCED', rationale: '' },
  // Platform-admin asocia Teltonika sin membresía de la empresa. firebaseAuth
  // + userContext preceden el mount; gate adicional requirePlatformAdmin.
  createAdminDispositivosPlataformaRoutes: { category: 'ENFORCED', rationale: '' },
  // Flota de todas las empresas, solo lectura (.specs/flota-plataforma).
  // firebaseAuth + userContext preceden el mount; gate adicional requirePlatformAdmin.
  createAdminFlotaPlataformaRoutes: { category: 'ENFORCED', rationale: '' },
  // Indicadores del negocio, solo lectura (.specs/una-sola-verdad-por-dato).
  // firebaseAuth + userContext preceden el mount; gate adicional requirePlatformAdmin.
  createAdminIndicadoresRoutes: { category: 'ENFORCED', rationale: '' },
  // Pendientes del Inicio del panel, solo lectura (.specs/frente10-panel-pendientes).
  // firebaseAuth + userContext preceden el mount; gate adicional requirePlatformAdmin.
  createAdminPendientesRoutes: { category: 'ENFORCED', rationale: '' },
  // Solicitudes «Pedir a Booster» (.specs/frente2-cierre §3.4).
  // firebaseAuth + userContext preceden el mount; gate adicional requirePlatformAdmin.
  createAdminSolicitudesBoosterRoutes: { category: 'ENFORCED', rationale: '' },
  // Revisión de combustible (.specs/desviacion-combustible-confiable, plan 3a).
  // firebaseAuth + userContext preceden el mount; gate adicional requirePlatformAdmin.
  createAdminCombustibleRoutes: { category: 'ENFORCED', rationale: '' },
  // Desistimientos, causas y suspensiones (.specs/asignacion-el-generador-elige, frente 4).
  // firebaseAuth + userContext preceden el mount; gate adicional requirePlatformAdmin.
  createAdminDesistimientosRoutes: { category: 'ENFORCED', rationale: '' },
  createAdminCobraHoyRoutes: { category: 'ENFORCED', rationale: '' },
  createAdminStakeholderOrgsRoutes: { category: 'ENFORCED', rationale: '' },
  // T10-24 — firebaseAuth + userContext preceden el mount; gate requirePlatformAdmin.
  createAdminObservatorioRoutes: { category: 'ENFORCED', rationale: '' },
  createAdminSignupRequestsRoutes: { category: 'ENFORCED', rationale: '' },
  // Fase 3.5 — alta de miembros en empresa existente. firebaseAuth + userContext
  // preceden el mount (/admin/empresas/*); gate adicional requirePlatformAdmin.
  createAdminEmpresaMiembrosRoutes: { category: 'ENFORCED', rationale: '' },
  // alta-personal-booster — alta del personal de Booster. firebaseAuth +
  // userContext preceden el mount (/admin/personal-booster y /*); gate
  // adicional requirePlatformAdmin en cada handler.
  createAdminPersonalBoosterRoutes: { category: 'ENFORCED', rationale: '' },
  // restablecer-clave-panel — emisión del código para restablecer la clave.
  // firebaseAuth + userContext preceden el mount (/admin/usuarios/*); gate
  // adicional requirePlatformAdmin en el handler.
  createAdminRestablecerClaveRoutes: { category: 'ENFORCED', rationale: '' },
  createSiteSettingsRoutes: { category: 'ENFORCED', rationale: '' },
  // ADR-079 §3: firebaseAuth + userContext preceden el mount
  // (/admin/configuracion-comercial y /*); gate adicional requirePlatformAdmin.
  createAdminConfiguracionComercialRoutes: { category: 'ENFORCED', rationale: '' },
  createAdminMandatoCobroRoutes: { category: 'ENFORCED', rationale: '' },
  createAdminMatchingBacktestRoutes: { category: 'ENFORCED', rationale: '' },
  createAdminObservabilityRoutes: { category: 'ENFORCED', rationale: '' },
  // F0-0 backfill de distancia real: firebaseAuth + userContext preceden el mount
  // (/admin/backfill-distancia/*); gate adicional requirePlatformAdmin (allowlist).
  createAdminBackfillDistanciaRoutes: { category: 'ENFORCED', rationale: '' },
  // Impersonación auditada — POST /auth/impersonate. firebaseAuth + userContext
  // preceden el mount (app.use('/auth/impersonate', …)); gate adicional
  // requirePlatformAdmin (allowlist + flag IMPERSONATION_V1_ACTIVATED) + rate-limit.
  createAuthImpersonateRoutes: { category: 'ENFORCED', rationale: '' },
  createVehiculosRoutes: { category: 'ENFORCED', rationale: '' },
  createTrayectosTeltonikaRoutes: { category: 'ENFORCED', rationale: '' },
  // Booster Fleet: firebaseAuth + userContext preceden el mount (/booster-fleet y /*).
  createBoosterFleetRoutes: { category: 'ENFORCED', rationale: '' },
  // /rutas — firebaseAuth + userContext + guardia de impersonación + guardia de visibilidad.
  createRutasRoutes: { category: 'ENFORCED', rationale: '' },
  createConductoresRoutes: { category: 'ENFORCED', rationale: '' },
  createSucursalesRoutes: { category: 'ENFORCED', rationale: '' },
  createDocumentosRoutes: { category: 'ENFORCED', rationale: '' },
  createCumplimientoRoutes: { category: 'ENFORCED', rationale: '' },
  // Router-vars montados bajo /assignments (userContext en app.use('/assignments/*', …)).
  assignmentsRouter: { category: 'ENFORCED', rationale: '' },
  chatRouter: { category: 'ENFORCED', rationale: '' },
  // Repositorio documental de transporte (ADR-070, F4-4a): firebaseAuth +
  // userContext preceden el mount vía app.use('/transport-orders/*', …) y
  // app.use('/documents/*', …); la autorización por tenant (shipper-owner |
  // carrier-assigned) la resuelve cada handler.
  transportDocsRouter: { category: 'ENFORCED', rationale: '' },
  // Instrucciones de retiro: firebaseAuth + userContext preceden el mount vía
  // app.use('/viajes/*', …); la autorización por viaje la resuelve el handler
  // con autorizarSobreViaje (generador dueño | transportista asignada |
  // conductor de la asignación).
  pickupInstructionsRouter: { category: 'ENFORCED', rationale: '' },

  // --- GATED-CLOSED (bare firebaseAuth, gate in-handler) ---
  meRouter: {
    category: 'GATED-CLOSED',
    rationale:
      'createMeRoutes (root /me): resuelve userId por firebase_uid; account-link y auto-provision platform-admin gateados por allowlist BOOSTER_PLATFORM_ADMIN_EMAILS (default-vacío). Sin fila/allowlist → no-op.',
  },
  // equipo-de-la-empresa — /me/empresa/miembros: userContext precede el mount
  // (app.use('/me/empresa/miembros', userContextMiddlewareForMe)); la
  // autorización es la membresía activa del caller y el rol (dueno/admin).
  createMeEmpresaMiembrosRoutes: { category: 'ENFORCED', rationale: '' },
  // Opt-in de huella — /me/empresa: userContext precede el mount
  // (app.use('/me/empresa', userContextMiddlewareForMe)); autorización =
  // membresía activa + rol dueno|admin. El empresaId nunca viene del cliente.
  createMeEmpresaRoutes: { category: 'ENFORCED', rationale: '' },
  // confirmar-acceso-booster — /me/confirmar-acceso-booster: userContext
  // precede el mount (app.use('/me/confirmar-acceso-booster',
  // userContextMiddlewareForMe)); el usuario sale de la sesión, nunca del body.
  // El guard de /me/* corre antes y bloquea la escritura impersonada.
  createMeConfirmarAccesoBoosterRoutes: { category: 'ENFORCED', rationale: '' },
  // CRUD zonas de matching — /me/zonas: userContext precede el mount
  // (app.use('/me/zonas', userContextMiddlewareForMe)); autorización =
  // membresía activa + empresa transportista + rol dueno|admin.
  createMeZonasRoutes: { category: 'ENFORCED', rationale: '' },
  // «Tu primer viaje» — /me/primer-viaje: userContext precede el mount
  // (app.use('/me/primer-viaje', userContextMiddlewareForMe)); solo lee los
  // pasos de la empresa de la membresía activa (nunca del cliente).
  createMePrimerViajeRoutes: { category: 'ENFORCED', rationale: '' },

  createMeConsentsRoutes: {
    category: 'GATED-CLOSED',
    rationale:
      'sub-mount /me/consents: resuelve userId por firebase_uid → 404 si no hay fila users.',
  },
  createStakeholderZonasRoutes: {
    category: 'GATED-CLOSED',
    rationale:
      'sub-mount /me/stakeholder (geo aggregations, gap B2/D11): resuelve userId por firebase_uid → 404 si no hay fila; exige membership rol stakeholder_sostenibilidad activa → 403; gate k-anon dataset-level (total<5 → insufficient_data). TODO consent-scope (ADR-028 no modela zona).',
  },
  createMeClaveNumericaRoutes: {
    category: 'GATED-CLOSED',
    rationale:
      'sub-mount /me (clave-numérica): resuelve userId por firebase_uid → 404 si no hay fila.',
  },
  createEmpresaRoutes: {
    category: 'GATED-CLOSED',
    rationale:
      'mount /empresas, dos sub-rutas GATED-CLOSED default-OFF: (1) POST /onboarding self-service gateado por EMPRESA_SELF_ONBOARDING_ENABLED (default-false → 403 + invariante SelfOnboardingDisabledError); (2) POST /onboarding-admin (authorizedBy=admin_provisioned) gateado por ADMIN_PROVISIONED_ONBOARDING_ENABLED (default-false → 403) + token one-shot verificado (secreto ausente → 503 fail-closed) + consumo atómico que exige token válido/no-consumido/no-expirado. **alta-cliente-autocontenida: (2) corre SIN sesión Firebase** — `skipOnboardingAdmin` lo excluye del chain (firebaseAuth/impersonation) porque lo completa alguien que aún no existe en la plataforma; el gate emailVerified se retiró tras el análisis adversarial de la spec §8 (no cubría el vector que declaraba). La credencial es el token, la identidad sale de la solicitud consumida, y la defensa perimetral es rate-limit por IP fail-closed. Ningún path crea dueño sin approval + token.',
  },

  // --- INTENTIONAL-OPEN (público por diseño; verificado línea-a-línea al codear T2) ---
  createHealthRouter: {
    category: 'INTENTIONAL-OPEN',
    rationale: 'liveness/ready probe; sin datos.',
  },
  createHealthSignupFlowRouter: {
    category: 'INTENTIONAL-OPEN',
    rationale: 'health del signup-flow para el synthetic monitor; sin DB ni datos.',
  },
  createFeatureFlagsRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale: 'flags públicos leídos en boot pre-login para decidir UI (ADR-035/036).',
  },
  createSignupRequestRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale:
      'submission pública (ADR-052); rate-limited; 202 anti-enumeration; no otorga acceso.',
  },
  createPublicSiteSettingsRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale: 'versión publicada de site-settings, read-only, cache 5min (ADR-039).',
  },
  createPublicPreciosRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale:
      'precios públicos (T10-29): solo la sección `servicios` de la configuración comercial publicada, proyectada con serviciosPublicosSchema; read-only, sin PII ni comisiones, 404 con PRICING_V3_ACTIVATED=false.',
  },
  createPublicTrackingRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale:
      'tracking público: defensa = opacidad del token UUID v4 (122 bits, no enumerable); datos restringidos, read-only. Verificado: sin app.use de auth precediéndolo.',
  },
  createWebpushPublicRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale:
      'VAPID public key (identidad del sender, no secreto). Verificado: sin app.use de auth precediéndolo.',
  },
  createAuthActivarRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale:
      'POST /auth/activar (equipo-de-la-empresa, alta-personal-booster): pre-auth POR DISEÑO — lo usa alguien que todavía no tiene credencial, la está creando en este acto. Es emisor de auth, como login-rut y driver-activate. Defensas: el código de 6 dígitos se verifica timing-safe contra `activacion_pin_hash`, exige una invitación `pendiente_invitacion` vigente (7 días desde `invitado_en`) o, para el personal de Booster sin invitación, `es_admin_plataforma = true` (la marca la pone un platform-admin desde el panel). Una cuenta con `es_admin_plataforma = true` activa solo con un código del panel vigente según `activacion_vence_en` (solo los emisores del panel lo dejan; los demás lo ponen en NULL), también si tiene invitaciones; driver-activate aplica la misma regla. Ninguno de los dos activa una cuenta `suspendido` o `eliminado`. El código se consume de un solo uso (el hash y `activacion_vence_en` se borran, y la escritura exige que el hash siga siendo el verificado) y el endpoint corre tras límites de intentos fail-closed con cubos propios. Respuesta ÚNICA para rut-inexistente / código-incorrecto / ya-activada / vencido / suspendida o eliminada: sin oráculo de enumeración; sin código pendiente se verifica igual contra un hash de relleno.',
  },
  createAuthActivarCodigoNuevoRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale:
      'POST /auth/activar/codigo-nuevo (frente 4 §4): pre-auth POR DISEÑO — lo pide quien no recibió su código de activación o lo dejó vencer, y todavía no tiene credencial. No autentica ni devuelve datos: responde siempre 202 { ok: true } (también para RUT inexistente, cuenta activa, suspendida o sin activación pendiente), con el mismo scrypt en todas las ramas y un piso fijo de duración. Solo emite un código si la cuenta sigue provisoria (sin clave, firebase_uid placeholder, no suspendida ni eliminada) con una invitación pendiente creada junto con la persona o un alta de conductor viva, nunca a una cuenta del personal de Booster (su código sale solo del panel; este emisor deja activacion_vence_en en NULL), y lo envía únicamente al correo real de la cuenta; quien pide nunca ve el código. Límites por RUT (3/h, no se limpian con el 202) y por IP (10/h) con cubos propios y fail-closed.',
  },
  createAuthRestablecerClaveRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale:
      'POST /auth/restablecer-clave (restablecer-clave-panel): pre-auth POR DISEÑO — lo usa quien olvidó su clave y no tiene sesión. No entrega sesión ni datos: con éxito responde { ok: true } y la persona entra por login-rut. Defensas: el código de 6 dígitos lo emite un platform-admin (POST /admin/usuarios/restablecer-clave, 24 horas) o lo pide la propia persona y llega solo a su correo (POST /auth/restablecer-clave/codigo, 30 minutos; ADR-097), se verifica timing-safe contra `recovery_otp_hash`, vence según `recovery_otp_expires_at` y es de un solo uso (la escritura exige que el hash siga siendo el verificado y lo borra). Solo cambia la clave de una cuenta con clave, en estado `activo` y que no es del personal de Booster. Al cambiarla cierra las sesiones abiertas de la cuenta. Respuesta ÚNICA (401) para rut-inexistente / sin-código / código-incorrecto / vencido / cuenta sin clave, no activa o del personal: sin oráculo de enumeración; sin código pendiente se verifica igual contra un hash de relleno. Límites de intentos por RUT e IP fail-closed con cubos propios.',
  },
  createAuthRestablecerClaveCodigoRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale:
      'POST /auth/restablecer-clave/codigo (ADR-097, recuperar-clave-correo): pre-auth POR DISEÑO — lo pide quien olvidó su clave y no tiene sesión. No autentica ni devuelve datos: responde siempre 202 { ok: true } (también para RUT inexistente, cuenta sin clave, no activa, del personal de Booster o sin correo real), con el mismo scrypt en todas las ramas y un piso fijo de duración. Solo emite un código a una cuenta con clave, `activo`, con correo real y que no es del personal; lo guarda como hash en `recovery_otp_hash` con 30 minutos de vigencia y lo envía únicamente al correo de la cuenta: quien pide nunca ve el código. No toca la clave actual. Límites por RUT (3/h, no se limpian con el 202) y por IP (10/h) con cubos propios y fail-closed.',
  },
  createAuthInvitarCuentaRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale:
      'GET/POST /auth/invitar-cuenta (ADR-093): pre-auth POR DISEÑO — consume token opaco one-shot de invitación por correo a la UI /crear-cuenta. GET lee el secreto solo del header x-invite-token (nunca query; Cloud Run logs). Defensas: token hasheado en DB, vencimiento 7 días, un solo uso atómico, Zod en boundaries, rate-limit IP, uniform 410 invitacion_invalida. Crea Firebase email/password + fila usuarios; personal Booster queda es_admin_plataforma. Sin sesión Firebase previa.',
  },
  createAuthUniversalRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale:
      'emisor de auth (/auth/login-rut mint custom token; no requiere firebase previa). Verificado: sin app.use de auth precediéndolo.',
  },
  createDriverAuthRoutes: {
    category: 'INTENTIONAL-OPEN',
    rationale:
      'emisor de auth driver (/auth/driver-activate; driver aún sin Firebase user; rate-limit-pin inline). Una cuenta con `es_admin_plataforma = true` activa solo con un código del panel vigente según `activacion_vence_en`, la misma regla que /auth/activar, con la misma 401 de un PIN incorrecto. Verificado: sin app.use de auth precediéndolo.',
  },

  // --- MIXED ---
  createCertificatesRoutes: {
    category: 'MIXED',
    rationale:
      'mount con userContext (resto) + skip-auth wrapper para GET /certificates/:t/verify (público read-only por diseño, ADR-015). Ver server.ts skipAuthForVerify.',
  },

  // --- INTERNAL (auth de servicio / cron, no end-user) ---
  createTripRequestsRoutes: {
    category: 'INTERNAL',
    rationale: 'service-to-service: OIDC SA authMiddleware (ALLOWED_CALLER_SA).',
  },
  createInternalAlmacenBotRoutes: {
    category: 'INTERNAL',
    rationale:
      'service-to-service: OIDC SA authMiddleware (ALLOWED_CALLER_SA), igual que /trip-requests. Almacén efímero del bot (.specs/retiro-memorystore); solo claves bot:.',
  },
  createAdminJobsRoutes: {
    category: 'INTERNAL',
    rationale: 'cron: Cloud Scheduler OIDC (cronAuthMiddleware, INTERNAL_CRON_CALLER_SA).',
  },
  createInternalSafetyEventsRoutes: {
    category: 'INTERNAL',
    rationale:
      'Pub/Sub push: OIDC SA auth inline (SAFETY_PUSH_CALLER_SA); fail-closed si SA no configurado. No usa firebaseAuthMiddleware ni userContext.',
  },
};

/**
 * Enumera todos los mounts `.route(path, <handler>)` de un source. Multi-línea
 * (no line-based). Captura `app.route(...)` y los sub-mounts `<router>.route(...)`.
 *
 * REVIEW finding A: la `key` es **cualquier identificador** del 2º argumento (no
 * solo `create*`/`*Router`). Antes el regex solo reconocía esas dos convenciones
 * de naming → un mount con handler nombrado distinto (`billingRoutes`) NO se
 * enumeraba → NO disparaba default-deny → pasaba el build sin clasificar (falsa
 * cobertura). Ahora todo `.route(path, <id>)` se enumera; lo no clasificado falla.
 * Para `createX(...)` captura `createX`; para `meRouter` captura `meRouter`.
 */
export function enumerateRouteMounts(source: string): RouteMount[] {
  const pattern = /\.route\(\s*['"]([^'"]+)['"]\s*,\s*([A-Za-z_$][A-Za-z0-9_$]*)/g;
  const mounts: RouteMount[] = [];
  let match: RegExpExecArray | null = pattern.exec(source);
  while (match !== null) {
    const path = match[1] as string;
    const key = match[2] as string;
    mounts.push({ path, key });
    match = pattern.exec(source);
  }
  return mounts;
}

/**
 * Detecta rutas inline `app.<method>('path', …)` (get/post/put/patch/delete/
 * options/head/all). REVIEW finding A: estas NO pasan por un factory clasificado,
 * así que el default-deny por factory no las ve. Si aparece alguna, el build
 * FALLA — toda ruta de negocio debe montarse vía un factory en ROUTE_CLASSIFICATION
 * (o, si se decide permitir inline, clasificarla explícitamente acá primero).
 */
export function findInlineMethodRoutes(source: string): string[] {
  const pattern = /\bapp\.(get|post|put|patch|delete|options|head|all)\(\s*['"]([^'"]+)['"]/g;
  const found: string[] = [];
  let match: RegExpExecArray | null = pattern.exec(source);
  while (match !== null) {
    found.push(`app.${match[1]}('${match[2]}')`);
    match = pattern.exec(source);
  }
  return found;
}

/** Keys enumerados en server.ts que NO están en la clasificación (default-deny → fail). */
export function findUnclassifiedMounts(
  source: string,
  classification: Record<string, RouteClassificationEntry>,
): string[] {
  const seen = new Set<string>();
  const unclassified: string[] = [];
  for (const { key } of enumerateRouteMounts(source)) {
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (!(key in classification)) {
      unclassified.push(key);
    }
  }
  return unclassified;
}

/** Keys de la clasificación que ya NO se montan en server.ts (tabla stale → fail). */
export function findStaleClassifications(
  source: string,
  classification: Record<string, RouteClassificationEntry>,
): string[] {
  const mounted = new Set(enumerateRouteMounts(source).map((m) => m.key));
  return Object.keys(classification).filter((key) => !mounted.has(key));
}

/** Entradas NO-ENFORCED sin rationale (la excepción a userContext exige justificación). */
export function findMissingRationale(
  classification: Record<string, RouteClassificationEntry>,
): string[] {
  return Object.entries(classification)
    .filter(([, entry]) => entry.category !== 'ENFORCED' && entry.rationale.trim() === '')
    .map(([key]) => key);
}

export interface RouteEvaluation {
  ok: boolean;
  totalMounts: number;
  unclassified: string[];
  stale: string[];
  missingRationale: string[];
  inlineRoutes: string[];
}

/**
 * Evalúa las 4 invariantes contra un source + clasificación. Pura (sin IO):
 * el grueso de la lógica del check, testeable sin tocar disco ni process.exit.
 */
export function evaluateRoutes(
  source: string,
  classification: Record<string, RouteClassificationEntry>,
): RouteEvaluation {
  const unclassified = findUnclassifiedMounts(source, classification);
  const stale = findStaleClassifications(source, classification);
  const missingRationale = findMissingRationale(classification);
  const inlineRoutes = findInlineMethodRoutes(source);
  return {
    ok:
      unclassified.length === 0 &&
      stale.length === 0 &&
      missingRationale.length === 0 &&
      inlineRoutes.length === 0,
    totalMounts: enumerateRouteMounts(source).length,
    unclassified,
    stale,
    missingRationale,
    inlineRoutes,
  };
}

function main(): void {
  const source = readFileSync(SERVER_FILE, 'utf-8');
  const { ok, totalMounts, unclassified, stale, missingRationale, inlineRoutes } = evaluateRoutes(
    source,
    ROUTE_CLASSIFICATION,
  );

  if (inlineRoutes.length > 0) {
    console.error(
      '\n[check-route-default-deny] FAIL — rutas inline app.<method>() sin pasar por un factory clasificado:',
    );
    for (const r of inlineRoutes) {
      console.error(`  - ${r}`);
    }
    console.error(
      '\nFix: montar la ruta vía un factory create*Routes y clasificarlo en ROUTE_CLASSIFICATION (el default-deny por factory no ve rutas inline).',
    );
  }

  if (unclassified.length > 0) {
    console.error('[check-route-default-deny] FAIL — mounts nuevos sin clasificar (default-deny):');
    for (const key of unclassified) {
      console.error(`  - ${key}`);
    }
    console.error(
      '\nFix: clasificar cada factory/router en ROUTE_CLASSIFICATION (ENFORCED si userContext precede; si no, GATED-CLOSED/INTENTIONAL-OPEN/INTERNAL/MIXED con rationale). Auditar el middleware chain ANTES de clasificar.',
    );
  }

  if (stale.length > 0) {
    console.error(
      '\n[check-route-default-deny] FAIL — entradas de ROUTE_CLASSIFICATION ya no montadas (tabla stale):',
    );
    for (const key of stale) {
      console.error(`  - ${key}`);
    }
    console.error('\nFix: remover las entradas obsoletas de ROUTE_CLASSIFICATION.');
  }

  if (missingRationale.length > 0) {
    console.error('\n[check-route-default-deny] FAIL — entradas no-ENFORCED sin rationale:');
    for (const key of missingRationale) {
      console.error(`  - ${key}`);
    }
    console.error('\nFix: agregar rationale por entrada (justifica la excepción a userContext).');
  }

  if (!ok) {
    process.exit(1);
  }

  console.log(
    `[check-route-default-deny] OK — ${totalMounts} mounts (${Object.keys(ROUTE_CLASSIFICATION).length} factories/routers únicos) clasificados en server.ts; cero sin clasificar, cero stale.`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
