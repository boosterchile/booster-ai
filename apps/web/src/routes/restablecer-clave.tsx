import {
  type PedirCodigoRecuperacionResponse,
  RECUPERAR_CLAVE_VIGENCIA_MINUTOS,
  ensureRutHasDash,
  rutSchema,
} from '@booster-ai/shared-schemas';
import { Button } from '@booster-ai/ui-components';
import { Loader2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ApiError, api } from '../lib/api-client.js';

/**
 * `/restablecer-clave` — la persona que olvidó su clave la recupera sola
 * (ADR-097, `.specs/recuperar-clave-correo`).
 *
 * Dos pasos: pide un código, que llega al correo de su cuenta, y con él elige
 * una clave nueva. Quien no tiene correo en su cuenta llega con un código que
 * le emitió Booster desde el panel (`.specs/restablecer-clave-panel`) y entra
 * directo al segundo paso.
 *
 * Pública por diseño: quien olvidó su clave no tiene sesión. Al terminar no
 * queda con sesión: entra por `/login` con la clave nueva.
 */

const CLASE_CAMPO =
  'rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200';

/** RUT que llega en `?rut=` desde `/login`. La URL es input externo: se valida. */
function rutDeLaUrl(): string {
  const crudo = new URLSearchParams(window.location.search).get('rut');
  if (!crudo) {
    return '';
  }
  const parsed = rutSchema.safeParse(ensureRutHasDash(crudo.replace(/\./g, '').trim()));
  return parsed.success ? parsed.data : '';
}

/** Normaliza y valida el RUT tecleado: el canónico o el mensaje del schema. */
function rutValidado(rut: string): { ok: true; rut: string } | { ok: false; mensaje: string } {
  const parsed = rutSchema.safeParse(ensureRutHasDash(rut.replace(/\./g, '').trim()));
  return parsed.success
    ? { ok: true, rut: parsed.data }
    : { ok: false, mensaje: parsed.error.issues[0]?.message ?? 'RUT inválido' };
}

/**
 * Primer paso: pedir el código. El API responde lo mismo exista o no la
 * cuenta y tenga o no correo; la pantalla tampoco lo dice.
 */
function PedirCodigo({
  rutInicial,
  onSeguir,
}: {
  rutInicial: string;
  onSeguir: (rut: string, pedido: boolean) => void;
}) {
  const [rut, setRut] = useState(rutInicial);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const validado = rutValidado(rut);
    if (!validado.ok) {
      setError(validado.mensaje);
      return;
    }
    setEnviando(true);
    try {
      await api.post<PedirCodigoRecuperacionResponse>('/auth/restablecer-clave/codigo', {
        rut: validado.rut,
      });
      onSeguir(validado.rut, true);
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
    <form
      onSubmit={submit}
      className="flex w-full max-w-md flex-col gap-5 rounded-lg border border-neutral-200 bg-white p-6 shadow-sm"
      noValidate
    >
      <h1 className="font-semibold text-2xl text-neutral-900 tracking-tight">Recupera tu clave</h1>
      <p className="text-neutral-600 text-sm">
        Escribe tu RUT y te enviamos un código al correo de tu cuenta. Con ese código eliges una
        clave nueva.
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

      <Button variant="primary" type="submit" disabled={enviando} className="w-full">
        {enviando ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Enviando…
          </>
        ) : (
          'Enviarme un código'
        )}
      </Button>

      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <Button
          variant="link"
          size="inline"
          type="button"
          className="font-medium text-sm"
          onClick={() => onSeguir(rut, false)}
        >
          Ya tengo un código
        </Button>
        <a href="/login" className="font-medium text-primary-700 hover:underline">
          Volver a iniciar sesión
        </a>
      </div>
    </form>
  );
}

