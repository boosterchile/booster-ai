import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Auth, TotpSecret } from 'firebase/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FactorEnrolado } from '../../lib/two-factor.js';

/**
 * `.specs/mfa-admin-plataforma` SC10, SC11 y SC17 — sección «Verificación en
 * dos pasos»: un interruptor que, al encenderse, enrola la app TOTP con QR y
 * clave, y al apagarse (tras confirmar) quita el factor; y el aviso cuando el
 * api pidió el segundo factor (`?mfa=requerido`).
 */

const listarFactoresMock = vi.fn((): FactorEnrolado[] => []);
const iniciarEnrolamientoTotpMock = vi.fn();
const completarEnrolamientoTotpMock = vi.fn();
const quitarFactorMock = vi.fn();
const enviarVerificacionCorreoMock = vi.fn();

vi.mock('../../lib/two-factor.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/two-factor.js')>();
  return {
    mensajeDeFalla: real.mensajeDeFalla,
    listarFactores: listarFactoresMock,
    iniciarEnrolamientoTotp: iniciarEnrolamientoTotpMock,
    completarEnrolamientoTotp: completarEnrolamientoTotpMock,
    quitarFactor: quitarFactorMock,
    enviarVerificacionCorreo: enviarVerificacionCorreoMock,
  };
});

vi.mock('../../lib/firebase.js', () => ({
  firebaseAuth: { __test__: true } as unknown as Auth,
}));

const { TwoFactorSection } = await import('./TwoFactorSection.js');

const FAKE_AUTH = { __test__: 'override' } as unknown as Auth;
const SECRETO = { secretKey: 'JBSWY3DPEHPK3PXP' } as unknown as TotpSecret;
const URL_QR = 'otpauth://totp/Booster:ana@boosterchile.com?secret=JBSWY3DPEHPK3PXP&issuer=Booster';
const TOTP: FactorEnrolado = { uid: 'f1', displayName: 'App autenticadora', factorId: 'totp' };
const TOTP_2: FactorEnrolado = { uid: 'f2', displayName: 'Otra app', factorId: 'totp' };
const SMS: FactorEnrolado = { uid: 's1', displayName: null, factorId: 'phone' };

const cerrarSesion = vi.fn(async () => undefined);

function renderSeccion(props: { mfaRequerido?: boolean } = {}) {
  return render(
    <TwoFactorSection authOverride={FAKE_AUTH} onCerrarSesion={cerrarSesion} {...props} />,
  );
}

async function abrirEnrolamiento() {
  iniciarEnrolamientoTotpMock.mockResolvedValueOnce({
    ok: true,
    secreto: SECRETO,
    claveSecreta: 'JBSWY3DPEHPK3PXP',
    urlQr: URL_QR,
  });
  renderSeccion();
  fireEvent.click(interruptor());
  await screen.findByText('JBSWY3DPEHPK3PXP');
}

function interruptor() {
  return screen.getByRole('switch', { name: 'Verificación en dos pasos' });
}

beforeEach(() => {
  vi.clearAllMocks();
  listarFactoresMock.mockReturnValue([]);
});

describe('TwoFactorSection — interruptor (SC17)', () => {
  it('sin factores: interruptor apagado, «Desactivada»; no hay SMS ni botón aparte', () => {
    renderSeccion();
    expect(screen.getByRole('heading', { name: 'Verificación en dos pasos' })).toBeInTheDocument();
    expect(interruptor()).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('Desactivada')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Configurar app autenticadora' })).toBeNull();
    expect(screen.queryByText(/SMS/)).toBeNull();
  });

  it('con factor TOTP: interruptor encendido, «Activada», sin lista ni «Quitar»', () => {
    listarFactoresMock.mockReturnValue([TOTP]);
    renderSeccion();
    expect(interruptor()).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Activada')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Quitar' })).toBeNull();
  });

  it('lee los factores del Auth recibido', () => {
    renderSeccion();
    expect(listarFactoresMock).toHaveBeenCalledWith(FAKE_AUTH);
  });

  it('mientras se configura, el interruptor queda deshabilitado y el foco va al código', async () => {
    await abrirEnrolamiento();
    expect(interruptor()).toBeDisabled();
    expect(screen.getByLabelText('Código de 6 dígitos')).toHaveFocus();
  });

  it('mientras se genera el secreto, el interruptor queda deshabilitado y ocupado', () => {
    iniciarEnrolamientoTotpMock.mockReturnValueOnce(new Promise(() => undefined));
    renderSeccion();
    fireEvent.click(interruptor());
    expect(interruptor()).toBeDisabled();
    expect(interruptor()).toHaveAttribute('aria-busy', 'true');
  });

  it('un factor SMS de antes también cuenta como activada', () => {
    listarFactoresMock.mockReturnValue([SMS]);
    renderSeccion();
    expect(interruptor()).toHaveAttribute('aria-checked', 'true');
  });
});

