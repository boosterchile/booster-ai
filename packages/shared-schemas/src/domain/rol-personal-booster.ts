import { z } from 'zod';

/**
 * Roles del personal de Booster y lo que puede cada uno (ADR-102,
 * `.specs/roles-personal-booster`, decisión D1).
 *
 * El rol no decide quién entra al panel: eso lo decide la regla de acceso del
 * API (cuenta marcada y activa, o correo de la lista de respaldo). El rol
 * decide las acciones reservadas a parte del personal.
 *
 * En el API, una ruta pide un permiso por su nombre con
 * `requirePlatformAdmin(c, { permiso })`; no consulta esta tabla por su
 * cuenta. La web usa hoy solo el tipo del rol, en la respuesta de `GET /me`.
 */
export const rolPersonalBoosterSchema = z.enum(['administrador', 'operaciones']);
export type RolPersonalBooster = z.infer<typeof rolPersonalBoosterSchema>;

export const permisoPersonalBoosterSchema = z.enum([
  /** Dar de alta, invitar, reemitir códigos, quitar el acceso y cambiar roles. */
  'gestionar_personal',
  /** Descargar el informe de recorrido de un camión de un cliente. */
  'descargar_informe_recorrido',
]);
export type PermisoPersonalBooster = z.infer<typeof permisoPersonalBoosterSchema>;

/**
 * El rol de una cuenta del personal que no tiene uno guardado, y el de un alta
 * que llega sin rol: el de menos permisos (D3).
 */
export const ROL_PERSONAL_BOOSTER_SIN_ROL: RolPersonalBooster = 'operaciones';

/** Tabla de D1. Entrar al panel no es un permiso: lo tienen los dos roles. */
const PERMISOS_POR_ROL: Record<RolPersonalBooster, readonly PermisoPersonalBooster[]> = {
  administrador: ['gestionar_personal', 'descargar_informe_recorrido'],
  operaciones: [],
};

export function rolTienePermiso(rol: RolPersonalBooster, permiso: PermisoPersonalBooster): boolean {
  return PERMISOS_POR_ROL[rol].includes(permiso);
}
