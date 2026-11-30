import type { ReactNode } from 'react';
import type { FaseViaje, TextoFase } from '../../lib/fase-viaje.js';

/**
 * Bloque superior de un viaje (`.specs/viaje-por-fases/` §3.4): lo primero que
 * ve cada usuario, distinto en cada fase. `data-fase` deja que la prueba E2E
 * compruebe la fase sin depender del texto.
 */
export function BloqueFase({
  fase,
  texto,
  children,
}: {
  fase: FaseViaje;
  texto: TextoFase;
  children?: ReactNode;
}) {
  return (
    <section
      data-testid="bloque-fase"
      data-fase={fase}
      aria-label="Fase del viaje"
      className="rounded-2xl bg-primary-800 p-4 text-white"
    >
      <p className="font-semibold text-primary-100 text-xs uppercase tracking-wide">
        {texto.rotulo}
      </p>
      <h2 className="mt-1 font-bold text-2xl tracking-tight">{texto.titulo}</h2>
      {texto.detalle ? (
        <p data-testid="bloque-fase-detalle" className="mt-2 text-primary-50 text-sm">
          {texto.detalle}
        </p>
      ) : null}
      {children ? <div className="mt-4">{children}</div> : null}
    </section>
  );
}
