import { Button, PressableArea } from '@booster-ai/ui-components';
import type { Auth, TotpSecret } from 'firebase/auth';
import { Copy, Loader2, LogOut, ShieldCheck, ShieldOff } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { signOutUser } from '../../hooks/use-auth.js';
import { firebaseAuth } from '../../lib/firebase.js';
import { logger } from '../../lib/logger.js';
import {
  type FactorEnrolado,
  type MotivoFalla,
  completarEnrolamientoTotp,
  enviarVerificacionCorreo,
  iniciarEnrolamientoTotp,
  listarFactores,
  mensajeDeFalla,
  quitarFactor,
} from '../../lib/two-factor.js';

/**
 * Sección «Verificación en dos pasos» de «Mi perfil» del panel
 * (`/app/platform-admin/perfil`) y de `/app/perfil`
 * (`.specs/mfa-admin-plataforma`).
 *
 * Un interruptor «Activada / Desactivada» (SC17). Al encenderlo enrola una
 * app autenticadora (TOTP): genera el secreto, muestra el QR y la clave para
 * copiar, pide el primer código y completa el enrolamiento. Desde ahí, el
 * ingreso con correo pide el código de la app. Al apagarlo, tras confirmar,
 * quita los factores enrolados: Firebase no permite pausarlos, así que volver a encenderlo
 * genera una clave nueva y otro QR.
 *
 * El api exige el factor a los admins de plataforma solo con
 * `MFA_ADMIN_PLATAFORMA_OBLIGATORIO` encendido. Cuando una llamada responde
 * 403 `mfa_requerido`, la web trae al admin acá con `?mfa=requerido`
 * (`mfaRequerido`), y la sección explica qué hacer.
 */

interface Enrolamiento {
  secreto: TotpSecret;
  claveSecreta: string;
  urlQr: string;
}

async function cerrarSesionYVolverAEntrar(): Promise<void> {
  await signOutUser();
  window.location.assign('/login?tipo=booster');
}

/** Motivos de falla que se resuelven cerrando sesión y entrando con correo. */
function pideVolverAEntrar(motivo: MotivoFalla): boolean {
  return motivo === 'sesion_antigua' || motivo === 'primer_factor_no_soportado';
}

