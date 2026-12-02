import {
  type PedirCodigoActivacionResponse,
  ensureRutHasDash,
  rutSchema,
} from '@booster-ai/shared-schemas';
import { Button } from '@booster-ai/ui-components';
import { useNavigate } from '@tanstack/react-router';
import { signInWithCustomToken } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ApiError, api } from '../lib/api-client.js';
import { firebaseAuth } from '../lib/firebase.js';

/**
 * `/activar` — la persona que Booster o su empresa dio de alta crea SU clave.
 *
 * Llega con un código de un solo uso que le entregó quien la dio de alta. Al
 * terminar queda con una credencial que nadie más conoce: ni Booster, ni quien
 * la dio de alta. Esa es la diferencia con el flujo de conductores actual,
 * donde el PIN que genera el admin queda como contraseña permanente.
 *
 * Pública por diseño: quien entra acá todavía no tiene sesión — la está
 * creando.
 *
 * Frente 4 §4: sigue la maqueta `PublicoActivar` (los tres pasos junto al
 * formulario) y permite pedir un código nuevo a quien no le llegó o se le
 * venció (`POST /auth/activar/codigo-nuevo`). La respuesta es la misma tenga
 * o no el RUT una activación pendiente, y la pantalla dice lo mismo siempre.
 */

interface ActivarResponse {
  ok: boolean;
  activated: boolean;
  custom_token?: string;
}

const CLASE_CAMPO =
  'rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200';

/**
 * RUT que llega en `?rut=` (desde `/login`, cuando la cuenta no está
 * activada). La URL es input externo: se valida antes de precargar el campo.
 */
function rutDeLaUrl(): string {
  const crudo = new URLSearchParams(window.location.search).get('rut');
  if (!crudo) {
    return '';
  }
  const parsed = rutSchema.safeParse(ensureRutHasDash(crudo.replace(/\./g, '').trim()));
  return parsed.success ? parsed.data : '';
}

/**
 * El conductor activa con el PIN que le dio su empresa, en `/login/conductor`.
 * Si en `/login` eligió otro tipo llega acá; el enlace lleva el RUT que ya
 * tecleó, solo si es un RUT válido.
 */
function hrefConductor(rut: string): string {
  const parsed = rutSchema.safeParse(ensureRutHasDash(rut.replace(/\./g, '').trim()));
  return parsed.success
    ? `/login/conductor?rut=${encodeURIComponent(parsed.data)}`
    : '/login/conductor';
}

/** Normaliza y valida el RUT tecleado: el canónico o el mensaje del schema. */
function rutValidado(rut: string): { ok: true; rut: string } | { ok: false; mensaje: string } {
  const parsed = rutSchema.safeParse(ensureRutHasDash(rut));
  return parsed.success
    ? { ok: true, rut: parsed.data }
    : { ok: false, mensaje: parsed.error.issues[0]?.message ?? 'RUT inválido' };
}

const PASOS = [
  { titulo: 'Te llegó un código', detalle: 'Por correo o por WhatsApp, desde Booster.' },
  { titulo: 'Eliges tu clave', detalle: 'Seis dígitos. Solo tú la conoces.' },
  { titulo: 'Entras', detalle: 'Y te mostramos por dónde partir.' },
] as const;

