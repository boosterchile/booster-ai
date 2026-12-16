import {
  ErrorComponent,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from '@tanstack/react-router';
import { RouteFallback } from './components/RouteFallback.js';
import { RUTA_CONFIRMAR_ACCESO_BOOSTER } from './lib/confirmar-acceso-booster-url.js';
import { reportError } from './lib/error-reporting.js';
import { searchSubirDocumento } from './lib/subir-documento.js';
import { searchFlota } from './lib/vistas-flota.js';
import { searchViajes } from './lib/vistas-viajes.js';
import { RootComponent } from './routes/__root.js';
// Rutas EAGER (primer-paint público): no se code-splittean, para evitar un
// flash de carga en landing / login / login conductor / link de tracking
// externo. El resto se carga lazy vía lazyRouteComponent (audit P1-J).
import { IndexRoute } from './routes/index.js';
import { LoginConductorRoute } from './routes/login-conductor.js';
import { LoginRoute } from './routes/login.js';
import { PublicTrackingRoute } from './routes/public-tracking.js';

/**
 * Router programático de TanStack Router. Cada ruta se declara con
 * `createRoute` referenciando su parent. Ventaja vs file-based: cero
 * codegen (no `routeTree.gen.ts`), todo el árbol es código tipado y
 * trazable. Trade-off: hay que registrar manualmente cada ruta nueva
 * acá (B.4+ agrega más).
 */

const rootRoute = createRootRoute({
  component: RootComponent,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: IndexRoute,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginRoute,
});

// SC-INT-1 (sec-001-cierre): página de mantenimiento. Ruta directa
// `/maintenance` expone el componente para preview/QA.
const maintenanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/maintenance',
  component: lazyRouteComponent(() => import('./routes/maintenance.js'), 'MaintenanceRoute'),
});

// D9 — Surface dedicada de login para conductores. Acepta RUT + PIN
// (primera vez) o RUT + password (después). No usa ProtectedRoute porque
// debe ser accesible sin sesión Firebase.
const loginConductorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login/conductor',
  component: LoginConductorRoute,
});

const onboardingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/onboarding',
  component: lazyRouteComponent(() => import('./routes/onboarding.js'), 'OnboardingRoute'),
});

// W1.3 (hito CORFO) — alta de usuarios operativa: consume el token de
// onboarding emitido por el admin al aprobar un signup-request (ver
// /solicitar-acceso). Distinta de /onboarding (flujo viejo SC3 self-signup,
// dead-end permanente, no se toca): el aprobado ya tiene cuenta Firebase
// pero aún no existe en la DB, así que también requiere
// meRequirement="allow-pre-onboarding".
const onboardingAdminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/onboarding-admin',
  component: lazyRouteComponent(
    () => import('./routes/onboarding-admin.js'),
    'OnboardingAdminRoute',
  ),
});

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app',
  component: lazyRouteComponent(() => import('./routes/app.js'), 'AppRoute'),
});

const ofertasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/ofertas',
  component: lazyRouteComponent(() => import('./routes/ofertas.js'), 'OfertasRoute'),
});

// frente5-fusion-pantallas §3: los viajes del transportista en una pantalla.
// `?vista=` elige Hoy, Próximos, Entregados o Pagos.
const viajesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/viajes',
  validateSearch: searchViajes,
  component: lazyRouteComponent(() => import('./routes/viajes.js'), 'ViajesRoute'),
});

// Dirección anterior de Viajes: redirige.
const serviciosRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/servicios',
  component: lazyRouteComponent(() => import('./routes/servicios.js'), 'ServiciosRoute'),
});

// Rutas con varias cargas (ADR-088): la oficina agrupa y ordena paradas.
const rutasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/rutas',
  component: lazyRouteComponent(() => import('./routes/rutas.js'), 'RutasRoute'),
});

// BARH-24 — alta de viaje propio del transportista (fuera del matching).
const viajePropioNuevoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/viajes-propios/nuevo',
  component: lazyRouteComponent(
    () => import('./routes/viaje-propio-nuevo.js'),
    'ViajePropioNuevoRoute',
  ),
});

const perfilRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/perfil',
  component: lazyRouteComponent(() => import('./routes/perfil.js'), 'PerfilRoute'),
});

const empresaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/empresa',
  component: lazyRouteComponent(() => import('./routes/empresa.js'), 'EmpresaRoute'),
});

// Dashboard del conductor — vista principal post-login del conductor
// (rol='conductor'). Lista de servicios asignados + alerta preventiva
// de WhatsApp + reporte GPS móvil + acceso a configuración.
// La empresa de transporte NO ve esta vista; tiene su propia surface.
const conductorDashboardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/conductor',
  component: lazyRouteComponent(() => import('./routes/conductor.js'), 'ConductorDashboardRoute'),
});

// Configuración del Modo Conductor — solo permisos del navegador, audio
// coaching, comandos de voz, "cómo funciona". El conductor entra aquí
// la primera vez (forzado si no tiene permisos) o vía el ícono de
// engranaje desde el dashboard. URL canónica: /app/conductor/configuracion.
const conductorConfiguracionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/conductor/configuracion',
  component: lazyRouteComponent(
    () => import('./routes/conductor-configuracion.js'),
    'ConductorConfiguracionRoute',
  ),
});

const adminDispositivosRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/admin/dispositivos',
  component: lazyRouteComponent(
    () => import('./routes/admin-dispositivos.js'),
    'AdminDispositivosRoute',
  ),
});

// ADR-029 v1 / ADR-032 — admin platform-wide Cobra Hoy. Auth real está
// en backend (BOOSTER_PLATFORM_ADMIN_EMAILS allowlist); la ruta queda
// bajo /app para mantener la auth de Firebase y el layout.
const adminCobraHoyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/admin/cobra-hoy',
  component: lazyRouteComponent(() => import('./routes/admin-cobra-hoy.js'), 'AdminCobraHoyRoute'),
});

const vehiculosListRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/vehiculos',
  component: lazyRouteComponent(() => import('./routes/vehiculos.js'), 'VehiculosListRoute'),
});

// Seguimiento de flota. El detalle (`/app/vehiculos/$id`) es el hub del
// vehículo; el vivo sigue en `/app/vehiculos/$id/live`.
const flotaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/flota',
  validateSearch: searchFlota,
  component: lazyRouteComponent(() => import('./routes/flota.js'), 'FlotaRoute'),
});

// frente7-flota-diaria §1: el formulario que cierra un documento pendiente.
const subirDocumentoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/flota/documentos/subir',
  validateSearch: searchSubirDocumento,
  component: lazyRouteComponent(() => import('./routes/subir-documento.js'), 'SubirDocumentoRoute'),
});

const boosterFleetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/booster-fleet',
  validateSearch: searchFlota,
  component: lazyRouteComponent(() => import('./routes/booster-fleet.js'), 'BoosterFleetRoute'),
});

const boosterFleetVehiculoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/booster-fleet/vehiculos/$id',
  component: lazyRouteComponent(
    () => import('./routes/booster-fleet-vehiculo.js'),
    'BoosterFleetVehiculoRoute',
  ),
});

const trayectosTeltonikaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/trayectos',
  validateSearch: searchTrayectos,
  component: lazyRouteComponent(
    () => import('./routes/trayectos-teltonika.js'),
    'TrayectosTeltonikaRoute',
  ),
});

