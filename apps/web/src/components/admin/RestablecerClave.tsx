import {
  type EmitirRestablecimientoClaveResponse,
  ensureRutHasDash,
  rutSchema,
} from '@booster-ai/shared-schemas';
import { Button } from '@booster-ai/ui-components';
import { Copy, KeyRound, Loader2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ApiError, api } from '../../lib/api-client.js';
import { logger } from '../../lib/logger.js';
import { urlRestablecerClave } from '../../lib/restablecer-clave-url.js';

/**
 * Platform-admin: restablecer la clave de una persona que la olvidó
 * (`.specs/restablecer-clave-panel`).
 *
 * Emite un código de un solo uso. La clave actual de la persona no cambia
 * hasta que ella usa el código en `/restablecer-clave` y elige una nueva: ni
 * Booster ni su empresa llegan a conocerla.
 */

const MENSAJES: Record<string, string> = {
  usuario_no_encontrado: 'No hay una cuenta con ese RUT.',
  cuenta_sin_activar:
    'Esa persona todavía no activa su cuenta. Reemite su código de activación desde la lista de empresas.',
  cuenta_no_activa: 'Esa cuenta no está activa. No se le puede restablecer la clave.',
  cuenta_personal_booster:
    'Esa persona es del personal de Booster; su cuenta se gestiona desde Personal de Booster.',
  forbidden_platform_admin: 'No tienes permiso para hacer esto.',
  forbidden_impersonation_write: 'No puedes cambiar datos mientras impersonas una empresa real.',
};

function mensajeDe(err: unknown): string {
  if (err instanceof ApiError) {
    const conocido = err.code ? MENSAJES[err.code] : undefined;
    if (conocido) {
      return conocido;
    }
    if (err.status === 401) {
      return 'Tu sesión expiró. Vuelve a entrar.';
    }
    if (err.status === 403) {
      return 'No tienes permiso para hacer esto.';
    }
  }
  return 'No pudimos emitir el código. Intenta de nuevo en unos minutos.';
}

function fechaYHora(iso: string): string {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) {
    return iso;
  }
  return fecha.toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' });
}

export function RestablecerClave() {
  const [rut, setRut] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [emitido, setEmitido] = useState<EmitirRestablecimientoClaveResponse | null>(null);
  const [copiado, setCopiado] = useState<'codigo' | 'direccion' | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setEmitido(null);
    setCopiado(null);
    const parsed = rutSchema.safeParse(ensureRutHasDash(rut.replace(/\./g, '').trim()));
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'RUT inválido');
      return;
    }
    setEnviando(true);
    try {
      const res = await api.post<EmitirRestablecimientoClaveResponse>(
        '/admin/usuarios/restablecer-clave',
        { rut: parsed.data },
      );
      setEmitido(res);
    } catch (err) {
      setError(mensajeDe(err));
    } finally {
      setEnviando(false);
    }
  }

  async function copiar(que: 'codigo' | 'direccion', texto: string) {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(que);
    } catch (err) {
      logger.warn({ err }, 'RestablecerClave: no se pudo copiar al portapapeles');
      setError('No pudimos copiar. Selecciona el texto y cópialo a mano.');
    }
  }

  return (
    <section
      className="mt-8 rounded-lg border border-neutral-200 bg-white p-5 shadow-sm"
      aria-labelledby="restablecer-clave-titulo"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 flex-none items-center justify-center rounded-md bg-primary-50 text-primary-700">
          <KeyRound className="h-5 w-5" aria-hidden />
        </div>
        <div>
          <h2 id="restablecer-clave-titulo" className="font-semibold text-neutral-900">
            Restablecer clave
          </h2>
          <p className="mt-1 max-w-2xl text-neutral-600 text-sm">
            Para una persona con la cuenta activa que olvidó su clave. Emite un código de un solo
            uso que vence en 24 horas; con él la persona elige una clave nueva. Su clave actual
            sigue sirviendo hasta que use el código.
          </p>
        </div>
      </div>

      <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-3" noValidate>
        <label className="flex flex-col gap-1">
          <span className="font-medium text-neutral-700 text-sm">RUT de la persona</span>
          <input
            type="text"
            value={rut}
            onChange={(e) => setRut(e.target.value)}
            className="w-56 rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
            placeholder="12.345.678-5"
            autoComplete="off"
            data-testid="restablecer-clave-rut"
          />
        </label>
        <Button
          variant="primary"
          type="submit"
          disabled={enviando}
          data-testid="restablecer-clave-emitir"
        >
          {enviando ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Emitiendo…
            </>
          ) : (
            'Emitir código'
          )}
        </Button>
      </form>

      {error && (
        <p role="alert" className="mt-3 text-danger-700 text-sm">
          {error}
        </p>
      )}

      {emitido && (
        <div
          className="mt-4 rounded-lg border-2 border-amber-300 bg-amber-50 p-4"
          data-testid="restablecer-clave-entrega"
        >
          <div className="font-semibold text-amber-900">
            Código para {emitido.nombre} ({emitido.rut})
          </div>
          <p className="mt-1 text-amber-800 text-sm">
            Este código no se vuelve a mostrar. Entrégale a la persona la dirección, su RUT y el
            código. Con eso elige su propia clave de 6 dígitos.
          </p>
          <p className="mt-1 text-amber-700 text-xs">Vence el {fechaYHora(emitido.expira_en)}.</p>
          <div className="mt-3 flex items-center gap-2">
            <div className="min-w-0 flex-1 select-all break-all rounded-md border border-amber-300 bg-white px-3 py-2 font-mono text-neutral-900 text-sm">
              {urlRestablecerClave()}
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void copiar('direccion', urlRestablecerClave())}
              className="shrink-0"
            >
              <Copy className="h-3 w-3" aria-hidden />
              {copiado === 'direccion' ? 'Copiada ✓' : 'Copiar dirección'}
            </Button>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <div
              className="flex-1 rounded-md border border-amber-300 bg-white px-3 py-2 text-center font-mono text-2xl text-neutral-900 tracking-[0.3em]"
              data-testid="restablecer-clave-codigo"
            >
              {emitido.codigo}
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void copiar('codigo', emitido.codigo)}
              className="shrink-0"
            >
              <Copy className="h-3 w-3" aria-hidden />
              {copiado === 'codigo' ? 'Copiado ✓' : 'Copiar código'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