export function TwoFactorSection({
  authOverride,
  mfaRequerido = false,
  onCerrarSesion = cerrarSesionYVolverAEntrar,
}: {
  /** Override Auth para tests (default: firebaseAuth singleton). */
  authOverride?: Auth;
  /** El api respondió 403 `mfa_requerido` y la web trajo al usuario acá. */
  mfaRequerido?: boolean;
  /** Override para tests: cierra la sesión y lleva al login con correo. */
  onCerrarSesion?: () => Promise<void>;
}) {
  const auth = authOverride ?? firebaseAuth;
  const [factores, setFactores] = useState<FactorEnrolado[]>([]);
  const [enrolamiento, setEnrolamiento] = useState<Enrolamiento | null>(null);
  const [codigo, setCodigo] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [quitando, setQuitando] = useState(false);
  const [confirmandoApagar, setConfirmandoApagar] = useState(false);
  const [falla, setFalla] = useState<{ motivo: MotivoFalla; texto: string } | null>(null);
  const [exito, setExito] = useState<string | null>(null);
  const [claveCopiada, setClaveCopiada] = useState(false);

  useEffect(() => {
    setFactores(listarFactores(auth));
  }, [auth]);

  // Cualquier factor enrolado (TOTP, o un SMS de la sección anterior) hace que
  // Firebase pida un segundo factor al entrar: el interruptor está encendido.
  const activada = factores.length > 0;
  const mantenerRef = useRef<HTMLButtonElement>(null);
  const codigoRef = useRef<HTMLInputElement>(null);

  // Al abrir la confirmación o el QR, el foco va ahí para que teclado y lector
  // de pantalla sigan el paso siguiente.
  useEffect(() => {
    if (confirmandoApagar) {
      mantenerRef.current?.focus();
    }
  }, [confirmandoApagar]);
  useEffect(() => {
    if (enrolamiento) {
      codigoRef.current?.focus();
    }
  }, [enrolamiento]);

  function mostrarFalla(motivo: MotivoFalla, texto = mensajeDeFalla(motivo)) {
    setExito(null);
    setFalla({ motivo, texto });
  }

  async function handleIniciar() {
    setFalla(null);
    setExito(null);
    setOcupado(true);
    try {
      const r = await iniciarEnrolamientoTotp(auth);
      if (r.ok) {
        setEnrolamiento({ secreto: r.secreto, claveSecreta: r.claveSecreta, urlQr: r.urlQr });
        setCodigo('');
        setClaveCopiada(false);
      } else {
        mostrarFalla(r.motivo);
      }
    } finally {
      setOcupado(false);
    }
  }

  async function handleActivar(e: FormEvent) {
    e.preventDefault();
    if (!enrolamiento) {
      return;
    }
    setFalla(null);
    setExito(null);
    if (!/^\d{6}$/.test(codigo)) {
      mostrarFalla('codigo_invalido', 'Ingresa los 6 dígitos que muestra tu app.');
      return;
    }
    setOcupado(true);
    try {
      const r = await completarEnrolamientoTotp({ auth, secreto: enrolamiento.secreto, codigo });
      if (r.ok) {
        setEnrolamiento(null);
        setCodigo('');
        setFactores(listarFactores(auth));
        setExito(
          'Listo. Desde ahora, al entrar con tu correo y tu clave te pediremos el código de tu app.',
        );
      } else {
        mostrarFalla(r.motivo);
      }
    } finally {
      setOcupado(false);
    }
  }

  function handleCancelar() {
    setEnrolamiento(null);
    setCodigo('');
    setFalla(null);
  }

  async function handleCopiar() {
    if (!enrolamiento) {
      return;
    }
    try {
      await navigator.clipboard.writeText(enrolamiento.claveSecreta);
      setClaveCopiada(true);
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'no se pudo copiar la clave TOTP',
      );
      mostrarFalla('desconocido', 'No pudimos copiar la clave. Selecciónala y cópiala a mano.');
    }
  }

  function handleInterruptor() {
    if (activada) {
      setFalla(null);
      setExito(null);
      setConfirmandoApagar((abierta) => !abierta);
      return;
    }
    void handleIniciar();
  }

  async function handleDesactivar() {
    setFalla(null);
    setExito(null);
    setQuitando(true);
    try {
      let quitados = 0;
      for (const f of factores) {
        const r = await quitarFactor({ auth, factorUid: f.uid });
        if (!r.ok) {
          // Si Firebase cerró la sesión, listarFactores devolvería [] aunque el
          // factor siga: se mantiene lo que había y el aviso pide volver a entrar.
          if (auth.currentUser) {
            setFactores(listarFactores(auth));
          }
          setConfirmandoApagar(false);
          mostrarFalla(
            r.motivo,
            quitados > 0
              ? `Quitamos parte de la verificación en dos pasos. ${mensajeDeFalla(r.motivo)}`
              : mensajeDeFalla(r.motivo),
          );
          return;
        }
        quitados += 1;
      }
      setFactores(listarFactores(auth));
      setConfirmandoApagar(false);
      setExito(
        'Desactivaste la verificación en dos pasos. Puedes borrar Booster de tu app autenticadora.',
      );
    } finally {
      setQuitando(false);
    }
  }

  async function handleCerrarSesion() {
    try {
      await onCerrarSesion();
    } catch (err) {
      logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        'no se pudo cerrar la sesión desde la verificación en dos pasos',
      );
      mostrarFalla('desconocido');
    }
  }

  async function handleVerificarCorreo() {
    setOcupado(true);
    try {
      const r = await enviarVerificacionCorreo(auth);
      if (r.ok) {
        setFalla(null);
        setExito(
          'Te enviamos el enlace de verificación a tu correo. Ábrelo y vuelve a activar la verificación en dos pasos.',
        );
      } else {
        mostrarFalla(r.motivo);
      }
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section
      id="seguridad"
      className="mt-8 rounded-lg border border-neutral-200 bg-white p-6 shadow-sm"
    >
      <header className="flex items-center gap-2">
        <ShieldCheck className="h-5 w-5 text-neutral-700" aria-hidden />
        <h2 className="font-semibold text-lg text-neutral-900">Verificación en dos pasos</h2>
      </header>
      <p className="mt-2 text-neutral-600 text-sm">
        Al entrar con tu correo y tu clave te pedimos además un código de una app autenticadora
        (Google Authenticator, Microsoft Authenticator, 1Password u otra). Así nadie entra a tu
        cuenta solo con tu clave.
      </p>

      {mfaRequerido && (
        // biome-ignore lint/a11y/useSemanticElements: <output> solo admite contenido de frase y el aviso lleva párrafos y un botón.
        <div
          role="status"
          className="mt-4 rounded border border-amber-300 bg-amber-50 p-3 text-amber-900 text-sm"
        >
          {activada ? (
            <>
              <p>
                Ya tienes una app autenticadora configurada, pero esta sesión no usó el código.
                Cierra sesión y vuelve a entrar con tu correo, tu clave y el código de la app.
              </p>
              <Button variant="secondary" size="sm" className="mt-2" onClick={handleCerrarSesion}>
                <LogOut className="h-3 w-3" aria-hidden />
                Cerrar sesión
              </Button>
            </>
          ) : (
            <p>
              El panel de Booster exige verificación en dos pasos. Actívala con tu app autenticadora
              para continuar; después cierra sesión y vuelve a entrar con tu correo.
            </p>
          )}
        </div>
      )}

      <div className="mt-4 flex items-center gap-3">
        <PressableArea
          role="switch"
          aria-checked={activada}
          aria-label="Verificación en dos pasos"
          onClick={handleInterruptor}
          disabled={ocupado || quitando || enrolamiento !== null}
          aria-busy={ocupado || quitando}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
            activada ? 'bg-green-600' : 'bg-neutral-300'
          }`}
        >
          <span
            aria-hidden
            className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
              activada ? 'translate-x-5' : 'translate-x-0.5'
            }`}
          />
        </PressableArea>
        <span className="text-neutral-800 text-sm">{activada ? 'Activada' : 'Desactivada'}</span>
        {(ocupado || quitando) && !enrolamiento && (
          <Loader2 className="h-4 w-4 animate-spin text-neutral-500" aria-hidden />
        )}
      </div>

      {confirmandoApagar && (
        <div
          role="alertdialog"
          aria-label="Desactivar la verificación en dos pasos"
          aria-describedby="dos-pasos-aviso-apagar"
          className="mt-4 rounded border border-amber-300 bg-amber-50 p-3 text-amber-900 text-sm"
        >
          <p id="dos-pasos-aviso-apagar">
            Si la desactivas, dejaremos de pedirte el código al entrar y la cuenta de Booster en tu
            app autenticadora dejará de servir. Para volver a activarla tendrás que escanear un
            código QR nuevo.
          </p>
          <div className="mt-2 flex gap-2">
            <Button variant="danger" size="sm" onClick={handleDesactivar} disabled={quitando}>
              {quitando ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              ) : (
                <ShieldOff className="h-3 w-3" aria-hidden />
              )}
              Desactivar
            </Button>
            <Button
              ref={mantenerRef}
              variant="secondary"
              size="sm"
              onClick={() => setConfirmandoApagar(false)}
              disabled={quitando}
            >
              Mantener activada
            </Button>
          </div>
        </div>
      )}

      {enrolamiento && (
        <form onSubmit={handleActivar} noValidate className="mt-6 border-neutral-200 border-t pt-4">
          <p className="text-neutral-700 text-sm">
            1. Abre tu app autenticadora y escanea este código QR.
          </p>
          <div className="mt-3 inline-block rounded border border-neutral-200 bg-white p-3">
            <QRCodeSVG
              value={enrolamiento.urlQr}
              size={176}
              role="img"
              aria-label="Código QR para agregar Booster a tu app autenticadora"
            />
          </div>
          <p className="mt-3 text-neutral-700 text-sm">
            ¿No puedes escanearlo? Escribe esta clave en la app:
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <code className="rounded bg-neutral-100 px-2 py-1 font-mono text-neutral-900 text-sm tracking-wider">
              {enrolamiento.claveSecreta}
            </code>
            <Button variant="secondary" size="sm" onClick={handleCopiar}>
              <Copy className="h-3 w-3" aria-hidden />
              Copiar clave
            </Button>
            {claveCopiada && <span className="text-green-700 text-xs">Clave copiada.</span>}
          </div>

          <label htmlFor="totp-codigo" className="mt-4 block text-neutral-700 text-sm">
            2. Ingresa el código que muestra la app.
          </label>
          <input
            id="totp-codigo"
            ref={codigoRef}
            aria-label="Código de 6 dígitos"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.trim())}
            placeholder="123456"
            className="mt-1 block w-40 rounded border border-neutral-300 px-3 py-2 text-center font-mono text-lg tracking-widest focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
          />
          <div className="mt-3 flex gap-2">
            <Button variant="primary" type="submit" disabled={ocupado}>
              {ocupado && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Activar
            </Button>
            <Button variant="secondary" onClick={handleCancelar} disabled={ocupado}>
              Cancelar
            </Button>
          </div>
        </form>
      )}

      {falla && (
        <div
          role="alert"
          className="mt-4 rounded border border-red-300 bg-red-50 p-3 text-red-800 text-sm"
        >
          <p>{falla.texto}</p>
          {falla.motivo === 'correo_sin_verificar' && (
            <Button
              variant="secondary"
              size="sm"
              className="mt-2"
              onClick={handleVerificarCorreo}
              disabled={ocupado}
            >
              Enviar correo de verificación
            </Button>
          )}
          {pideVolverAEntrar(falla.motivo) && (
            <Button variant="secondary" size="sm" className="mt-2" onClick={handleCerrarSesion}>
              <LogOut className="h-3 w-3" aria-hidden />
              Cerrar sesión
            </Button>
          )}
        </div>
      )}
      {exito && (
        <output className="mt-4 block rounded border border-green-300 bg-green-50 p-3 text-green-800 text-sm">
          {exito}
        </output>
      )}
    </section>
  );
}
