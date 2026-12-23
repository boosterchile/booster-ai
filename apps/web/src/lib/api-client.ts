import { env } from './env.js';
import { firebaseAuth } from './firebase.js';
import { esMfaRequerido, llevarAEnrolamientoMfa } from './mfa-requerido.js';

/**
 * Cliente HTTP para hablar con apps/api. Auto-injecta:
 *   - Authorization: Bearer <Firebase ID token>
 *   - X-Empresa-Id: <UUID>  si está seteado en localStorage
 *
 * El token Firebase se refresca con `getIdToken(true)` cuando está cerca
 * de expirar (la lib lo maneja). NO cachear manualmente.
 *
 * Uso:
 *   const me = await api.get<MeResponse>('/me');
 *   const trip = await api.post('/trip-requests', { origin: '...', ... });
 */

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string | undefined,
    public readonly details: unknown,
    message?: string,
  ) {
    super(message ?? `API error ${status}${code ? ` (${code})` : ''}`);
    this.name = 'ApiError';
  }
}

export const ACTIVE_EMPRESA_KEY = 'booster.activeEmpresaId';
/**
 * `uid` de Firebase de quien eligió la empresa activa. El navegador guarda una
 * sola empresa para todas las pestañas y todos los usuarios que entren en él:
 * sin dueño, quien entra después manda la empresa del anterior
 * (`.specs/cambio-de-cuenta-mismo-navegador`).
 */
const ACTIVE_EMPRESA_OWNER_KEY = 'booster.activeEmpresaUid';

/**
 * Empresa activa del usuario en sesión. Si la guardada es de otro usuario,
 * `null`: el pedido sale sin `X-Empresa-Id` aunque `reconciliarEmpresaActiva`
 * todavía no haya corrido.
 */
export function getActiveEmpresaId(): string | null {
  const empresaId = localStorage.getItem(ACTIVE_EMPRESA_KEY);
  if (empresaId === null) {
    return null;
  }
  const owner = localStorage.getItem(ACTIVE_EMPRESA_OWNER_KEY);
  const uid = firebaseAuth.currentUser?.uid;
  if (owner !== null && uid !== undefined && owner !== uid) {
    return null;
  }
  return empresaId;
}

const activeEmpresaListeners = new Set<() => void>();

/**
 * Avisa cuando cambia la empresa activa. Lo consume `useActiveEmpresaId`
 * (`lib/empresa-activa.ts`) para que las claves de TanStack Query cambien
 * en el mismo render en que cambia el header.
 */
export function subscribeActiveEmpresaId(listener: () => void): () => void {
  activeEmpresaListeners.add(listener);
  return () => {
    activeEmpresaListeners.delete(listener);
  };
}

/**
 * Avisa a los suscriptores sin escribir. Para cuando el valor ya cambió por
 * fuera de esta pestaña (`lib/empresa-entre-pestanas.ts`).
 */
export function avisarEmpresaActiva(): void {
  for (const listener of activeEmpresaListeners) {
    listener();
  }
}

export function setActiveEmpresaId(empresaId: string | null): void {
  const uid = firebaseAuth.currentUser?.uid;
  if (empresaId === null) {
    localStorage.removeItem(ACTIVE_EMPRESA_KEY);
    localStorage.removeItem(ACTIVE_EMPRESA_OWNER_KEY);
  } else {
    localStorage.setItem(ACTIVE_EMPRESA_KEY, empresaId);
    if (uid === undefined) {
      localStorage.removeItem(ACTIVE_EMPRESA_OWNER_KEY);
    } else {
      localStorage.setItem(ACTIVE_EMPRESA_OWNER_KEY, uid);
    }
  }
  avisarEmpresaActiva();
}

/**
 * Deja la empresa guardada coherente con el usuario que Firebase acaba de
 * informar. La llama `useAuth` en cada cambio de sesión, también el primero
 * de la pestaña.
 *
 *   - Sin sesión: no toca nada. Quien vuelve a entrar con el mismo usuario
 *     conserva su empresa; «Salir» ya la borra por su cuenta.
 *   - Empresa de otro usuario: se borra y se avisa.
 *   - Empresa sin dueño (guardada antes de que existiera el dueño): queda del
 *     usuario en sesión. Si no era suya, `useMe` la borra al primer 403.
 */