describe('TwoFactorSection — enrolamiento (SC10)', () => {
  it('muestra el QR y la clave para copiar', async () => {
    await abrirEnrolamiento();
    expect(iniciarEnrolamientoTotpMock).toHaveBeenCalledWith(FAKE_AUTH);
    expect(screen.getByRole('img', { name: /Código QR/ })).toBeInTheDocument();
    expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    expect(screen.getByLabelText('Código de 6 dígitos')).toBeInTheDocument();
  });

  it('copia la clave al portapapeles', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await abrirEnrolamiento();
    fireEvent.click(screen.getByRole('button', { name: 'Copiar clave' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('JBSWY3DPEHPK3PXP'));
    expect(await screen.findByText('Clave copiada.')).toBeInTheDocument();
  });

  it('código que no son 6 dígitos → aviso sin llamar a Firebase', async () => {
    await abrirEnrolamiento();
    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), { target: { value: '12a' } });
    fireEvent.click(screen.getByRole('button', { name: 'Activar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/6 dígitos/);
    expect(completarEnrolamientoTotpMock).not.toHaveBeenCalled();
  });

  it('código correcto → enrola con el secreto, confirma y refresca la lista', async () => {
    completarEnrolamientoTotpMock.mockResolvedValueOnce({ ok: true });
    await abrirEnrolamiento();
    listarFactoresMock.mockReturnValue([TOTP]);
    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Activar' }));
    expect(await screen.findByText(/Listo\. Desde ahora/)).toBeInTheDocument();
    expect(completarEnrolamientoTotpMock).toHaveBeenCalledWith({
      auth: FAKE_AUTH,
      secreto: SECRETO,
      codigo: '123456',
    });
    expect(interruptor()).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByText('JBSWY3DPEHPK3PXP')).toBeNull();
  });

  it('código incorrecto → mensaje y el QR sigue a la vista', async () => {
    completarEnrolamientoTotpMock.mockResolvedValueOnce({ ok: false, motivo: 'codigo_invalido' });
    await abrirEnrolamiento();
    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), {
      target: { value: '000000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Activar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/código no es correcto/);
    expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
  });

  it('cancelar descarta el secreto', async () => {
    await abrirEnrolamiento();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByText('JBSWY3DPEHPK3PXP')).toBeNull();
    expect(interruptor()).toHaveAttribute('aria-checked', 'false');
    expect(interruptor()).toBeEnabled();
  });

  it('correo sin verificar → ofrece enviar el correo de verificación', async () => {
    iniciarEnrolamientoTotpMock.mockResolvedValueOnce({
      ok: false,
      motivo: 'correo_sin_verificar',
    });
    enviarVerificacionCorreoMock.mockResolvedValueOnce({ ok: true });
    renderSeccion();
    fireEvent.click(interruptor());
    expect(await screen.findByRole('alert')).toHaveTextContent(/verifica tu correo/);
    fireEvent.click(screen.getByRole('button', { name: 'Enviar correo de verificación' }));
    expect(await screen.findByText(/Te enviamos el enlace/)).toBeInTheDocument();
    expect(enviarVerificacionCorreoMock).toHaveBeenCalledWith(FAKE_AUTH);
  });

  it('sesión antigua → ofrece cerrar sesión', async () => {
    iniciarEnrolamientoTotpMock.mockResolvedValueOnce({ ok: false, motivo: 'sesion_antigua' });
    renderSeccion();
    fireEvent.click(interruptor());
    expect(await screen.findByRole('alert')).toHaveTextContent(/cierra sesión/);
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    await waitFor(() => expect(cerrarSesion).toHaveBeenCalledTimes(1));
  });
});

describe('TwoFactorSection — apagar (SC17)', () => {
  it('apagar pide confirmar y avisa que habrá que escanear un QR nuevo', () => {
    listarFactoresMock.mockReturnValue([TOTP]);
    renderSeccion();
    fireEvent.click(interruptor());
    expect(screen.getByText(/escanear un código QR nuevo/)).toBeInTheDocument();
    expect(quitarFactorMock).not.toHaveBeenCalled();
    expect(interruptor()).toHaveAttribute('aria-checked', 'true');
  });

  it('la confirmación toma el foco y el interruptor sigue usable', () => {
    listarFactoresMock.mockReturnValue([TOTP]);
    renderSeccion();
    fireEvent.click(interruptor());
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mantener activada' })).toHaveFocus();
    expect(interruptor()).toBeEnabled();
    fireEvent.click(interruptor());
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('«Mantener activada» cierra la confirmación sin quitar nada', () => {
    listarFactoresMock.mockReturnValue([TOTP]);
    renderSeccion();
    fireEvent.click(interruptor());
    fireEvent.click(screen.getByRole('button', { name: 'Mantener activada' }));
    expect(screen.queryByText(/escanear un código QR nuevo/)).toBeNull();
    expect(quitarFactorMock).not.toHaveBeenCalled();
    expect(interruptor()).toBeEnabled();
  });

  it('con dos factores (TOTP y SMS) los quita todos', async () => {
    listarFactoresMock.mockReturnValue([TOTP, SMS]);
    quitarFactorMock.mockResolvedValue({ ok: true });
    renderSeccion();
    fireEvent.click(interruptor());
    listarFactoresMock.mockReturnValue([]);
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }));
    expect(
      await screen.findByText(/Desactivaste la verificación en dos pasos/),
    ).toBeInTheDocument();
    expect(quitarFactorMock).toHaveBeenCalledTimes(2);
    expect(quitarFactorMock).toHaveBeenCalledWith({ auth: FAKE_AUTH, factorUid: 's1' });
  });

  it('falla a medias → dice que quitó una parte y sigue encendido', async () => {
    listarFactoresMock.mockReturnValue([TOTP, TOTP_2]);
    quitarFactorMock
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, motivo: 'desconocido' });
    renderSeccion();
    fireEvent.click(interruptor());
    listarFactoresMock.mockReturnValue([TOTP_2]);
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Quitamos parte/);
    expect(interruptor()).toHaveAttribute('aria-checked', 'true');
  });

  it('«Desactivar» quita el factor, apaga el interruptor y lo confirma', async () => {
    listarFactoresMock.mockReturnValue([TOTP]);
    quitarFactorMock.mockResolvedValueOnce({ ok: true });
    renderSeccion();
    fireEvent.click(interruptor());
    listarFactoresMock.mockReturnValue([]);
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }));
    expect(
      await screen.findByText(/Desactivaste la verificación en dos pasos/),
    ).toBeInTheDocument();
    expect(quitarFactorMock).toHaveBeenCalledWith({ auth: FAKE_AUTH, factorUid: 'f1' });
    expect(interruptor()).toHaveAttribute('aria-checked', 'false');
  });

  it('falla al desactivar → mensaje y el interruptor sigue encendido', async () => {
    listarFactoresMock.mockReturnValue([TOTP]);
    quitarFactorMock.mockResolvedValueOnce({ ok: false, motivo: 'sesion_antigua' });
    renderSeccion();
    fireEvent.click(interruptor());
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/cierra sesión/);
    expect(interruptor()).toHaveAttribute('aria-checked', 'true');
  });
});

describe('TwoFactorSection — el api pidió el segundo factor (SC11)', () => {
  it('sin factor: explica que el panel lo exige', () => {
    renderSeccion({ mfaRequerido: true });
    expect(screen.getByRole('status')).toHaveTextContent(
      /El panel de Booster exige verificación en dos pasos/,
    );
  });

  it('con factor pero sesión sin código: pide salir y volver a entrar', async () => {
    listarFactoresMock.mockReturnValue([TOTP]);
    renderSeccion({ mfaRequerido: true });
    expect(screen.getByRole('status')).toHaveTextContent(/vuelve a entrar con tu correo/);
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    await waitFor(() => expect(cerrarSesion).toHaveBeenCalledTimes(1));
  });

  it('sin el aviso cuando no viene del api', () => {
    renderSeccion();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
