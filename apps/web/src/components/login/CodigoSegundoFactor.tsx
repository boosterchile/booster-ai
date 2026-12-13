import { Button } from '@booster-ai/ui-components';
import type { MultiFactorResolver } from 'firebase/auth';
import { Loader2, ShieldCheck } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { completarIngresoTotp, mensajeDeFalla } from '../../lib/two-factor.js';

/**
 * `.specs/mfa-admin-plataforma` SC13 — segundo paso del ingreso con correo:
 * la cuenta tiene una app autenticadora y Firebase pide su código de 6 dígitos.
 * Lo usan el login universal (`LoginUniversal`), el login legado (`/login`) y la
 * re-autenticación del perfil (`AuthProvidersSection`).
 */
export interface CodigoSegundoFactorProps {
  resolver: MultiFactorResolver;
  /** Ingreso completo: el llamador navega. */
  onExito: () => void;
  /** Volver al formulario de correo y clave. */
  onCancelar: () => void;
  /** Texto sobre el campo; por defecto, el del ingreso. */
  instruccion?: string;
}

export function CodigoSegundoFactor({
  resolver,
  onExito,
  onCancelar,
  instruccion = 'Ingresa el código de 6 dígitos de tu app autenticadora para terminar de entrar.',
}: CodigoSegundoFactorProps) {
  const [codigo, setCodigo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verificando, setVerificando] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(codigo)) {
      setError('Ingresa los 6 dígitos que muestra tu app.');
      return;
    }
    setVerificando(true);
    const resultado = await completarIngresoTotp({ resolver, codigo });
    setVerificando(false);
    if (resultado.ok) {
      onExito();
      return;
    }
    setError(mensajeDeFalla(resultado.motivo));
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="mt-6 space-y-4"
      data-testid="login-mfa-form"
    >
      <div className="flex items-start gap-3 rounded-md border border-primary-200 bg-primary-50 p-3">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary-700" aria-hidden />
        <p className="text-primary-800 text-sm">{instruccion}</p>
      </div>
      <label className="flex flex-col gap-1">
        <span className="font-medium text-neutral-700 text-sm">Código de verificación</span>
        <input
          type="text"
          autoComplete="one-time-code"
          inputMode="numeric"
          maxLength={6}
          value={codigo}
          onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))}
          className="rounded-md border border-neutral-300 px-3 py-2 text-center font-mono text-lg tracking-widest focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
          placeholder="123456"
          data-testid="login-mfa-codigo"
        />
      </label>

      {error && (
        <div
          className="rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-sm"
          role="alert"
        >
          {error}
        </div>
      )}

      <Button
        variant="primary"
        type="submit"
        disabled={verificando}
        className="w-full"
        data-testid="login-mfa-submit"
      >
        {verificando ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Verificando…
          </>
        ) : (
          'Verificar'
        )}
      </Button>
      <Button
        variant="ghost"
        onClick={onCancelar}
        className="w-full"
        data-testid="login-mfa-volver"
      >
        Volver
      </Button>
    </form>
  );
}
