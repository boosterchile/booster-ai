/**
 * Lógica pura de autorización de impersonación (target-side) — impersonación
 * auditada. El caller-side (feature flag + auth + acceso al panel) lo
 * resuelve `requirePlatformAdmin` en la ruta; acá decidimos si, dado un admin
 * válido, el TARGET es impersonable.
 *
 * Sin efectos: recibe el target ya resuelto de la DB y devuelve una decisión
 * como tagged union, testeable en aislamiento (trust boundary).
 */

import { cuentaGestionadaPorBooster } from '../auth/acceso-plataforma.js';

const PENDING_FIREBASE_UID_PREFIX = 'pending-rut:';

export interface ImpersonationTarget {
  id: string;
  firebaseUid: string;
  email: string;
  isPlatformAdmin: boolean;
}

export type EvaluateImpersonationResult =
  | { ok: true; targetUserId: string; targetFirebaseUid: string }
  | { ok: false; status: 400 | 403 | 404 | 409; code: string };

export function evaluateImpersonationTarget(opts: {
  callerUserId: string;
  target: ImpersonationTarget | null;
  /** `config.BOOSTER_PLATFORM_ADMIN_EMAILS`: la lista de respaldo. */
  platformAdminEmails: readonly string[];
}): EvaluateImpersonationResult {
  const { callerUserId, target, platformAdminEmails } = opts;

  if (!target) {
    return { ok: false, status: 404, code: 'target_not_found' };
  }

  // No admin→admin: nadie entra como una cuenta del personal de Booster (ni
  // como sí mismo, que también lo es). Decide la regla única de
  // `auth/acceso-plataforma.ts`. Se chequea ANTES que self para no filtrar
  // estado de activación de esas cuentas.
  if (cuentaGestionadaPorBooster({ cuenta: target, lista: platformAdminEmails })) {
    return { ok: false, status: 403, code: 'forbidden_impersonate_admin' };
  }

  if (target.id === callerUserId) {
    return { ok: false, status: 400, code: 'cannot_impersonate_self' };
  }

  // El target debe tener un Firebase user real para poder mintear un custom
  // token. Los placeholders `pending-rut:<rut>` (conductores que nunca
  // activaron su clave) no tienen UID real.
  if (target.firebaseUid.startsWith(PENDING_FIREBASE_UID_PREFIX)) {
    return { ok: false, status: 409, code: 'target_not_activated' };
  }

  return { ok: true, targetUserId: target.id, targetFirebaseUid: target.firebaseUid };
}
