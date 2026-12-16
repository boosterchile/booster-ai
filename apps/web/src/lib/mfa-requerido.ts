/**
 * `.specs/mfa-admin-plataforma` — con `MFA_ADMIN_PLATAFORMA_OBLIGATORIO`
 * encendido, el api responde 403 `mfa_requerido` a un admin de plataforma cuya
 * sesión no completó el segundo factor. La web lo lleva a «Mi perfil» del panel, donde
 * la sección de verificación en dos pasos explica qué hacer (enrolar la app,
 * o salir y volver a entrar con el código).
 */

export const RUTA_ENROLAMIENTO_MFA = '/app/platform-admin/perfil?mfa=requerido';

export function esMfaRequerido(status: number, code: string | undefined): boolean {
  return status === 403 && code === 'mfa_requerido';
}

/**
 * Navega con recarga completa: el aviso sale de cualquier pantalla del panel,
 * fuera del árbol del router. Ya en la pantalla de destino no navega: la
 * recargaría en bucle. Tampoco en `/app/perfil`, que también tiene la sección.
 */
export function llevarAEnrolamientoMfa(
  opts: { asignar: (url: string) => void; rutaActual: string } = {
    asignar: (url) => window.location.assign(url),
    rutaActual: window.location.pathname,
  },
): void {
  const ruta = opts.rutaActual.replace(/\/+$/, '');
  if (ruta === RUTA_ENROLAMIENTO_MFA.split('?')[0] || ruta === '/app/perfil') {
    return;
  }
  opts.asignar(RUTA_ENROLAMIENTO_MFA);
}
