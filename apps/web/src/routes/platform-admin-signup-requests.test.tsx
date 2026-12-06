import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../lib/api-client.js';

/**
 * Tests del route `/app/platform-admin/signup-requests` — W1.4 (hito-2-corfo-mes-8,
 * desviación 8): cierra el eslabón faltante del alta gateada por admin. Mientras el
 * email real (Fase 2) no exista, el admin es el único canal de entrega del token de
 * onboarding — este test cubre que el link aparece copiable tras un approve exitoso,
 * que sobrevive el refetch de la lista (que ya no incluye la solicitud aprobada,
 * porque GET solo devuelve pendientes), y el fallback de clipboard.
 *
 * Patrón de mocks (consistente con platform-admin-observability.test.tsx):
 *   - `ProtectedRoute` bypass (meRequirement="skip" → children(unmanaged)).
 *   - `Link` de tanstack-router → `<a>`.
 *   - `api.get`/`api.post` espiados directamente sobre el objeto `api` (no
 *     requiere `vi.mock('../lib/api-client.js')`, igual que observability).
 */

vi.mock('../components/ProtectedRoute.js', () => ({
  ProtectedRoute: ({ children }: { children: (ctx: { kind: 'unmanaged' }) => ReactNode }) => (
    <>{children({ kind: 'unmanaged' })}</>
  ),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...rest }: { children: ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

const { PlatformAdminSignupRequestsRoute } = await import('./platform-admin-signup-requests.js');

const PENDING_REQUEST = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'nuevo@cliente.cl',
  nombre_completo: 'Nuevo Cliente',
  estado: 'pendiente_aprobacion' as const,
  solicitado_en: '2026-07-01T10:00:00Z',
};

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PlatformAdminSignupRequestsRoute — W1.4 onboarding_link', () => {
  it('approve con onboarding_link en la respuesta → muestra el panel copiable + aviso', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [PENDING_REQUEST] });
    vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'approved',
      firebase_uid: 'fb-uid',
      user_id: null,
      onboarding_link: 'https://app.boosterchile.com/onboarding-admin?token=abc.def',
      onboarding_link_expires_at: '2026-07-08T10:00:00Z',
    });
    stubClipboard(vi.fn(async () => undefined));

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByText(PENDING_REQUEST.email));

    fireEvent.click(screen.getByRole('button', { name: /Aprobar/ }));

    await waitFor(() =>
      expect(screen.getByTestId('enlace-no-enviado')).toHaveTextContent(
        'No pudimos enviar el correo. Copia el enlace y entrégaselo',
      ),
    );
    expect(
      screen.getByText('https://app.boosterchile.com/onboarding-admin?token=abc.def'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copiar enlace/ })).toBeInTheDocument();
  });

  it('T2.0 — muestra también el link de ACCESO cuando el approve lo devuelve', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [PENDING_REQUEST] });
    vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'approved',
      firebase_uid: 'fb-uid',
      user_id: null,
      onboarding_link: 'https://app.boosterchile.com/onboarding-admin?token=abc.def',
      onboarding_link_expires_at: '2026-07-08T10:00:00Z',
      access_link: 'https://app.boosterchile.com/__/auth/action?mode=resetPassword&oobCode=xyz',
    });
    stubClipboard(vi.fn(async () => undefined));

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByText(PENDING_REQUEST.email));

    fireEvent.click(screen.getByRole('button', { name: /Aprobar/ }));

    // Los dos links. El de acceso es opcional: el alta con el enlace de
    // onboarding no pide sesión ni correo verificado (alta-cliente-autocontenida §8).
    await waitFor(() =>
      expect(
        screen.getByText('https://app.boosterchile.com/onboarding-admin?token=abc.def'),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByText(
        'https://app.boosterchile.com/__/auth/action?mode=resetPassword&oobCode=xyz',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copiar enlace de acceso/ })).toBeInTheDocument();
    // panel-solicitudes-textos-alta criterio 1
    expect(screen.getByText('Enlace para definir contraseña (opcional)')).toBeInTheDocument();
    expect(screen.getByText(/No hace falta para el alta/)).toBeInTheDocument();
    expect(screen.queryByText(/Paso 1/)).toBeNull();
    expect(screen.queryByText(/Envíale primero/)).toBeNull();
  });

  it('T2.0 — approve sin access_link (Firebase falló) → el panel sigue mostrando el de alta', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [PENDING_REQUEST] });
    vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'approved',
      firebase_uid: 'fb-uid',
      user_id: null,
      onboarding_link: 'https://app.boosterchile.com/onboarding-admin?token=abc.def',
      onboarding_link_expires_at: '2026-07-08T10:00:00Z',
    });
    stubClipboard(vi.fn(async () => undefined));

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByText(PENDING_REQUEST.email));

    fireEvent.click(screen.getByRole('button', { name: /Aprobar/ }));

    await waitFor(() =>
      expect(
        screen.getByText('https://app.boosterchile.com/onboarding-admin?token=abc.def'),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: /Copiar enlace de acceso/ })).toBeNull();
  });

  it('click en "Copiar enlace" llama a clipboard.writeText y da feedback de copiado', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [PENDING_REQUEST] });
    vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'approved',
      firebase_uid: 'fb-uid',
      user_id: null,
      onboarding_link: 'https://app.boosterchile.com/onboarding-admin?token=abc.def',
      onboarding_link_expires_at: '2026-07-08T10:00:00Z',
    });
    const writeText = vi.fn(async () => undefined);
    stubClipboard(writeText);

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByText(PENDING_REQUEST.email));
    fireEvent.click(screen.getByRole('button', { name: /Aprobar/ }));
    await waitFor(() => screen.getByRole('button', { name: /Copiar enlace/ }));

    fireEvent.click(screen.getByRole('button', { name: /Copiar enlace/ }));

    expect(writeText).toHaveBeenCalledWith(
      'https://app.boosterchile.com/onboarding-admin?token=abc.def',
    );
    await waitFor(() => expect(screen.getByText(/Copiado/)).toBeInTheDocument());
  });

  it('el feedback "Copiado ✓" vuelve a "Copiar enlace" después de 2.5s', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [PENDING_REQUEST] });
    vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'approved',
      firebase_uid: 'fb-uid',
      user_id: null,
      onboarding_link: 'https://app.boosterchile.com/onboarding-admin?token=abc.def',
      onboarding_link_expires_at: '2026-07-08T10:00:00Z',
    });
    stubClipboard(vi.fn(async () => undefined));

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByText(PENDING_REQUEST.email));
    fireEvent.click(screen.getByRole('button', { name: /Aprobar/ }));
    await waitFor(() => screen.getByRole('button', { name: /Copiar enlace/ }));

    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.click(screen.getByRole('button', { name: /Copiar enlace/ }));
      await vi.waitFor(() => expect(screen.getByText(/Copiado/)).toBeInTheDocument());
      vi.advanceTimersByTime(2500);
      await vi.waitFor(() =>
        expect(screen.getByRole('button', { name: /^Copiar enlace$/ })).toBeInTheDocument(),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('botón "Ocultar" quita el panel del link de onboarding', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [PENDING_REQUEST] });
    vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'approved',
      firebase_uid: 'fb-uid',
      user_id: null,
      onboarding_link: 'https://app.boosterchile.com/onboarding-admin?token=abc.def',
      onboarding_link_expires_at: '2026-07-08T10:00:00Z',
    });
    stubClipboard(vi.fn(async () => undefined));

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByText(PENDING_REQUEST.email));
    fireEvent.click(screen.getByRole('button', { name: /Aprobar/ }));
    await waitFor(() => screen.getByRole('button', { name: 'Ocultar' }));

    fireEvent.click(screen.getByRole('button', { name: 'Ocultar' }));

    expect(
      screen.queryByText('https://app.boosterchile.com/onboarding-admin?token=abc.def'),
    ).not.toBeInTheDocument();
  });

  it('si clipboard.writeText falla, muestra un input readonly seleccionable con el link', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [PENDING_REQUEST] });
    vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'approved',
      firebase_uid: 'fb-uid',
      user_id: null,
      onboarding_link: 'https://app.boosterchile.com/onboarding-admin?token=abc.def',
      onboarding_link_expires_at: '2026-07-08T10:00:00Z',
    });
    stubClipboard(
      vi.fn(async () => {
        throw new Error('clipboard denied');
      }),
    );

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByText(PENDING_REQUEST.email));
    fireEvent.click(screen.getByRole('button', { name: /Aprobar/ }));
    await waitFor(() => screen.getByRole('button', { name: /Copiar enlace/ }));

    fireEvent.click(screen.getByRole('button', { name: /Copiar enlace/ }));

    const selectSpy = vi.spyOn(HTMLInputElement.prototype, 'select');
    await waitFor(() => {
      const input = screen.getByDisplayValue(
        'https://app.boosterchile.com/onboarding-admin?token=abc.def',
      ) as HTMLInputElement;
      expect(input).toHaveAttribute('readonly');
      fireEvent.focus(input);
      expect(selectSpy).toHaveBeenCalled();
    });
  });

  it('approve SIN onboarding_link en la respuesta (flag OFF) → sin panel nuevo', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [PENDING_REQUEST] });
    vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'approved',
      firebase_uid: 'fb-uid',
      user_id: 'user-uuid',
    });

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByText(PENDING_REQUEST.email));
    fireEvent.click(screen.getByRole('button', { name: /Aprobar/ }));

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Copiar enlace/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/no se volverá a mostrar/)).not.toBeInTheDocument();
  });

  it('dos "Ocultar" en el mismo batch (doble click) no rompen — dismiss es idempotente', async () => {
    // Cubre la rama defensiva de `dismissOnboardingLink`: si el id ya no está
    // en `onboardingLinks` (dismiss duplicado dentro del mismo batch de
    // React, p.ej. doble click antes del re-render), el updater retorna
    // `prev` sin modificar en vez de fallar.
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [PENDING_REQUEST] });
    vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'approved',
      firebase_uid: 'fb-uid',
      user_id: null,
      onboarding_link: 'https://app.boosterchile.com/onboarding-admin?token=abc.def',
      onboarding_link_expires_at: '2026-07-08T10:00:00Z',
    });
    stubClipboard(vi.fn(async () => undefined));

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByText(PENDING_REQUEST.email));
    fireEvent.click(screen.getByRole('button', { name: /Aprobar/ }));
    await waitFor(() => screen.getByRole('button', { name: 'Ocultar' }));

    const ocultarButton = screen.getByRole('button', { name: 'Ocultar' });
    // Ambos clicks dentro del mismo `act()` → React aplica los dos updaters
    // de `setOnboardingLinks` en el mismo batch antes de re-renderizar: el
    // segundo ve el estado ya sin el id (rama `!(id in prev)`).
    act(() => {
      fireEvent.click(ocultarButton);
      fireEvent.click(ocultarButton);
    });

    expect(
      screen.queryByText('https://app.boosterchile.com/onboarding-admin?token=abc.def'),
    ).not.toBeInTheDocument();
  });

  it('el link sigue visible tras el refetch de la lista (que ya no incluye la solicitud aprobada)', async () => {
    const getSpy = vi
      .spyOn(api, 'get')
      // Primer fetch (mount): la solicitud pendiente.
      .mockResolvedValueOnce({ signup_requests: [PENDING_REQUEST] })
      // Refetch post-approve: la lista de pendientes ya no la incluye.
      .mockResolvedValueOnce({ signup_requests: [] });
    vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'approved',
      firebase_uid: 'fb-uid',
      user_id: null,
      onboarding_link: 'https://app.boosterchile.com/onboarding-admin?token=abc.def',
      onboarding_link_expires_at: '2026-07-08T10:00:00Z',
    });
    stubClipboard(vi.fn(async () => undefined));

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByText(PENDING_REQUEST.email));
    fireEvent.click(screen.getByRole('button', { name: /Aprobar/ }));

    await waitFor(() => expect(getSpy).toHaveBeenCalledTimes(2));
    // La solicitud ya no está en la lista de pendientes...
    expect(screen.getByText(/Sin solicitudes pendientes/)).toBeInTheDocument();
    // ...pero el link copiable sigue visible (estado separado, keyed por id).
    expect(
      screen.getByText('https://app.boosterchile.com/onboarding-admin?token=abc.def'),
    ).toBeInTheDocument();
  });
});