// Trayectos de un camión: subpágina de su ficha (frente5-fusion-pantallas §2).
const vehiculoTrayectosRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/vehiculos/$id/trayectos',
  validateSearch: searchTrayectos,
  component: lazyRouteComponent(
    () => import('./routes/trayectos-teltonika.js'),
    'VehiculoTrayectosRoute',
  ),
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function searchTrayectos(search: Record<string, unknown>): {
  detalle?: string;
  page?: number;
  vehiculo?: string;
} {
  const out: { detalle?: string; page?: number; vehiculo?: string } = {};
  const detalle = search.detalle;
  if (typeof detalle === 'string' && detalle.length > 0 && detalle.length <= 180) {
    out.detalle = detalle;
  }
  const vehiculo = search.vehiculo;
  if (typeof vehiculo === 'string' && UUID_RE.test(vehiculo)) {
    out.vehiculo = vehiculo;
  }
  const pageRaw = search.page;
  const pageNum =
    typeof pageRaw === 'number'
      ? pageRaw
      : typeof pageRaw === 'string'
        ? Number(pageRaw)
        : Number.NaN;
  if (Number.isInteger(pageNum) && pageNum >= 1 && pageNum <= 10_000) {
    out.page = pageNum;
  }
  return out;
}

// D8 — CRUD de conductores del carrier. Solo accesible desde la interfaz
// transportista (no es self-signup driver). Roles dueno/admin/despachador
// crean y editan; conductor + visualizador solo leen.
// equipo-de-la-empresa — la empresa gestiona su propia gente. Dueño y admin
// dan de alta; el resto solo mira (el backend enforca por rol).
const equipoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/equipo',
  component: lazyRouteComponent(() => import('./routes/equipo.js'), 'EquipoRoute'),
});

const zonasMatchingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/zonas',
  component: lazyRouteComponent(() => import('./routes/zonas.js'), 'ZonasRoute'),
});

// /activar — pública por diseño: la usa alguien que su empresa dio de alta y
// que todavía no tiene credencial; la está creando acá.
const activarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/activar',
  component: lazyRouteComponent(() => import('./routes/activar.js'), 'ActivarRoute'),
});

// /restablecer-clave — pública por diseño: la usa quien olvidó su clave y no
// tiene sesión. Llega con el código que le emitió Booster desde el panel.
const restablecerClaveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/restablecer-clave',
  component: lazyRouteComponent(
    () => import('./routes/restablecer-clave.js'),
    'RestablecerClaveRoute',
  ),
});

// ADR-093 — /crear-cuenta: invitación por correo → consignar datos + clave
// Firebase (personal Booster / stakeholder). Pública por token.
const crearCuentaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/crear-cuenta',
  component: lazyRouteComponent(() => import('./routes/crear-cuenta.js'), 'CrearCuentaRoute'),
});

const conductoresListRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/conductores',
  component: lazyRouteComponent(() => import('./routes/conductores.js'), 'ConductoresListRoute'),
});
const conductoresNuevoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/conductores/nuevo',
  component: lazyRouteComponent(() => import('./routes/conductores.js'), 'ConductoresNuevoRoute'),
});
const conductoresDetalleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/conductores/$id',
  component: lazyRouteComponent(() => import('./routes/conductores.js'), 'ConductoresDetalleRoute'),
});

// D7b — Sucursales del shipper. Puntos físicos de origen/destino.
const sucursalesListRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/sucursales',
  component: lazyRouteComponent(() => import('./routes/sucursales.js'), 'SucursalesListRoute'),
});
const sucursalesNuevaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/sucursales/nueva',
  component: lazyRouteComponent(() => import('./routes/sucursales.js'), 'SucursalesNuevaRoute'),
});
const sucursalesDetalleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/sucursales/$id',
  component: lazyRouteComponent(() => import('./routes/sucursales.js'), 'SucursalesDetalleRoute'),
});

// D11 — Stakeholder geo dashboard. Surface restringida a rol
// `stakeholder_sostenibilidad`. Datos agregados con k-anonymity ≥ 5;
// nunca expone shippers o carriers individuales.
const stakeholderZonasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/stakeholder/zonas',
  component: lazyRouteComponent(
    () => import('./routes/stakeholder-zonas.js'),
    'StakeholderZonasRoute',
  ),
});

// D6 — Dashboard de cumplimiento: documentos vencidos o por vencer.
// Solo para carriers (transportistas).
const cumplimientoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/cumplimiento',
  component: lazyRouteComponent(() => import('./routes/cumplimiento.js'), 'CumplimientoRoute'),
});