export function reconciliarEmpresaActiva(uid: string | null): void {
  if (uid === null) {
    return;
  }
  const empresaId = localStorage.getItem(ACTIVE_EMPRESA_KEY);
  const owner = localStorage.getItem(ACTIVE_EMPRESA_OWNER_KEY);
  if (empresaId === null) {
    if (owner !== null) {
      localStorage.removeItem(ACTIVE_EMPRESA_OWNER_KEY);
    }
    return;
  }
  if (owner === null) {
    localStorage.setItem(ACTIVE_EMPRESA_OWNER_KEY, uid);
    return;
  }
  if (owner !== uid) {
    localStorage.removeItem(ACTIVE_EMPRESA_KEY);
    localStorage.removeItem(ACTIVE_EMPRESA_OWNER_KEY);
    avisarEmpresaActiva();
  }
}

async function buildHeaders(extra?: HeadersInit): Promise<Headers> {
  const headers = new Headers(extra);

  const user = firebaseAuth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  }

  // Un header explícito gana: las queries de la empresa activa lo fijan desde
  // su propia clave (`empresaInit`), para que la caché y el request no puedan
  // referirse a empresas distintas.
  if (!headers.has('X-Empresa-Id')) {
    const activeEmpresaId = getActiveEmpresaId();
    if (activeEmpresaId) {
      headers.set('X-Empresa-Id', activeEmpresaId);
    }
  }

  return headers;
}

/**
 * zValidator (Hono) responde 400 con `{ error: ZodError }`. El primer issue
 * se muestra como `path: message` para que la UI no quede en «400».
 */
function messageFromFirstZodIssue(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null || !('error' in payload)) {
    return undefined;
  }
  const { error } = payload;
  if (typeof error !== 'object' || error === null || !('issues' in error)) {
    return undefined;
  }
  const { issues } = error;
  if (!Array.isArray(issues)) {
    return undefined;
  }
  const first = issues[0];
  if (typeof first !== 'object' || first === null || !('message' in first)) {
    return undefined;
  }
  if (typeof first.message !== 'string' || first.message.length === 0) {
    return undefined;
  }
  const path = zodIssuePath(first);
  return path.length > 0 ? `${path}: ${first.message}` : first.message;
}