describe('PlatformAdminSignupRequestsRoute — datos de la solicitud (frente 4 §1)', () => {
  it('muestra empresa, qué hace y teléfono; guion para una solicitud anterior sin ellos', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      signup_requests: [
        {
          ...PENDING_REQUEST,
          tipo_solicitante: 'transporta_carga',
          empresa: 'Transportes del Sur',
          telefono: '+56912345678',
        },
        {
          ...PENDING_REQUEST,
          id: '33333333-3333-4333-8333-333333333333',
          email: 'anterior@cliente.cl',
          tipo_solicitante: null,
          empresa: null,
          telefono: null,
        },
      ],
    });
    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByText('Transportes del Sur'));
    expect(screen.getByText('Transporta carga')).toBeInTheDocument();
    expect(screen.getByText('+56912345678')).toBeInTheDocument();
    const filaAnterior = screen.getByText('anterior@cliente.cl').closest('tr');
    expect(filaAnterior?.textContent).toContain('—');
  });
});

describe('PlatformAdminSignupRequestsRoute — enlace enviado por correo (frente 4 §3)', () => {
  it('con enlace_enviado dice a qué correo se envió y deja el enlace de respaldo', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [PENDING_REQUEST] });
    vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'approved',
      firebase_uid: 'fb-uid',
      user_id: null,
      onboarding_link: 'https://app.boosterchile.com/onboarding-admin?token=abc.def',
      onboarding_link_expires_at: '2026-07-08T10:00:00Z',
      enlace_enviado: true,
    });

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByText(PENDING_REQUEST.email));
    fireEvent.click(screen.getByRole('button', { name: /Aprobar/ }));

    await waitFor(() =>
      expect(screen.getByTestId('enlace-enviado')).toHaveTextContent(
        `Le enviamos el enlace a ${PENDING_REQUEST.email}.`,
      ),
    );
    expect(screen.queryByTestId('enlace-no-enviado')).not.toBeInTheDocument();
    expect(
      screen.getByText('https://app.boosterchile.com/onboarding-admin?token=abc.def'),
    ).toBeInTheDocument();
  });

  it('el alta por exención con enlace_enviado también lo dice', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [] });
    vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'issued',
      firebase_uid: 'fb-uid',
      solicitud_id: '22222222-2222-4222-8222-222222222222',
      onboarding_link: 'https://app.boosterchile.com/onboarding-admin?token=exencion',
      onboarding_link_expires_at: '2026-10-01T00:00:00.000Z',
      enlace_enviado: true,
    });

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByRole('button', { name: /Emitir enlace de alta/ }));
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Exenta Pérez' } });
    fireEvent.change(screen.getByLabelText('Correo'), { target: { value: 'exenta@cliente.cl' } });
    fireEvent.click(screen.getByRole('button', { name: /Emitir enlace de alta/ }));

    await waitFor(() =>
      expect(screen.getByTestId('enlace-enviado')).toHaveTextContent(
        'Le enviamos el enlace a exenta@cliente.cl.',
      ),
    );
  });
});

