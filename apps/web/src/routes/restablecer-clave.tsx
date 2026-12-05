import { ensureRutHasDash, rutSchema } from '@booster-ai/shared-schemas';
import { Button } from '@booster-ai/ui-components';
import { Loader2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ApiError, api } from '../lib/api-client.js';

/**
 * `/restablecer-clave` — la persona que olvidó su clave elige una nueva
 * (`.specs/restablecer-clave-panel`).
 *
 * Llega con un código de un solo uso que le entregó Booster. Pública por
 * diseño: quien olvidó su clave no tiene sesión. Al terminar no queda con
 * sesión: entra por `/login` con la clave nueva.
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

export function RestablecerClaveRoute() {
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
    const parsed = rutSchema.safeParse(ensureRutHasDash(rut.replace(/\./g, '').trim()));
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'RUT inválido');
      return;
    }

    setEnviando(true);
    try {
      await api.post<{ ok: boolean }>('/auth/restablecer-clave', {
        rut: parsed.data,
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
          : 'No pudimos cambiar la clave. Revisa tu RUT y el código; si venció, pide uno nuevo a Booster.',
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

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 px-4 py-12">
      <form
        onSubmit={submit}
        className="flex w-full max-w-md flex-col gap-5 rounded-lg border border-neutral-200 bg-white p-6 shadow-sm"
        noValidate
      >
        <h1 className="font-semibold text-2xl text-neutral-900 tracking-tight">
          Restablece tu clave
        </h1>
        <p className="text-neutral-600 text-sm">
          Si olvidaste tu clave, pídele a Booster un código para restablecerla. Con ese código
          eliges una clave nueva aquí. El código sirve una vez y vence en 24 horas.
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
          <span className="text-neutral-500 text-xs">Los 6 dígitos que te entregó Booster.</span>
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

        <a href="/login" className="text-center font-medium text-primary-700 text-sm underline">
          Volver a iniciar sesión
        </a>
      </form>
    </div>
  );
}