/** Panel de marca con los tres pasos de la activación (maqueta `PublicoActivar`). */
function PasosActivacion() {
  return (
    <section className="flex min-w-0 flex-1 basis-80 flex-col gap-7 bg-primary-800 px-8 py-12 text-white">
      <p className="font-bold text-xl tracking-tight">
        Booster<span className="text-primary-200">.</span>
      </p>
      <h1 className="font-bold text-4xl tracking-tight">Transporta más, impacta menos.</h1>
      <ol className="flex max-w-md flex-col gap-4" aria-label="Cómo activas tu cuenta">
        {PASOS.map((paso, i) => (
          <li key={paso.titulo} className="flex gap-3">
            <span
              aria-hidden
              className="flex h-7 w-7 flex-none items-center justify-center rounded-full border border-primary-200 font-bold"
            >
              {i + 1}
            </span>
            <span className="flex flex-col gap-0.5">
              <span className="font-semibold text-base">{paso.titulo}</span>
              <span className="text-primary-100">{paso.detalle}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * «No me llegó el código: pedir uno nuevo». Pide el RUT y muestra siempre el
 * mismo mensaje: el API no dice si el RUT tiene una activación pendiente, y la
 * pantalla tampoco.
 */
function PedirCodigoNuevo({
  rutInicial,
  onVolver,
}: {
  rutInicial: string;
  onVolver: (rut: string) => void;
}) {
  const [rut, setRut] = useState(rutInicial);
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setEnviado(false);
    const validado = rutValidado(rut);
    if (!validado.ok) {
      setError(validado.mensaje);
      return;
    }
    setEnviando(true);
    try {
      await api.post<PedirCodigoActivacionResponse>('/auth/activar/codigo-nuevo', {
        rut: validado.rut,
      });
      setEnviado(true);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 429
          ? 'Ya pediste varios códigos. Espera una hora e intenta de nuevo.'
          : 'No pudimos pedir el código. Intenta de nuevo en unos minutos.',
      );
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex w-full max-w-md flex-col gap-5">
      <h2 className="font-semibold text-2xl text-neutral-900 tracking-tight">
        Pide un código nuevo
      </h2>
      <p className="text-neutral-600 text-sm">
        Escribe tu RUT. Si tienes una activación pendiente, te mandamos un código nuevo y el
        anterior deja de servir.
      </p>

      <label className="flex flex-col gap-1">
        <span className="font-medium text-neutral-700 text-sm">RUT</span>
        <input
          type="text"
          value={rut}
          onChange={(e) => setRut(e.target.value)}
          className={CLASE_CAMPO}
          placeholder="12.345.678-5"
          autoComplete="username"
        />
      </label>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-danger-200 bg-danger-50 p-3 text-danger-700 text-sm"
        >
          {error}
        </div>
      )}

      {/* `<output>` es una región viva (role="status"): presente desde el
          inicio para que el lector de pantalla anuncie el mensaje. */}
      <output aria-live="polite" className="block">
        {enviado && (
          <span className="block rounded-md border border-success-200 bg-success-50 p-3 text-neutral-900 text-sm">
            Si tu RUT tiene una activación pendiente, te enviamos un código nuevo.
          </span>
        )}
      </output>

      <Button variant="primary" type="submit" disabled={enviando} className="w-full">
        {enviando ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Pidiendo…
          </>
        ) : (
          'Pedir un código nuevo'
        )}
      </Button>

      <Button
        variant="link"
        size="inline"
        type="button"
        className="self-start font-medium text-sm"
        onClick={() => onVolver(rut)}
      >
        Ya tengo el código: activar mi cuenta
      </Button>
    </form>
  );
}

export function ActivarRoute() {
  const navigate = useNavigate();
  const [pidiendoCodigo, setPidiendoCodigo] = useState(false);
  const [rut, setRut] = useState(rutDeLaUrl);
  const [codigo, setCodigo] = useState('');
  const [clave, setClave] = useState('');
  const [repetir, setRepetir] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activadaSinSesion, setActivadaSinSesion] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    // La confirmación se valida acá y no viaja al backend: un tipeo dejaría a
    // la persona sin poder entrar a su propia cuenta.
    if (clave !== repetir) {
      setError('Las claves no coinciden. Revísalas e intenta de nuevo.');
      return;
    }

    const validado = rutValidado(rut);
    if (!validado.ok) {
      setError(validado.mensaje);
      return;
    }

    setEnviando(true);
    try {
      const res = await api.post<ActivarResponse>('/auth/activar', {
        rut: validado.rut,
        codigo,
        clave_numerica: clave,
      });

      if (res.custom_token) {
        await signInWithCustomToken(firebaseAuth, res.custom_token);
        void navigate({ to: '/app' });
        return;
      }
      // Activó pero no llegó la sesión: la cuenta YA es suya, entra por el
      // login normal con la clave que acaba de crear.
      setActivadaSinSesion(true);
    } catch {
      // El backend colapsa a propósito rut-inexistente / código-incorrecto /
      // cuenta-ya-activada / código-vencido en una sola respuesta, para no
      // revelar qué RUTs existen. La UI no inventa un diagnóstico que el
      // backend evita dar.
      setError(
        'No pudimos activar la cuenta. Revisa tu RUT y el código; si venció o no te llegó, pide uno nuevo.',
      );
    } finally {
      setEnviando(false);
    }
  }

  if (activadaSinSesion) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-50 p-4">
        <div className="w-full max-w-md rounded-lg border border-success-200 bg-white p-6 text-center shadow-sm">
          <h1 className="font-semibold text-lg text-neutral-900">Tu cuenta quedó activa</h1>
          <p className="mt-2 text-neutral-600 text-sm">
            Ya puedes entrar con tu RUT y la clave que acabas de crear.
          </p>
          <a
            href="/login"
            className="mt-4 inline-flex items-center justify-center rounded-md bg-primary-600 px-4 py-2 font-medium text-sm text-white hover:bg-primary-700"
          >
            Ir a iniciar sesión
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-wrap bg-neutral-50">
      <PasosActivacion />
      <main className="flex min-w-0 flex-1 basis-80 items-center justify-center px-4 py-12 sm:px-8">
        {pidiendoCodigo ? (
          <PedirCodigoNuevo
            rutInicial={rut}
            onVolver={(rutTecleado) => {
              setRut(rutTecleado);
              setError(null);
              setPidiendoCodigo(false);
            }}
          />
        ) : (
          <form onSubmit={submit} className="flex w-full max-w-md flex-col gap-5">
            <h2 className="font-semibold text-2xl text-neutral-900 tracking-tight">
              Activa tu cuenta
            </h2>
            <p className="text-neutral-600 text-sm">
              Booster o tu empresa te dio de alta y te entregó un código. Úsalo una vez para crear
              tu clave: de ahí en adelante entras con tu RUT y esa clave.
            </p>

            <label className="flex flex-col gap-1">
              <span className="font-medium text-neutral-700 text-sm">RUT</span>
              <input
                type="text"
                value={rut}
                onChange={(e) => setRut(e.target.value)}
                className={CLASE_CAMPO}
                placeholder="12.345.678-5"
                autoComplete="username"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-medium text-neutral-700 text-sm">Código de activación</span>
              <input
                type="text"
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                inputMode="numeric"
                maxLength={6}
                className="rounded-md border border-neutral-300 px-3 py-2 text-center font-mono text-lg tracking-[0.3em] focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
                placeholder="000000"
              />
              <span className="text-neutral-500 text-xs">
                Los 6 dígitos que te dio Booster o tu empresa.
              </span>
            </label>

            <div className="rounded-lg border border-primary-200 bg-primary-50/50 p-4">
              <p className="font-medium text-neutral-900 text-sm">Crea tu clave</p>
              <p className="mt-1 text-neutral-600 text-xs">
                6 dígitos, como la de tu banco. Solo la conoces tú: ni Booster ni tu empresa pueden
                verla.
              </p>
              <div className="mt-3 space-y-4">
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-neutral-700 text-sm">Clave numérica</span>
                  <input
                    type="password"
                    value={clave}
                    onChange={(e) => setClave(e.target.value)}
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="new-password"
                    className={CLASE_CAMPO}
                    placeholder="••••••"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-neutral-700 text-sm">Repite tu clave</span>
                  <input
                    type="password"
                    value={repetir}
                    onChange={(e) => setRepetir(e.target.value)}
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="new-password"
                    className={CLASE_CAMPO}
                    placeholder="••••••"
                  />
                </label>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-danger-200 bg-danger-50 p-3 text-danger-700 text-sm"
              >
                {error}
              </div>
            )}

            <Button variant="primary" type="submit" disabled={enviando} className="w-full">
              {enviando ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Activando…
                </>
              ) : (
                'Activar mi cuenta'
              )}
            </Button>

            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <Button
                variant="link"
                size="inline"
                type="button"
                className="font-medium text-sm"
                onClick={() => {
                  setError(null);
                  setPidiendoCodigo(true);
                }}
              >
                No me llegó el código: pedir uno nuevo
              </Button>
              <a href="/login" className="font-medium text-primary-700 hover:underline">
                Ya tengo cuenta
              </a>
            </div>

            <p className="text-center text-neutral-600 text-sm">
              <a
                href={hrefConductor(rut)}
                className="font-medium text-primary-700 underline"
                data-testid="activar-link-conductor"
              >
                ¿Eres conductor?
              </a>{' '}
              Activa tu cuenta con el PIN que te dio tu empresa.
            </p>
          </form>
        )}
      </main>
    </div>
  );
}