// Platform admin — operaciones internas.
// Acceso por allowlist de email en backend (BOOSTER_PLATFORM_ADMIN_EMAILS).
// meRequirement=skip → solo Firebase auth, no requiere onboarding/empresa.
const platformAdminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin',
  component: lazyRouteComponent(() => import('./routes/platform-admin.js'), 'PlatformAdminRoute'),
});

// ADR-033 §8 — Matching engine v2 backtest UI. Misma gate platform-admin.
const platformAdminMatchingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/matching',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-matching.js'),
    'PlatformAdminMatchingRoute',
  ),
});

// ADR-039 — Site Settings Editor. Editar marca + copy del sitio sin
// redeploy. Mismo gate platform-admin (BOOSTER_PLATFORM_ADMIN_EMAILS).
const platformAdminSiteSettingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/site-settings',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-site-settings.js'),
    'PlatformAdminSiteSettingsRoute',
  ),
});

// ADR-079 §3 — Configuración comercial (tasas de comisión, servicios en UF,
// financiamiento, IVA). Mismo gate platform-admin (allowlist en backend).
const platformAdminConfiguracionComercialRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/configuracion-comercial',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-configuracion-comercial.js'),
    'PlatformAdminConfiguracionComercialRoute',
  ),
});

// ADR-080 — conciliación del mandato de cobro. Mismo gate platform-admin.
const platformAdminMandatoCobroRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/mandato-cobro',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-mandato-cobro.js'),
    'PlatformAdminMandatoCobroRoute',
  ),
});

// Spec 2026-05-13 — Observability dashboard (costos GCP + Twilio +
// Workspace + salud + capacity + forecast). Misma gate platform-admin.
const platformAdminObservabilityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/observability',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-observability.js'),
    'PlatformAdminObservabilityRoute',
  ),
});

// T10 SEC-001 Sprint 2b — signup-requests admin dashboard (ADR-052 + SC-1.2.1).
// Gate platform-admin (BOOSTER_PLATFORM_ADMIN_EMAILS). Feature flag
// SIGNUP_REQUEST_FLOW_ACTIVATED → coming-soon UI si OFF.
const platformAdminSignupRequestsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/signup-requests',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-signup-requests.js'),
    'PlatformAdminSignupRequestsRoute',
  ),
});

const platformAdminEmpresasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/empresas',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-empresas.js'),
    'PlatformAdminEmpresasRoute',
  ),
});

// .specs/alta-personal-booster — alta del personal de Booster con acceso al
// panel. Misma gate platform-admin (BOOSTER_PLATFORM_ADMIN_EMAILS).
const platformAdminPersonalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/personal',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-personal.js'),
    'PlatformAdminPersonalRoute',
  ),
});

// .specs/mfa-admin-plataforma SC16 — «Mi perfil» del admin dentro del panel.
// Misma gate platform-admin (meRequirement skip, el marco niega al resto).
const platformAdminPerfilRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/perfil',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-perfil.js'),
    'PlatformAdminPerfilRoute',
  ),
});

// .specs/confirmar-acceso-booster SC18 — la persona confirma con su sesión el
// código que le entregó el admin de Booster. Bajo /app: exige sesión.
const confirmarAccesoBoosterRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: RUTA_CONFIRMAR_ACCESO_BOOSTER,
  component: lazyRouteComponent(
    () => import('./routes/confirmar-acceso-booster.js'),
    'ConfirmarAccesoBoosterRoute',
  ),
});

const platformAdminTeltonikaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/teltonika',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-teltonika.js'),
    'PlatformAdminTeltonikaRoute',
  ),
});

// .specs/flota-plataforma — la flota de todas las empresas, solo lectura.
const platformAdminFlotaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/flota',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-flota.js'),
    'PlatformAdminFlotaRoute',
  ),
});

// .specs/frente2-cierre §3.4 — solicitudes «Pedir a Booster» abiertas.
const platformAdminSolicitudesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/solicitudes',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-solicitudes.js'),
    'PlatformAdminSolicitudesRoute',
  ),
});

