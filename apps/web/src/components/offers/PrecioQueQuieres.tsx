import { useId } from 'react';

/**
 * «Lo que quieres recibir» (ADR-095 §3; `.specs/asignacion-el-generador-elige`,
 * frente 6). En una carga «Pido ofertas» el transportista postula con su
 * precio. Ve el máximo ya convertido a lo que recibe (decisión 5), nunca el
 * precio que paga el generador.
 */
export function PrecioQueQuieres({
  valor,
  onValor,
  topeClp,
  error,
  disabled = false,
}: {
  valor: string;
  onValor: (texto: string) => void;
  /** Lo más que puede pedir. `null` o ausente = el generador no puso tope. */
  topeClp?: number | null | undefined;
  error?: string | null | undefined;
  disabled?: boolean;
}) {
  const id = useId();
  const ayudaId = `${id}-ayuda`;
  const errorId = `${id}-error`;
  return (
    <div data-testid="precio-que-quieres">
      <label htmlFor={id} className="block font-medium text-neutral-900 text-sm">
        Lo que quieres recibir (CLP, sin IVA)
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={valor}
        disabled={disabled}
        onChange={(e) => onValor(e.target.value)}
        aria-describedby={error ? `${ayudaId} ${errorId}` : ayudaId}
        aria-invalid={error ? true : undefined}
        placeholder="Ej.: 350.000"
        className={`mt-1 block min-h-11 w-full max-w-xs rounded-md border px-3 py-2 text-neutral-900 text-sm shadow-xs focus:outline-none focus:ring-2 focus:ring-primary-500 ${
          error ? 'border-danger-500' : 'border-neutral-300'
        }`}
      />
      <p id={ayudaId} className="mt-1 text-neutral-600 text-xs">
        {topeClp != null
          ? `En esta carga puedes pedir hasta $ ${topeClp.toLocaleString('es-CL')}. `
          : 'El generador no fijó un máximo. '}
        Es lo que recibes tú: la comisión de Booster va aparte, en el precio que paga el generador.
      </p>
      {error && (
        <p id={errorId} role="alert" className="mt-1 text-danger-700 text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