export function RestablecerClaveRoute() {
  const [paso, setPaso] = useState<'pedir' | 'cambiar'>('pedir');
  const [codigoPedido, setCodigoPedido] = useState(false);
  const [rut, setRut] = useState(rutDeLaUrl);
  const [codigo, setCodigo] = useState('');
  const [clave, setClave] = useState('');
  const [repetir, setRepetir] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lista, setLista] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    // La repetición se valida acá y no viaja al backend: un tipeo dejaría a
    // la persona otra vez sin poder entrar.
    if (clave !== repetir) {
      setError('Las claves no coinciden. Revísalas e intenta de nuevo.');
      return;
    }
    if (!/^\d{6}$/.test(clave)) {
      setError('La clave tiene 6 números.');
      return;
    }
    const validado = rutValidado(rut);
    if (!validado.ok) {
      setError(validado.mensaje);
      return;
    }

    setEnviando(true);
    try {
      await api.post<{ ok: boolean }>('/auth/restablecer-clave', {
        rut: validado.rut,
        codigo,
        clave_numerica: clave,
      });
      setLista(true);
    } catch (err) {
      // El backend responde lo mismo para RUT inexistente, código incorrecto
      // y código vencido. La pantalla no inventa un diagnóstico que el
      // backend evita dar.
      setError(
        err instanceof ApiError && err.status === 429
          ? 'Demasiados intentos. Espera 15 minutos e intenta de nuevo.'
          : 'No pudimos cambiar la clave. Revisa tu RUT y el código; si venció, pide otro.',
      );
    } finally {
      setEnviando(false);
    }
  }

  if (lista) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-50 p-4">
        <div className="w-full max-w-md rounded-lg border border-success-200 bg-white p-6 text-center shadow-sm">
          <h1 className="font-semibold text-lg text-neutral-900">Tu clave quedó cambiada</h1>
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

  if (paso === 'pedir') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-50 px-4 py-12">
        <PedirCodigo
          rutInicial={rut}
          onSeguir={(rutTecleado, pedido) => {
            setRut(rutTecleado);
            setCodigoPedido(pedido);
            setError(null);
            setPaso('cambiar');
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 px-4 py-12">
      <form
        onSubmit={submit}
        className="flex w-full max-w-md flex-col gap-5 rounded-lg border border-neutral-200 bg-white p-6 shadow-sm"
        noValidate
      >
        <h1 className="font-semibold text-2xl text-neutral-900 tracking-tight">
          Elige tu clave nueva
        </h1>
        {/* `<output>` es una región viva (role="status"): el lector de pantalla
            anuncia el mensaje al llegar a este paso. */}
        <output aria-live="polite" className="block">
          {codigoPedido && (
            <span className="block rounded-md border border-success-200 bg-success-50 p-3 text-neutral-900 text-sm">
              Si tu RUT tiene una cuenta con correo, te enviamos un código. Vence en{' '}
              {RECUPERAR_CLAVE_VIGENCIA_MINUTOS} minutos.
            </span>
          )}
        </output>
        <p className="text-neutral-600 text-sm">
          Escribe el código que te llegó y elige tu clave. El código sirve una sola vez.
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
          <span className="font-medium text-neutral-700 text-sm">Código para restablecer</span>
          <input
            type="text"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))}
            inputMode="numeric"
            maxLength={6}
            autoComplete="one-time-code"
            className="rounded-md border border-neutral-300 px-3 py-2 text-center font-mono text-lg tracking-[0.3em] focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
            placeholder="000000"
          />
          <span className="text-neutral-500 text-xs">
            Los 6 dígitos que te llegaron por correo, o los que te entregó Booster.
          </span>
        </label>

        <div className="rounded-lg border border-primary-200 bg-primary-50/50 p-4">
          <p className="font-medium text-neutral-900 text-sm">Elige tu clave nueva</p>
          <p className="mt-1 text-neutral-600 text-xs">
            6 dígitos. Solo la conoces tú: ni Booster ni tu empresa pueden verla.
          </p>
          <div className="mt-3 space-y-4">
            <label className="flex flex-col gap-1">
              <span className="font-medium text-neutral-700 text-sm">Clave nueva</span>
              <input
                type="password"
                value={clave}
                onChange={(e) => setClave(e.target.value.replace(/\D/g, ''))}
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
                onChange={(e) => setRepetir(e.target.value.replace(/\D/g, ''))}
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
              Cambiando…
            </>
          ) : (
            'Cambiar mi clave'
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
              setCodigo('');
              setPaso('pedir');
            }}
          >
            Pedir otro código
          </Button>
          <a href="/login" className="font-medium text-primary-700 hover:underline">
            Volver a iniciar sesión
          </a>
        </div>

        <p className="text-neutral-500 text-xs">
          ¿No te llega el correo? Revisa la carpeta de spam. Si tu cuenta no tiene correo,
          escríbenos a soporte@boosterchile.com y te entregamos un código.
        </p>
      </form>
    </div>
  );
}