// .specs/desviacion-combustible-confiable (plan 3b) — revisión de combustible.
const platformAdminCombustibleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/combustible',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-combustible.js'),
    'PlatformAdminCombustibleRoute',
  ),
});

// ADR-095 §4 — desistimientos, causas y suspensiones.
const platformAdminDesistimientosRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/desistimientos',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-desistimientos.js'),
    'PlatformAdminDesistimientosRoute',
  ),
});

// T10-24 / ADR-012 Capa 2 — observatorio urbano (vista interna).
const platformAdminObservatorioRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/observatorio',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-observatorio.js'),
    'PlatformAdminObservatorioRoute',
  ),
});

const platformAdminStakeholdersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/stakeholders',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin.js'),
    'PlatformAdminStakeholdersRoute',
  ),
});

const platformAdminImpersonarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/platform-admin/impersonar',
  component: lazyRouteComponent(
    () => import('./routes/platform-admin-impersonar.js'),
    'PlatformAdminImpersonarRoute',
  ),
});

const vehiculosNuevoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/vehiculos/nuevo',
  component: lazyRouteComponent(() => import('./routes/vehiculos.js'), 'VehiculosNuevoRoute'),
});

const vehiculosDetalleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/vehiculos/$id',
  component: lazyRouteComponent(() => import('./routes/vehiculos.js'), 'VehiculosDetalleRoute'),
});

const cargasListRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/cargas',
  component: lazyRouteComponent(() => import('./routes/cargas.js'), 'CargasListRoute'),
});

/** `?repetir=<carga>` copia una carga anterior; `?desde=<sucursal>` fija el retiro. */
function searchNuevaCarga(search: Record<string, unknown>): { repetir?: string; desde?: string } {
  const out: { repetir?: string; desde?: string } = {};
  if (typeof search.repetir === 'string' && UUID_RE.test(search.repetir)) {
    out.repetir = search.repetir;
  }
  if (typeof search.desde === 'string' && UUID_RE.test(search.desde)) {
    out.desde = search.desde;
  }
  return out;
}

const cargasNuevaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/cargas/nueva',
  validateSearch: searchNuevaCarga,
  component: lazyRouteComponent(() => import('./routes/cargas.js'), 'CargasNuevoRoute'),
});

const cargasDetalleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/cargas/$id',
  component: lazyRouteComponent(() => import('./routes/cargas.js'), 'CargasDetalleRoute'),
});

const cargasEditarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/cargas/$id/editar',
  component: lazyRouteComponent(() => import('./routes/cargas.js'), 'CargasEditarRoute'),
});

const vehiculoLiveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/vehiculos/$id/live',
  component: lazyRouteComponent(() => import('./routes/vehiculo-live.js'), 'VehiculoLiveRoute'),
});

const vehiculoHistorialRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/vehiculos/$id/historial',
  component: lazyRouteComponent(
    () => import('./routes/vehiculo-historial.js'),
    'VehiculoHistorialRoute',
  ),
});

const cargaTrackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/cargas/$id/track',
  component: lazyRouteComponent(() => import('./routes/carga-track.js'), 'CargaTrackRoute'),
});

const certificadosRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/certificados',
  component: lazyRouteComponent(() => import('./routes/certificados.js'), 'CertificadosRoute'),
});

const asignacionDetalleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/asignaciones/$id',
  component: lazyRouteComponent(
    () => import('./routes/asignacion-detalle.js'),
    'AsignacionDetalleRoute',
  ),
});

// Deep-link de WhatsApp unread + Web Push (chat-in-app-viaje). El chat
// in-app es el sistema de registro; esta ruta solo aterriza el aviso.
const chatViajeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/chat/$id',
  component: lazyRouteComponent(() => import('./routes/chat-viaje.js'), 'ChatViajeRoute'),
});

// Phase 5 PR-L4 — Surface pública del consignee/shipper con un link
// opaco UUID v4. Sin auth, sin app shell — layout dedicado mobile-first.
// Path raíz `/tracking/$token` (NO `/app/...`) para no quedar bajo el
// guard de ProtectedRoute que aplica a todo `/app/*`.
const publicTrackingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/tracking/$token',
  component: PublicTrackingRoute,
});

