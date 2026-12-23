import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock firebase ANTES del import de api-client (que importa firebase).
const getIdTokenMock = vi.fn(async () => 'firebase-id-token');
const currentUserMock: { getIdToken: typeof getIdTokenMock; uid?: string } = {
  getIdToken: getIdTokenMock,
};
vi.mock('./firebase.js', () => ({
  firebaseAuth: {
    get currentUser() {
      return currentUserState.value;
    },
  },
}));

// `.specs/mfa-admin-plataforma` SC12: el 403 mfa_requerido lleva al enrolamiento.
const llevarAEnrolamientoMfaMock = vi.fn();
vi.mock('./mfa-requerido.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./mfa-requerido.js')>();
  return { ...real, llevarAEnrolamientoMfa: llevarAEnrolamientoMfaMock };
});

// Estado mutable para currentUser
const currentUserState: { value: typeof currentUserMock | null } = { value: currentUserMock };

const {
  ApiError,
  CuerpoJsonInvalidoError,
  api,
  avisarEmpresaActiva,
  getActiveEmpresaId,
  setActiveEmpresaId,
  subscribeActiveEmpresaId,
} = await import('./api-client.js');

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  currentUserState.value = currentUserMock;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('getActiveEmpresaId / setActiveEmpresaId', () => {
  it('null inicial', () => {
    expect(getActiveEmpresaId()).toBeNull();
  });

  it('set + get', () => {
    setActiveEmpresaId('emp-uuid-1');
    expect(getActiveEmpresaId()).toBe('emp-uuid-1');
  });

  it('set null borra el storage', () => {
    setActiveEmpresaId('emp-1');
    setActiveEmpresaId(null);
    expect(getActiveEmpresaId()).toBeNull();
  });
});

// .specs/cambio-de-cuenta-mismo-navegador SC1
describe('la empresa activa tiene dueño', () => {
  it('guarda el uid de la sesión junto a la empresa', () => {
    currentUserState.value = { getIdToken: getIdTokenMock, uid: 'uid-a' };
    setActiveEmpresaId('emp-de-a');
    expect(localStorage.getItem('booster.activeEmpresaUid')).toBe('uid-a');
    expect(getActiveEmpresaId()).toBe('emp-de-a');
  });

  it('con otro usuario en sesión no devuelve la empresa del anterior', () => {
    currentUserState.value = { getIdToken: getIdTokenMock, uid: 'uid-a' };
    setActiveEmpresaId('emp-de-a');
    currentUserState.value = { getIdToken: getIdTokenMock, uid: 'uid-b' };
    expect(getActiveEmpresaId()).toBeNull();
  });

  it('con otro usuario en sesión el pedido sale sin X-Empresa-Id', async () => {
    currentUserState.value = { getIdToken: getIdTokenMock, uid: 'uid-a' };
    setActiveEmpresaId('emp-de-a');
    currentUserState.value = { getIdToken: getIdTokenMock, uid: 'uid-b' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await api.get('/me');
    const call = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(call.headers).has('x-empresa-id')).toBe(false);
  });

  it('set null borra también el dueño', () => {
    currentUserState.value = { getIdToken: getIdTokenMock, uid: 'uid-a' };
    setActiveEmpresaId('emp-de-a');
    setActiveEmpresaId(null);
    expect(localStorage.getItem('booster.activeEmpresaUid')).toBeNull();
  });

  it('avisarEmpresaActiva llama a quienes están suscritos', () => {
    const listener = vi.fn();
    const baja = subscribeActiveEmpresaId(listener);
    avisarEmpresaActiva();
    expect(listener).toHaveBeenCalledTimes(1);
    baja();
  });
});

