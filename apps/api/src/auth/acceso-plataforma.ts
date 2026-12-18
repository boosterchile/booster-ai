import {
  type PermisoPersonalBooster,
  ROL_PERSONAL_BOOSTER_SIN_ROL,
  type RolPersonalBooster,
  rolPersonalBoosterSchema,
  rolTienePermiso,
} from '@booster-ai/shared-schemas';

/**
 * Regla única de acceso al panel de Booster (`.specs/acceso-panel-plataforma`).
 *
 * Tiene acceso la cuenta marcada como personal (`es_admin_plataforma = true`)
 * y en estado `activo`, o la cuenta cuyo correo está en la lista de respaldo
 * (`BOOSTER_PLATFORM_ADMIN_EMAILS`). La marca la pone y la quita el panel del
 * personal; la lista de Terraform queda para el primer admin.
 *
 * ADR-028: el «Admin Booster» es la cuenta con `es_admin_plataforma = true`.
 *
 * Roles (ADR-102, `.specs/roles-personal-booster`): quien entra al panel tiene
 * un rol. Un correo de la lista de respaldo es siempre `administrador`. La
 * cuenta marcada y activa tiene el rol guardado en `rol_personal_booster`, u
 * `operaciones` si no tiene uno. El rol no decide quién entra; decide las
 * acciones reservadas, que se piden por el nombre de su permiso.
 *
 * La usan `requirePlatformAdmin` (todas las rutas `/admin/*`) y `GET /me`
 * (`is_platform_admin` y `rol_personal_booster`, que usa la web). Ninguna ruta
 * repite la regla ni decide por rol.
 * Puro: sin I/O.
 */

export interface CuentaParaAcceso {
  email?: string | null | undefined;
  isPlatformAdmin?: boolean | null | undefined;
  status?: string | null | undefined;
  /** Valor de `usuarios.rol_personal_booster`. Se valida antes de usarlo. */
  rolPersonalBooster?: string | null | undefined;
}

/**
 * La cuenta con su rol leído de la base. Quien pregunta por un permiso tiene
 * que traer la columna: un `select` que la omita no compila.
 */
export type CuentaConRol = CuentaParaAcceso & { rolPersonalBooster: string | null };

function normalizar(email: string): string {
  return email.trim().toLowerCase();
}

/** El correo está en la lista de respaldo, sin distinguir mayúsculas ni espacios. */
export function correoEnListaRespaldo(
  email: string | null | undefined,
  lista: readonly string[],
): boolean {
  if (typeof email !== 'string') {
    return false;
  }
  const buscado = normalizar(email);
  if (buscado.length === 0) {
    return false;
  }
  return lista.some((entrada) => normalizar(entrada) === buscado);
}

/**
 * El rol con que la cuenta entra al panel, o `null` si no entra (ADR-102).
 * Un rol guardado que no es de la tabla cuenta como si no hubiera rol.
 */
export function rolPersonalDe(
  cuenta: CuentaParaAcceso,
  lista: readonly string[],
): RolPersonalBooster | null {
  if (correoEnListaRespaldo(cuenta.email, lista)) {
    return 'administrador';
  }
  if (cuenta.isPlatformAdmin === true && cuenta.status === 'activo') {
    const guardado = rolPersonalBoosterSchema.safeParse(cuenta.rolPersonalBooster);
    return guardado.success ? guardado.data : ROL_PERSONAL_BOOSTER_SIN_ROL;
  }
  return null;
}

export function tieneAccesoPlataforma(cuenta: CuentaParaAcceso, lista: readonly string[]): boolean {
  return rolPersonalDe(cuenta, lista) !== null;
}

/**
 * La cuenta entra al panel y su rol tiene el permiso. Las rutas del panel lo
 * piden con `requirePlatformAdmin(c, { permiso })`. Esta función es para quien
 * ya tiene la cuenta en la mano y no pasa por ese guard: una acción reservada
 * dentro de una sesión de «Entrar como un usuario» se la pide a la cuenta de
 * la persona del personal que entró (ADR-102, punto 11). No mira el segundo
 * factor: eso lo hace solo el guard. Quién puede importarla lo fija una lista
 * cerrada en `test/unit/regla-unica-acceso-plataforma.test.ts`.
 */
export function cuentaTienePermiso(
  cuenta: CuentaConRol,
  lista: readonly string[],
  permiso: PermisoPersonalBooster,
): boolean {
  const rol = rolPersonalDe(cuenta, lista);
  return rol !== null && rolTienePermiso(rol, permiso);
}

/**
 * Los dos campos de acceso que llevan las respuestas con `user` (`GET /me`,
 * `/me/profile` y el alta de empresa), calculados con la misma regla.
 */
export function accesoParaRespuesta(
  cuenta: CuentaParaAcceso,
  lista: readonly string[],
): { is_platform_admin: boolean; rol_personal_booster: RolPersonalBooster | null } {
  const rol = rolPersonalDe(cuenta, lista);
  return { is_platform_admin: rol !== null, rol_personal_booster: rol };
}

/**
 * Las cuentas del personal se gestionan solo desde Booster (SC7). Un flujo de
 * empresa no toca una cuenta marcada (en cualquier estado) ni una cuyo correo
 * está en la lista de respaldo. Que un flujo no deje un correo de la lista en
 * una cuenta lo decide `correoEnListaRespaldo` sobre el correo nuevo, con la
 * respuesta de un correo ya registrado.
 */
export function cuentaGestionadaPorBooster(opts: {
  cuenta: Pick<CuentaParaAcceso, 'email' | 'isPlatformAdmin'> | null;
  lista: readonly string[];
}): boolean {
  const { cuenta, lista } = opts;
  if (cuenta?.isPlatformAdmin === true) {
    return true;
  }
  return correoEnListaRespaldo(cuenta?.email, lista);
}