// T10-29 / ADR-079 §4 — precios públicos (solo servicios en UF y huella).
const preciosRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/precios',
  component: lazyRouteComponent(() => import('./routes/precios.js'), 'PreciosRoute'),
});

const legalTerminosRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/legal/terminos',
  component: lazyRouteComponent(() => import('./routes/legal-terminos.js'), 'LegalTerminosRoute'),
});

// ADR-029 v1 / ADR-032 — Listado de adelantos solicitados por el
// carrier ("Booster Cobra Hoy"). Surface dedicada bajo /app, requiere
// auth + activeMembership de tipo transportista.
const cobraHoyHistorialRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/cobra-hoy/historial',
  component: lazyRouteComponent(
    () => import('./routes/cobra-hoy-historial.js'),
    'CobraHoyHistorialRoute',
  ),
});

// Adendum de T&Cs específico para el producto "Cobra Hoy". Pública,
// referenciable desde el modal de solicitud.
const legalCobraHoyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/legal/cobra-hoy',
  component: lazyRouteComponent(() => import('./routes/legal-cobra-hoy.js'), 'LegalCobraHoyRoute'),
});

// ADR-031 §4.1 — Listado de liquidaciones del carrier activo. Surface
// dedicada bajo /app. (DTE removido — ADR-069: Booster no emite DTE.)
const liquidacionesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/liquidaciones',
  component: lazyRouteComponent(() => import('./routes/liquidaciones.js'), 'LiquidacionesRoute'),
});

// SEC-001 Sprint 2b (ADR-052) — alta de usuarios gateada por admin. Reemplaza
// el self-signup directo de Firebase: el visitante pide acceso acá (POST
// público /api/v1/signup-request) y un admin aprueba/rechaza desde
// /app/platform-admin/signup-requests. Path raíz (NO /app/...) porque debe
// ser accesible sin sesión, igual que /login.
const solicitarAccesoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/solicitar-acceso',
  component: lazyRouteComponent(
    () => import('./routes/solicitar-acceso.js'),
    'SolicitarAccesoRoute',
  ),
});

// /apariencia — selector de acento (D1 · H4). Ruta pública: preferencia
// client-side inocua; demostrador del theming en runtime.
const aparienciaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/apariencia',
  component: lazyRouteComponent(() => import('./routes/apariencia.js'), 'AparienciaRoute'),
});

// Preview del shell operador (sidebar D2) con `me` mock por rol. Demostrador
// público (como /apariencia); sirve al E2E del sidebar sin auth/backend.
const aparienciaShellRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/apariencia/shell',
  component: lazyRouteComponent(
    () => import('./routes/apariencia-shell.js'),
    'AparienciaShellRoute',
  ),
});

// Preview del flujo de impersonación (picker → banner → salir) con datos mock.
// Público (como /apariencia); sirve al E2E sin auth/backend ni Firebase.
// /apariencia/conductor — preview pública de la tarjeta del servicio del Modo
// Conductor con datos mock (`?fase=por_recoger|en_ruta&teltonika=1|0`).
const aparienciaConductorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/apariencia/conductor',
  component: lazyRouteComponent(
    () => import('./routes/apariencia-conductor.js'),
    'AparienciaConductorRoute',
  ),
});

const aparienciaImpersonacionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/apariencia/impersonacion',
  component: lazyRouteComponent(
    () => import('./routes/apariencia-impersonacion.js'),
    'AparienciaImpersonacionRoute',
  ),
});

// Preview público del inicio transportista (fase 1). Sin auth ni API.
const aparienciaInicioRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/apariencia/inicio',
  component: lazyRouteComponent(
    () => import('./routes/apariencia-inicio.js'),
    'AparienciaInicioRoute',
  ),
});

const aparienciaInicioGeneradorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/apariencia/inicio-generador',
  component: lazyRouteComponent(
    () => import('./routes/apariencia-inicio-generador.js'),
    'AparienciaInicioGeneradorRoute',
  ),
});

const aparienciaInicioConductorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/apariencia/inicio-conductor',
  component: lazyRouteComponent(
    () => import('./routes/apariencia-inicio-conductor.js'),
    'AparienciaInicioConductorRoute',
  ),
});

const aparienciaInicioMixtaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/apariencia/inicio-mixta',
  component: lazyRouteComponent(
    () => import('./routes/apariencia-inicio-mixta.js'),
    'AparienciaInicioMixtaRoute',
  ),
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  loginConductorRoute,
  onboardingRoute,
  onboardingAdminRoute,
  appRoute,
  ofertasRoute,
  viajesRoute,
  serviciosRoute,
  rutasRoute,
  viajePropioNuevoRoute,
  perfilRoute,
  empresaRoute,
  conductorDashboardRoute,
  conductorConfiguracionRoute,
  adminDispositivosRoute,
  vehiculosListRoute,
  vehiculosNuevoRoute,
  vehiculosDetalleRoute,
  vehiculoLiveRoute,
  vehiculoHistorialRoute,
  flotaRoute,
  subirDocumentoRoute,
  boosterFleetRoute,
  boosterFleetVehiculoRoute,
  trayectosTeltonikaRoute,
  vehiculoTrayectosRoute,
  equipoRoute,
  zonasMatchingRoute,
  activarRoute,
  restablecerClaveRoute,
  crearCuentaRoute,
  conductoresListRoute,
  conductoresNuevoRoute,
  conductoresDetalleRoute,
  sucursalesListRoute,
  sucursalesNuevaRoute,
  sucursalesDetalleRoute,
  stakeholderZonasRoute,
  cumplimientoRoute,
  platformAdminRoute,
  platformAdminMatchingRoute,
  platformAdminSiteSettingsRoute,
  platformAdminConfiguracionComercialRoute,
  platformAdminMandatoCobroRoute,
  platformAdminObservabilityRoute,
  platformAdminSignupRequestsRoute,
  platformAdminEmpresasRoute,
  platformAdminPersonalRoute,
  platformAdminPerfilRoute,
  confirmarAccesoBoosterRoute,
  platformAdminTeltonikaRoute,
  platformAdminFlotaRoute,
  platformAdminSolicitudesRoute,
  platformAdminCombustibleRoute,
  platformAdminDesistimientosRoute,
  platformAdminStakeholdersRoute,
  platformAdminObservatorioRoute,
  platformAdminImpersonarRoute,
  cargasListRoute,
  cargasNuevaRoute,
  cargasEditarRoute,
  cargasDetalleRoute,
  cargaTrackRoute,
  certificadosRoute,
  asignacionDetalleRoute,
  chatViajeRoute,
  publicTrackingRoute,
  preciosRoute,
  legalTerminosRoute,
  cobraHoyHistorialRoute,
  legalCobraHoyRoute,
  liquidacionesRoute,
  adminCobraHoyRoute,
  maintenanceRoute,
  solicitarAccesoRoute,
  aparienciaRoute,
  aparienciaShellRoute,
  aparienciaConductorRoute,
  aparienciaImpersonacionRoute,
  aparienciaInicioRoute,
  aparienciaInicioGeneradorRoute,
  aparienciaInicioMixtaRoute,
  aparienciaInicioConductorRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPendingComponent: RouteFallback,
  defaultPreload: 'intent', // prefetch on link hover
  // ADR-074: el CatchBoundary del router SOLO envuelve rutas si hay un
  // errorComponent resuelto — sin esto, defaultOnCatch jamás se invoca.
  // ErrorComponent es el mismo built-in que ya se veía ("Something went
  // wrong!"): cero cambio visual, boundary garantizado en toda ruta.
  defaultErrorComponent: ErrorComponent,
  // Captura de errores de render/effect de rutas (la clase LatLngBounds
  // de #600/#601 — invisible a window.onerror porque React la atrapa antes).
  defaultOnCatch: (error) => reportError(error),
});

// Module augmentation para que useNavigate / Link tengan los paths tipados.
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