describe('api.get', () => {
  it('agrega Authorization Bearer + X-Empresa-Id si está seteado', async () => {
    setActiveEmpresaId('emp-active');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const result = await api.get<{ ok: boolean }>('/me');
    expect(result).toEqual({ ok: true });
    const call = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const headers = new Headers(call.headers);
    expect(headers.get('authorization')).toBe('Bearer firebase-id-token');
    expect(headers.get('x-empresa-id')).toBe('emp-active');
  });

  it('sin user → no Authorization header', async () => {
    currentUserState.value = null;
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    await api.get('/health');
    const call = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const headers = new Headers(call.headers);
    expect(headers.get('authorization')).toBeNull();
  });

  it('un X-Empresa-Id explícito en init gana sobre el de localStorage', async () => {
    setActiveEmpresaId('emp-active');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    await api.get('/vehiculos', { headers: { 'X-Empresa-Id': 'emp-de-la-clave' } });
    const call = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const headers = new Headers(call.headers);
    expect(headers.get('x-empresa-id')).toBe('emp-de-la-clave');
  });

  it('sin activeEmpresaId → no X-Empresa-Id header', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    await api.get('/me');
    const call = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const headers = new Headers(call.headers);
    expect(headers.get('x-empresa-id')).toBeNull();
  });

  it('path sin / inicial agrega /', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    await api.get('me');
    expect(fetchSpy.mock.calls[0]?.[0]).toMatch(/\/me$/);
  });

  it('204 No Content → undefined', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 204 }));
    const result = await api.get('/empty');
    expect(result).toBeUndefined();
  });

  it('200 con JSON vacío → null (sin cuerpo)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('', { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    expect(await api.get('/vacio')).toBeNull();
  });

  it('200 con JSON malformado → CuerpoJsonInvalidoError, no null', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('{"offers": [', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const err = await api.get('/offers/mine').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CuerpoJsonInvalidoError);
    expect((err as InstanceType<typeof CuerpoJsonInvalidoError>).status).toBe(200);
  });

  it('200 cuya lectura del cuerpo se corta → el error sube, no null', async () => {
    const cortado = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"offers":'));
        controller.error(new TypeError('network error'));
      },
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(cortado, { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    await expect(api.get('/offers/mine')).rejects.toThrow('network error');
  });

  it('error 4xx con JSON {code, error} → ApiError con esos campos', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'forbidden_owner_mismatch', error: 'no autorizado' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
    );
    try {
      await api.get('/secret');
      throw new Error('expected ApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const e = err as InstanceType<typeof ApiError>;
      expect(e.status).toBe(403);
      expect(e.code).toBe('forbidden_owner_mismatch');
    }
  });

  it('error 400 con ZodError en payload.error muestra el texto del primer issue', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: false,
          error: {
            name: 'ZodError',
            issues: [
              {
                code: 'invalid_string',
                message: 'RUT con formato inválido (ej: 12345678-5)',
                path: ['rut'],
              },
            ],
          },
        }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      ),
    );
    await expect(api.post('/admin/empresas', { rut: 'no-es-rut' })).rejects.toMatchObject({
      status: 400,
      code: 'validation_error',
      message: 'rut: RUT con formato inválido (ej: 12345678-5)',
    });
  });

  it('contrato TRK-003: body 400 real de zValidator default (webpush, campo faltante)', async () => {
    // Literal (JSON de cable) del snapshot en apps/api/test/unit/webpush-route.test.ts.
    const body =
      '{"success":false,"error":{"issues":[{"code":"invalid_type","expected":"object","message":"Required","path":["keys"]}],"name":"ZodError"}}';
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(body, {
        status: 400,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const err = await api.post('/me/push-subscription', {}).catch((e: unknown) => e);
    expect((err as InstanceType<typeof ApiError>).message).toBe('keys: Required');
    expect((err as InstanceType<typeof ApiError>).code).toBe('validation_error');
  });

  it('error sin code en payload → ApiError code=undefined', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('plain text error', { status: 500 }),
    );
    await expect(api.get('/x')).rejects.toMatchObject({ status: 500, code: undefined });
  });
});

describe('api.post', () => {
  it('agrega Content-Type json + serializa body', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'uuid' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await api.post('/trip-requests', { foo: 'bar' });
    const call = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(call.method).toBe('POST');
    expect(call.body).toBe('{"foo":"bar"}');
    expect(new Headers(call.headers).get('content-type')).toBe('application/json');
  });
});

