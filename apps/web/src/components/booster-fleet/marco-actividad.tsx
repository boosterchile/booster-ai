import { VENTANA_ACTIVIDAD_DIAS } from '@booster-ai/shared-schemas';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** Bloque de la actividad de los últimos 7 días: título, contenido y nota. */
export function MarcoActividad({
  id,
  titulo,
  icono: Icono,
  nota,
  children,
}: {
  id: string;
  titulo: string;
  icono: LucideIcon;
  nota: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      data-testid={id}
      className="overflow-hidden rounded-lg border border-neutral-200 bg-neutral-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <h2 id={id} className="flex items-center gap-2 font-semibold text-neutral-900">
          <Icono className="h-4 w-4" aria-hidden /> {titulo}
        </h2>
        <p className="text-neutral-600 text-xs">últimos {VENTANA_ACTIVIDAD_DIAS} días</p>
      </div>
      {children}
      <p className="border-neutral-200 border-t px-4 py-3 text-neutral-600 text-xs leading-relaxed">
        {nota}
      </p>
    </section>
  );
}

export function SinLeer({ que }: { que: string }) {
  return (
    <p className="border-neutral-200 border-t px-4 py-3 text-neutral-600 text-sm">
      No se pudo leer {que}. Recarga la página para intentarlo de nuevo.
    </p>
  );
}

/** Una fila nombre–valor, dentro de un `dl`. */
export function FilaDato({ nombre, valor }: { nombre: string; valor: string }) {
  return (
    <div className="flex justify-between gap-3 border-neutral-200 border-t px-4 py-2.5 text-sm">
      <dt className="text-neutral-600">{nombre}</dt>
      <dd className="font-medium text-neutral-900 tabular-nums">{valor}</dd>
    </div>
  );
}