function zodIssuePath(issue: object): string {
  if (!('path' in issue) || !Array.isArray(issue.path)) {
    return '';
  }
  const parts: string[] = [];
  for (const segment of issue.path) {
    if (typeof segment === 'string' || typeof segment === 'number') {
      parts.push(String(segment));
    }
  }
  return parts.join('.');
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  init?: RequestInit,
  asForm = false,
): Promise<T> {
  const url = `${env.VITE_API_URL}${path.startsWith('/') ? path : `/${path}`}`;
  const headers = await buildHeaders(init?.headers);
  // Content-Type SOLO cuando hay cuerpo JSON. Mandarlo sin cuerpo hacía que el
  // validador json del API intentara parsear un body vacío → «Malformed JSON»
  // (400) que el onError volvía 500 (confirmar-recogida, 2026-09-14).
  // FormData: el browser pone multipart + boundary; no lo pises.
  if (body !== undefined && !asForm && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  // Construido como variable separada para que `body` solo se incluya
  // cuando hay payload — exactOptionalPropertyTypes no acepta `body:
  // undefined` explícito en RequestInit.
  const fetchInit: RequestInit = {
    ...init,
    method,
    headers,
    ...(body !== undefined ? { body: asForm ? (body as FormData) : JSON.stringify(body) } : {}),
  };

  const res = await fetch(url, fetchInit);

  // 204 / 205 — sin body
  if (res.status === 204 || res.status === 205) {
    return undefined as T;
  }

  const contentType = res.headers.get('content-type') ?? '';
  const esJson = contentType.includes('application/json');

  if (res.ok) {
    return (await leerCuerpoOk(res, esJson)) as T;
  }

  // Error HTTP: el ApiError ya lleva el status, así que un cuerpo ilegible
  // solo deja el error sin `code` ni mensaje del api.
  const payload: unknown = esJson
    ? await res.json().catch(() => null)
    : await res.text().catch(() => null);

  const zodMessage = messageFromFirstZodIssue(payload);
  const errCode =
    zodMessage !== undefined
      ? 'validation_error'
      : typeof payload === 'object' &&
          payload !== null &&
          'code' in payload &&
          typeof payload.code === 'string'
        ? payload.code
        : undefined;
  const errMessage =
    zodMessage ??
    (typeof payload === 'object' &&
    payload !== null &&
    'error' in payload &&
    typeof payload.error === 'string'
      ? payload.error
      : undefined);
  if (esMfaRequerido(res.status, errCode)) {
    llevarAEnrolamientoMfa();
  }
  throw new ApiError(res.status, errCode, payload, errMessage);
}

/** Una respuesta 2xx declaró JSON y su cuerpo no es JSON válido. */
export class CuerpoJsonInvalidoError extends Error {
  constructor(
    public readonly status: number,
    options?: ErrorOptions,
  ) {
    super(`respuesta ${status} con JSON inválido`, options);
    this.name = 'CuerpoJsonInvalidoError';
  }
}

/**
 * Cuerpo de una respuesta 2xx. Si leerlo falla (la página navegó o se cerró
 * con la lectura en curso, o se cortó la red), el error sube tal cual: antes
 * se convertía en `null` y quien validaba la respuesta lo informaba como
 * «respuesta inválida» (`.specs/sentry-entorno-staging`). Un cuerpo JSON vacío
 * sigue valiendo `null`; uno que no es JSON se devuelve como texto.
 */
async function leerCuerpoOk(res: Response, esJson: boolean): Promise<unknown> {
  const texto = await res.text();
  if (!esJson) {
    return texto;
  }
  if (texto.trim() === '') {
    return null;
  }
  try {
    return JSON.parse(texto) as unknown;
  } catch (err) {
    throw new CuerpoJsonInvalidoError(res.status, { cause: err });
  }
}

/**
 * GET de un archivo binario con la sesión (p. ej. la foto de la entrega, que
 * el api entrega él mismo en vez de una URL firmada). Un error llega como
 * `ApiError` con el código del cuerpo JSON, igual que en `request`.
 */
async function requestBlob(path: string, init?: RequestInit): Promise<Blob> {
  const url = `${env.VITE_API_URL}${path.startsWith('/') ? path : `/${path}`}`;
  const headers = await buildHeaders(init?.headers);
  const res = await fetch(url, { ...init, method: 'GET', headers });
  if (!res.ok) {
    const payload: unknown = await res.json().catch(() => null);
    const code =
      typeof payload === 'object' &&
      payload !== null &&
      'code' in payload &&
      typeof payload.code === 'string'
        ? payload.code
        : undefined;
    if (esMfaRequerido(res.status, code)) {
      llevarAEnrolamientoMfa();
    }
    throw new ApiError(res.status, code, payload);
  }
  return await res.blob();
}

export const api = {
  get: <T>(path: string, init?: RequestInit) => request<T>('GET', path, undefined, init),
  getBlob: (path: string, init?: RequestInit) => requestBlob(path, init),
  post: <T>(path: string, body?: unknown, init?: RequestInit) =>
    request<T>('POST', path, body, init),
  /**
   * POST multipart. No setea Content-Type: el browser agrega el boundary.
   * Usado por el gestor documental del viaje (`file` PDF/JPEG/PNG).
   */
  postForm: <T>(path: string, form: FormData, init?: RequestInit) =>
    request<T>('POST', path, form, init, true),
  /** PUT multipart (instrucciones de retiro: `file` + campos de texto). */
  putForm: <T>(path: string, form: FormData, init?: RequestInit) =>
    request<T>('PUT', path, form, init, true),
  patch: <T>(path: string, body?: unknown, init?: RequestInit) =>
    request<T>('PATCH', path, body, init),
  put: <T>(path: string, body?: unknown, init?: RequestInit) => request<T>('PUT', path, body, init),
  delete: <T>(path: string, bodyOrInit?: unknown, init?: RequestInit) => {
    // DELETE puede llevar body (RFC 7231 lo permite). Detectamos si el
    // primer arg es un RequestInit (tiene `headers` o `signal`) o un body.
    if (
      bodyOrInit &&
      typeof bodyOrInit === 'object' &&
      ('headers' in bodyOrInit || 'signal' in bodyOrInit) &&
      !('endpoint' in bodyOrInit)
    ) {
      return request<T>('DELETE', path, undefined, bodyOrInit as RequestInit);
    }
    return request<T>('DELETE', path, bodyOrInit, init);
  },
} as const;
