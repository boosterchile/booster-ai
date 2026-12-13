/**
 * Verificación en dos pasos con app autenticadora (TOTP) vía Firebase /
 * Identity Platform (`.specs/mfa-admin-plataforma`).
 *
 * - Enrolamiento: `iniciarEnrolamientoTotp` genera el secreto (QR + clave para
 *   copiar) y `completarEnrolamientoTotp` lo confirma con el primer código.
 * - Ingreso: cuando `signInWith*` lanza `auth/multi-factor-auth-required`,
 *   `resolverDeSegundoFactor` entrega el resolver y `completarIngresoTotp`
 *   termina el ingreso con el código de la app.
 *
 * El api exige el segundo factor a los admins de plataforma solo con
 * `MFA_ADMIN_PLATAFORMA_OBLIGATORIO` encendido: responde 403 `mfa_requerido`
 * si el ID token no trae `firebase.sign_in_second_factor`.
 *
 * Reemplaza el 2FA por SMS que existía acá (costo y riesgo de SMS pumping).
 */

import {
  type Auth,
  type MultiFactorError,
  type MultiFactorResolver,
  TotpMultiFactorGenerator,
  type TotpSecret,
  getMultiFactorResolver,
  multiFactor,
  sendEmailVerification,
} from 'firebase/auth';
import { logger } from './logger.js';

/** Nombre del emisor que muestra la app autenticadora junto a la cuenta. */
export const EMISOR_TOTP = 'Booster';

/** Nombre con que queda registrado el factor (lo ve el usuario en su perfil). */
const NOMBRE_FACTOR = 'App autenticadora';

export interface FactorEnrolado {
  uid: string;
  displayName: string | null;
  factorId: string;
}

/** Motivos de falla de enrolar, quitar e ingresar, ya listos para la UI. */
export type MotivoFalla =
  | 'sin_sesion'
  | 'correo_sin_verificar'
  | 'sesion_antigua'
  | 'primer_factor_no_soportado'
  | 'codigo_invalido'
  | 'sin_totp'
  | 'sesion_mfa_vencida'
  | 'desconocido';

export interface Falla {
  ok: false;
  motivo: MotivoFalla;
  detalle?: string;
}

