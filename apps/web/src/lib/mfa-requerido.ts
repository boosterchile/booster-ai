/**
 * `.specs/mfa-admin-plataforma` — con `MFA_ADMIN_PLATAFORMA_OBLIGATORIO`
 * encendido, el api responde 403 `mfa_requerido` a un admin de plataforma cuya
 * sesión no completó el segundo factor. La web lo lleva a `/app/perfil`, donde
 * la sección de verificación en dos pasos explica qué hacer (enrolar la app,
 * o salir y volver a entrar con el código).
 */

export const RUTA_ENROLAMIENTO_MFA = '/app/perfil?mfa=requerido';

export function esMfaRequerido(status: number, code: string | undefined): boolean {
  return status === 403 && code === 'mfa_requerido';
}

/**
 * Navega con recarga completa: el aviso sale de cualquier pantalla del panel,
 * fuera del árbol del router. En `/app/perfil` no navega (ya está ahí).
 */
export function llevarAEnrolamientoMfa(
  opts: { asignar: (url: string) => void; rutaActual: string } = {
    asignar: (url) => window.location.assign(url),
    rutaActual: window.location.pathname,
  },
): void {
  const ruta = opts.rutaActual.replace(/\/+$/, '');
  if (ruta === '/app/perfil') {
    return;
  }
  opts.asignar(RUTA_ENROLAMIENTO_MFA);
}
