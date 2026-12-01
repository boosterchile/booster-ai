import type { PanelBoosterFleet } from '@booster-ai/shared-schemas';
import { Button } from '@booster-ai/ui-components';
import { Link } from '@tanstack/react-router';
import { FileText } from 'lucide-react';
import { useState } from 'react';
import { MarcaTono, Patente } from './etiqueta-severidad.js';
import { type HallazgoDocumental, TONO_DOCUMENTO, contar } from './reglas.js';

const VISIBLES = 6;
const ENLACE = 'whitespace-nowrap font-medium text-primary-700 text-sm hover:underline';

/**
 * Un documento pendiente. La patente o el nombre abren la ficha; «Subir
 * documento» abre el formulario que lo resuelve
 * (`.specs/frente7-flota-diaria` §2), solo para quien puede escribir.
 */
export function AlertaDocumental({
  hallazgo,
  puedeSubir,
}: {
  hallazgo: HallazgoDocumental;
  puedeSubir: boolean;
}) {
  const nombre = hallazgo.de === 'vehiculo' ? `la patente ${hallazgo.quien}` : hallazgo.quien;
  const etiqueta = `Abrir ficha de ${nombre}`;
  const quien =
    hallazgo.de === 'vehiculo' ? (
      <Patente>{hallazgo.quien}</Patente>
    ) : (
      <span>{hallazgo.quien}</span>
    );
  return (
    <li className="flex items-center justify-between gap-3 border-neutral-200 border-t px-4 py-2.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2 font-medium text-neutral-900 text-sm">
          <MarcaTono tono={TONO_DOCUMENTO[hallazgo.estado]} />
          {hallazgo.de === 'vehiculo' ? (
            <Link
              to="/app/vehiculos/$id"
              params={{ id: hallazgo.id }}
              aria-label={etiqueta}
              className="hover:underline"
            >
              {quien}
            </Link>
          ) : (
            <Link
              to="/app/conductores/$id"
              params={{ id: hallazgo.id }}
              aria-label={etiqueta}
              className="hover:underline"
            >
              {quien}
            </Link>
          )}
        </div>
        <p className="mt-0.5 text-neutral-600 text-xs">
          <span className="font-semibold text-neutral-900">{hallazgo.documento}</span> ·{' '}
          {hallazgo.texto}
        </p>
      </div>
      {puedeSubir ? (
        <Link
          to="/app/flota/documentos/subir"
          search={{ de: hallazgo.de, id: hallazgo.id, tipo: hallazgo.tipo }}
          aria-label={`Subir ${hallazgo.documento} de ${nombre}`}
          className={ENLACE}
        >
          Subir documento
        </Link>
      ) : null}
    </li>
  );
}

/**
 * Documentos pendientes de vehículos y conductores, ya ordenados. Muestra
 * seis y despliega el resto en el mismo lugar.
 */
export function DocumentosFlota({
  documental,
  hallazgos,
  puedeSubir,
}: {
  documental: PanelBoosterFleet['documental'];
  hallazgos: readonly HallazgoDocumental[];
  /** `gestionarFlota`: dueño, administrador y despachador. */
  puedeSubir: boolean;
}) {
  const [todos, setTodos] = useState(false);
  const visibles = todos ? hallazgos : hallazgos.slice(0, VISIBLES);
  const alDia = documental.vehiculos_al_dia + documental.conductores_al_dia;

  return (
    <section
      aria-labelledby="documentos-titulo"
      className="overflow-hidden rounded-lg border border-neutral-200 bg-neutral-0"
    >
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <h2
          id="documentos-titulo"
          className="flex items-center gap-2 font-semibold text-neutral-900"
        >
          <FileText className="h-4 w-4" aria-hidden /> Documentos
        </h2>
        <p className="text-neutral-600 text-xs">
          {contar(documental.vehiculos_con_hallazgo, 'vehículo', 'vehículos')} ·{' '}
          {contar(documental.conductores_con_hallazgo, 'conductor', 'conductores')}
        </p>
      </div>
      {hallazgos.length === 0 ? (
        <p className="border-neutral-200 border-t px-4 py-4 text-neutral-600 text-sm">
          Sin documentos pendientes.
        </p>
      ) : (
        <ul>
          {visibles.map((hallazgo) => (
            <AlertaDocumental key={hallazgo.clave} hallazgo={hallazgo} puedeSubir={puedeSubir} />
          ))}
        </ul>
      )}
      <div className="flex items-center justify-between gap-3 border-neutral-200 border-t px-4 py-2.5">
        {hallazgos.length > VISIBLES ? (
          <Button
            variant="link"
            size="inline"
            aria-expanded={todos}
            onClick={() => setTodos((valor) => !valor)}
            className="text-sm"
          >
            {todos ? 'Ver menos' : `Ver los ${hallazgos.length} pendientes`}
          </Button>
        ) : (
          <span />
        )}
        <span className="text-neutral-500 text-xs">{alDia} al día</span>
      </div>
    </section>
  );
}