function codigoDeError(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const { code } = err;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function motivoDeCodigo(code: string | undefined): MotivoFalla {
  switch (code) {
    case 'auth/unverified-email':
      return 'correo_sin_verificar';
    case 'auth/requires-recent-login':
      return 'sesion_antigua';
    case 'auth/unsupported-first-factor':
      return 'primer_factor_no_soportado';
    case 'auth/invalid-verification-code':
      return 'codigo_invalido';
    case 'auth/invalid-multi-factor-session':
    case 'auth/missing-multi-factor-session':
    case 'auth/code-expired':
      return 'sesion_mfa_vencida';
    default:
      return 'desconocido';
  }
}

/**
 * Traduce el error del SDK a un motivo y lo registra: los esperables como
 * `warn`, el resto como `error` (llega a Sentry, ADR-074).
 */
function falla(err: unknown, contexto: string): Falla {
  const code = codigoDeError(err);
  const motivo = motivoDeCodigo(code);
  const detalle = err instanceof Error ? err.message : String(err);
  if (motivo === 'desconocido') {
    logger.error({ err: detalle, code }, contexto);
  } else {
    logger.warn({ code }, contexto);
  }
  return { ok: false, motivo, detalle };
}

export function listarFactores(auth: Auth): FactorEnrolado[] {
  const user = auth.currentUser;
  if (!user) {
    return [];
  }
  return multiFactor(user).enrolledFactors.map((f) => ({
    uid: f.uid,
    displayName: f.displayName ?? null,
    factorId: f.factorId,
  }));
}

export type IniciarEnrolamientoResultado =
  | { ok: true; secreto: TotpSecret; claveSecreta: string; urlQr: string }
  | Falla;

/**
 * Genera el secreto TOTP de la cuenta en sesión. `urlQr` es la URL
 * `otpauth://` que se muestra como QR; `claveSecreta` es la misma clave para
 * escribirla a mano en la app.
 */
export async function iniciarEnrolamientoTotp(auth: Auth): Promise<IniciarEnrolamientoResultado> {
  const user = auth.currentUser;
  if (!user) {
    return { ok: false, motivo: 'sin_sesion' };
  }
  try {
    const session = await multiFactor(user).getSession();
    const secreto = await TotpMultiFactorGenerator.generateSecret(session);
    return {
      ok: true,
      secreto,
      claveSecreta: secreto.secretKey,
      urlQr: secreto.generateQrCodeUrl(user.email ?? user.uid, EMISOR_TOTP),
    };
  } catch (err) {
    return falla(err, 'iniciarEnrolamientoTotp falló');
  }
}

/**
 * Confirma el enrolamiento con el primer código de la app. Después fuerza un
 * ID token nuevo para que las llamadas siguientes al api lleven el factor.
 */
export async function completarEnrolamientoTotp(opts: {
  auth: Auth;
  secreto: TotpSecret;
  codigo: string;
}): Promise<{ ok: true } | Falla> {
  const user = opts.auth.currentUser;
  if (!user) {
    return { ok: false, motivo: 'sin_sesion' };
  }
  try {
    const assertion = TotpMultiFactorGenerator.assertionForEnrollment(opts.secreto, opts.codigo);
    await multiFactor(user).enroll(assertion, NOMBRE_FACTOR);
  } catch (err) {
    return falla(err, 'completarEnrolamientoTotp falló');
  }
  logger.info({ uid: user.uid }, 'TOTP enrolado');
  // El factor ya quedó: si el refresco del token falla, el SDK lo renueva solo
  // al vencer. Reportar falla acá haría reintentar un enrolamiento ya hecho.
  try {
    await user.getIdToken(true);
  } catch (err) {
    logger.warn({ code: codigoDeError(err) }, 'TOTP enrolado, pero no se pudo refrescar el token');
  }
  return { ok: true };
}

export async function quitarFactor(opts: {
  auth: Auth;
  factorUid: string;
}): Promise<{ ok: true } | Falla> {
  const user = opts.auth.currentUser;
  if (!user) {
    return { ok: false, motivo: 'sin_sesion' };
  }
  try {
    await multiFactor(user).unenroll(opts.factorUid);
    logger.info({ uid: user.uid, factorUid: opts.factorUid }, 'segundo factor quitado');
    return { ok: true };
  } catch (err) {
    return falla(err, 'quitarFactor falló');
  }
}

/** Envía el correo de verificación: Firebase exige correo verificado para enrolar. */
export async function enviarVerificacionCorreo(auth: Auth): Promise<{ ok: true } | Falla> {
  const user = auth.currentUser;
  if (!user) {
    return { ok: false, motivo: 'sin_sesion' };
  }
  try {
    await sendEmailVerification(user);
    return { ok: true };
  } catch (err) {
    return falla(err, 'enviarVerificacionCorreo falló');
  }
}

function esErrorDeSegundoFactor(err: unknown): err is MultiFactorError {
  return codigoDeError(err) === 'auth/multi-factor-auth-required';
}

/**
 * Si el error de un `signInWith*` pide segundo factor, devuelve el resolver
 * para completar el ingreso. Cualquier otro error devuelve `null` y el caller
 * lo trata como siempre.
 */
export function resolverDeSegundoFactor(auth: Auth, err: unknown): MultiFactorResolver | null {
  if (!esErrorDeSegundoFactor(err)) {
    return null;
  }
  return getMultiFactorResolver(auth, err);
}

/** Termina el ingreso con el código del factor TOTP de la cuenta. */
export async function completarIngresoTotp(opts: {
  resolver: MultiFactorResolver;
  codigo: string;
}): Promise<{ ok: true } | Falla> {
  const hint = opts.resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  if (!hint) {
    return { ok: false, motivo: 'sin_totp' };
  }
  try {
    const assertion = TotpMultiFactorGenerator.assertionForSignIn(hint.uid, opts.codigo);
    await opts.resolver.resolveSignIn(assertion);
    return { ok: true };
  } catch (err) {
    return falla(err, 'completarIngresoTotp falló');
  }
}

/** Texto en español para cada motivo de falla. */
export function mensajeDeFalla(motivo: MotivoFalla): string {
  switch (motivo) {
    case 'sin_sesion':
      return 'Necesitas iniciar sesión para continuar.';
    case 'correo_sin_verificar':
      return 'Primero verifica tu correo. Te podemos enviar el enlace de verificación.';
    case 'sesion_antigua':
      return 'Por seguridad, cierra sesión y vuelve a entrar antes de cambiar la verificación en dos pasos.';
    case 'primer_factor_no_soportado':
      return 'Para configurar la verificación en dos pasos entra con tu correo y tu clave.';
    case 'codigo_invalido':
      return 'El código no es correcto. Revisa la hora de tu teléfono y usa el código vigente de tu app.';
    case 'sesion_mfa_vencida':
      return 'Pasó demasiado tiempo. Toca «Volver» y entra de nuevo con tu correo y tu clave.';
    case 'sin_totp':
      return 'Tu cuenta no tiene una app autenticadora configurada. Contacta a soporte.';
    default:
      return 'Ocurrió un error. Intenta de nuevo en unos minutos.';
  }
}