describe('api.postForm', () => {
  it('manda FormData sin Content-Type json (el browser pone el boundary)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ document_id: 'd1' }), {
        status: 202,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const form = new FormData();
    form.append('file', new File(['%PDF'], 'guia.pdf', { type: 'application/pdf' }));
    await api.postForm('/transport-orders/t1/documents', form);
    const call = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(call.method).toBe('POST');
    expect(call.body).toBe(form);
    expect(new Headers(call.headers).get('content-type')).toBeNull();
  });

  it('503 storage_unavailable → ApiError con code', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'storage_unavailable', code: 'storage_unavailable' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const form = new FormData();
    form.append('file', new File(['x'], 'a.pdf', { type: 'application/pdf' }));
    await expect(api.postForm('/transport-orders/t1/documents', form)).rejects.toMatchObject({
      status: 503,
      code: 'storage_unavailable',
    });
  });
});

describe('api.putForm', () => {
  it('manda FormData por PUT sin Content-Type json', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ instrucciones: {} }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const form = new FormData();
    form.append('nota', 'Andén 4');
    await api.putForm('/viajes/t1/instrucciones-retiro', form);
    const call = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(call.method).toBe('PUT');
    expect(call.body).toBe(form);
    expect(new Headers(call.headers).get('content-type')).toBeNull();
  });
});

describe('api.patch / api.put', () => {
  it('patch con body', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    await api.patch('/me/profile', { full_name: 'Felipe' });
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('PATCH');
  });

  it('patch SIN body no manda Content-Type (regresión 2026-09-14: confirmar-recogida → 500)', async () => {
    // El validador json de Hono parsea el cuerpo si llega Content-Type json;
    // con cuerpo vacío lanza «Malformed JSON» (400) y el onError lo volvía 500.
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    await api.patch('/assignments/a-1/confirmar-recogida');
    const call = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(call.body).toBeUndefined();
    expect(new Headers(call.headers).has('content-type')).toBe(false);
  });

  it('put con body', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    await api.put('/x', { v: 1 });
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('PUT');
  });
});

describe('api.delete', () => {
  it('delete sin body', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await api.delete('/me/push-subscription');
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('DELETE');
  });

  it('delete con body (RFC 7231)', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    await api.delete('/me/push-subscription', { endpoint: 'https://x' });
    expect(fetchSpy.mock.calls[0]?.[1]?.body).toBe('{"endpoint":"https://x"}');
  });

  it('delete con RequestInit (no body) — primer arg detectado como init', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const ctrl = new AbortController();
    await api.delete('/x', { signal: ctrl.signal });
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('DELETE');
    expect(fetchSpy.mock.calls[0]?.[1]?.body).toBeUndefined();
  });
});

describe('ApiError', () => {
  it('mensaje default cuando no se da', () => {
    const e = new ApiError(403, 'forbidden', null);
    expect(e.message).toBe('API error 403 (forbidden)');
  });

  it('mensaje custom', () => {
    const e = new ApiError(500, undefined, null, 'todo mal');
    expect(e.message).toBe('todo mal');
  });

  it('preserva status, code, details', () => {
    const e = new ApiError(404, 'not_found', { detail: 'x' });
    expect(e.status).toBe(404);
    expect(e.code).toBe('not_found');
    expect(e.details).toEqual({ detail: 'x' });
  });
});

describe('403 mfa_requerido (.specs/mfa-admin-plataforma SC12)', () => {
  function respuesta(status: number, body: unknown) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }

  it('lleva al enrolamiento y lanza ApiError con el código', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      respuesta(403, { error: 'mfa_requerido', code: 'mfa_requerido' }),
    );
    const err = await api.get('/admin/plataforma/indicadores').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as InstanceType<typeof ApiError>).code).toBe('mfa_requerido');
    expect(llevarAEnrolamientoMfaMock).toHaveBeenCalledTimes(1);
  });

  it('también en descargas (getBlob)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      respuesta(403, { error: 'mfa_requerido', code: 'mfa_requerido' }),
    );
    await expect(api.getBlob('/admin/archivo')).rejects.toBeInstanceOf(ApiError);
    expect(llevarAEnrolamientoMfaMock).toHaveBeenCalledTimes(1);
  });

  it('otro 403 no navega', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      respuesta(403, { error: 'forbidden_platform_admin' }),
    );
    await expect(api.get('/admin/algo')).rejects.toBeInstanceOf(ApiError);
    expect(llevarAEnrolamientoMfaMock).not.toHaveBeenCalled();
  });
});
