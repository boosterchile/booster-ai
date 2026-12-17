import {
  type PermisoPersonalBooster,
  type RolPersonalBooster,
  rolTienePermiso,
} from '@booster-ai/shared-schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import { rolPersonalDe } from '../auth/acceso-plataforma.js';
import { config as appConfig } from '../config.js';
import type { UserContext } from '../services/user-context.js';

/**
 * Middleware guard para endpoints `/admin/*` reservados a operadores
 * Booster (no admins de empresa). Decide con la regla única de
 * `auth/acceso-plataforma.ts` (`.specs/acceso-panel-plataforma`): la cuenta
 * marcada como personal y activa, o un correo de la lista de respaldo
 * `BOOSTER_PLATFORM_ADMIN_EMAILS` (Terraform, para el primer admin). Toda ruta
 * admin usa este guard; ninguna repite la regla.
 *
 * Patrón originalmente inline en `routes/admin-cobra-hoy.ts` +
 * `routes/admin-matching-backtest.ts` + `routes/admin-stakeholder-orgs.ts`.
 * Extraído aquí para DRY al sumar `routes/admin-observability.ts` (spec
 * 2026-05-13).
 *
 * **Patrón de uso** (return-tagged-union, no throws):
 * ```typescript
 * app.get('/some/admin/endpoint', async (c) => {
 *   const auth = requirePlatformAdmin(c, { featureFlag: appConfig.FOO_ACTIVATED });
 *   if (!auth.ok) {
 *     return auth.response;
 *   }
 *   // auth.userContext + auth.adminEmail + auth.rol disponibles
 * });
 * ```
 *
 * Respuestas:
 * - 503 `feature_disabled` si `featureFlag` se pasó y es false
 * - 401 `unauthorized` si no hay user context (Firebase auth missing)
 * - 403 `forbidden_platform_admin` si la cuenta no tiene acceso al panel
 * - 403 `mfa_requerido` si `MFA_ADMIN_PLATAFORMA_OBLIGATORIO` está encendido y
 *   el ID token no trae `firebase.sign_in_second_factor`
 *   (`.specs/mfa-admin-plataforma`). Con el flag apagado no se mira.
 * - 403 `permiso_requerido` si `permiso` se pasó y el rol de la cuenta no lo
 *   tiene (ADR-102, `.specs/roles-personal-booster`). Se evalúa al final: quien
 *   no entra al panel recibe lo mismo que sin la opción.
 *
 * Una ruta reserva una acción con `requirePlatformAdmin(c, { permiso: '…' })`.
 * No lee el rol ni consulta la tabla de permisos por su cuenta: lo impide
 * `test/unit/regla-unica-acceso-plataforma.test.ts`.
 */

/**
 * Claim que Firebase pone en el ID token cuando el ingreso completó un segundo
 * factor (`'totp'` o `'phone'`). `firebase-auth.ts` copia el token decodificado
 * entero en `firebaseClaims.custom`; se valida con Zod antes de usarlo.
 */
const tokenConSegundoFactorSchema = z.object({
  firebase: z.object({ sign_in_second_factor: z.string().min(1) }),
});

function ingresoConSegundoFactor(c: Context): boolean {
  const claims = c.get('firebaseClaims');
  if (!claims) {
    return false;
  }
  return tokenConSegundoFactorSchema.safeParse(claims.custom).success;
}

interface RequirePlatformAdminSuccess {
  ok: true;
  userContext: UserContext;
  adminEmail: string;
  /** Rol con que la cuenta entra al panel (ADR-102). */
  rol: RolPersonalBooster;
}

interface RequirePlatformAdminFailure {
  ok: false;
  response: Response;
}

type RequirePlatformAdminResult = RequirePlatformAdminSuccess | RequirePlatformAdminFailure;

export interface RequirePlatformAdminOpts {
  /**
   * Si está presente y es `false`, el guard responde 503 `feature_disabled`
   * antes de chequear auth. Útil para features con kill-switch.
   * Si está ausente, el guard solo valida auth + acceso al panel.
   */
  featureFlag?: boolean;
  /**
   * Permiso del personal que la ruta exige (ADR-102). La cuenta que entra al
   * panel y cuyo rol no lo tiene recibe 403 `permiso_requerido`. Si la opción
   * no se pasa, basta entrar al panel.
   */
  permiso?: PermisoPersonalBooster;
}

export function requirePlatformAdmin(
  c: Context,
  opts: RequirePlatformAdminOpts = {},
): RequirePlatformAdminResult {
  if (opts.featureFlag === false) {
    return {
      ok: false,
      response: c.json({ error: 'feature_disabled' }, 503),
    };
  }
  const userContext = c.get('userContext') as UserContext | undefined;
  if (!userContext) {
    return { ok: false, response: c.json({ error: 'unauthorized' }, 401) };
  }
  const rol = rolPersonalDe(userContext.user, appConfig.BOOSTER_PLATFORM_ADMIN_EMAILS);
  if (rol === null) {
    return {
      ok: false,
      response: c.json({ error: 'forbidden_platform_admin' }, 403),
    };
  }
  if (appConfig.MFA_ADMIN_PLATAFORMA_OBLIGATORIO === true && !ingresoConSegundoFactor(c)) {
    return {
      ok: false,
      response: c.json({ error: 'mfa_requerido', code: 'mfa_requerido' }, 403),
    };
  }
  if (opts.permiso !== undefined && !rolTienePermiso(rol, opts.permiso)) {
    return {
      ok: false,
      response: c.json(
        { error: 'permiso_requerido', code: 'permiso_requerido', permiso: opts.permiso },
        403,
      ),
    };
  }
  return { ok: true, userContext, adminEmail: (userContext.user.email ?? '').toLowerCase(), rol };
}