describe('PlatformAdminSignupRequestsRoute — alta por exención', () => {
  it('dice que la empresa queda activa al completar el alta (frente 4 §6)', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [] });

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByRole('button', { name: /Emitir enlace de alta/ }));

    expect(screen.getByText(/La empresa queda activa al completar el alta\./)).toBeInTheDocument();
    expect(screen.queryByText(/pendiente de verificación/)).toBeNull();
  });

  it('emite el enlace y lo muestra copiable', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [] });
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      ok: true,
      outcome: 'issued',
      firebase_uid: 'fb-uid',
      solicitud_id: 'sol-1',
      onboarding_link: 'https://app.boosterchile.com/onboarding-admin?token=exencion',
      onboarding_link_expires_at: '2026-10-01T00:00:00.000Z',
    });
    stubClipboard(vi.fn(async () => undefined));

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByRole('button', { name: /Emitir enlace de alta/ }));

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Ana Pérez' } });
    fireEvent.change(screen.getByLabelText('Correo'), { target: { value: 'ana@cliente.cl' } });
    fireEvent.click(screen.getByRole('button', { name: /Emitir enlace de alta/ }));

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/admin/signup-requests/exencion', {
        email: 'ana@cliente.cl',
        nombreCompleto: 'Ana Pérez',
        admision: 'exencion_admin',
      }),
    );
    expect(
      screen.getByText('https://app.boosterchile.com/onboarding-admin?token=exencion'),
    ).toBeInTheDocument();
  });

  it('solicitud pendiente → muestra el mensaje para aprobarla en la lista', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ signup_requests: [] });
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(409, 'solicitud_pendiente', null));

    render(<PlatformAdminSignupRequestsRoute />);
    await waitFor(() => screen.getByRole('button', { name: /Emitir enlace de alta/ }));

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Ana Pérez' } });
    fireEvent.change(screen.getByLabelText('Correo'), { target: { value: 'ana@cliente.cl' } });
    fireEvent.click(screen.getByRole('button', { name: /Emitir enlace de alta/ }));

    await waitFor(() => expect(screen.getByText(/Apruébala en la lista/)).toBeInTheDocument());
  });
});
