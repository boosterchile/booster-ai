import { Building2, MapPin, PenLine } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import type { LugarGuardado } from '../../lib/lugares-guardados.js';

/** Valor del control cuando la persona decide escribir un lugar nuevo. */
export const OTRA_DIRECCION = 'otra';

/**
 * Lugares guardados para un extremo del viaje: sucursales y direcciones ya
 * usadas, más «Otra dirección» (`.specs/frente6-publicar-repetir` §Salidas 3).
 * Es un grupo de opciones nativo: se recorre con las flechas y no hay nada
 * que escribir. El selector de dirección solo se muestra con «Otra dirección».
 */
export function LugaresGuardados({
  titulo,
  nombre,
  opciones,
  elegida,
  error,
  onElegir,
  onOtra,
  children,
}: {
  titulo: string;
  /** `name` del grupo; también el id al que va el foco si falta elegir. */
  nombre: string;
  opciones: readonly LugarGuardado[];
  /** Clave de la opción elegida, `OTRA_DIRECCION` o null si falta elegir. */
  elegida: string | null;
  error?: string | undefined;
  onElegir: (lugar: LugarGuardado) => void;
  onOtra: () => void;
  /** El selector de dirección, visible solo con «Otra dirección». */
  children: ReactNode;
}) {
  const errorId = useId();
  const otra = elegida === OTRA_DIRECCION;
  return (
    <fieldset
      className="min-w-0"
      aria-describedby={error && !otra ? errorId : undefined}
      data-testid={`lugares-${nombre}`}
    >
      <legend className="font-medium text-neutral-900 text-sm">{titulo}</legend>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {opciones.map((opcion, indice) => (
          <Opcion
            key={opcion.clave}
            // El scroll al primer error busca por id: lo lleva la primera opción.
            id={indice === 0 ? nombre : undefined}
            nombre={nombre}
            valor={opcion.clave}
            marcada={elegida === opcion.clave}
            titulo={opcion.titulo}
            detalle={opcion.detalle}
            icono={
              opcion.sucursalId ? (
                <Building2 className="h-4 w-4" aria-hidden />
              ) : (
                <MapPin className="h-4 w-4" aria-hidden />
              )
            }
            onMarcar={() => onElegir(opcion)}
          />
        ))}
        <Opcion
          nombre={nombre}
          valor={OTRA_DIRECCION}
          marcada={otra}
          titulo="Otra dirección"
          detalle="Escribe una dirección nueva o marca un punto"
          icono={<PenLine className="h-4 w-4" aria-hidden />}
          onMarcar={onOtra}
        />
      </div>
      {error && !otra && (
        <p id={errorId} role="alert" className="mt-2 text-danger-700 text-sm">
          {error}
        </p>
      )}
      {otra && <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>}
    </fieldset>
  );
}

function Opcion({
  id,
  nombre,
  valor,
  marcada,
  titulo,
  detalle,
  icono,
  onMarcar,
}: {
  id?: string | undefined;
  nombre: string;
  valor: string;
  marcada: boolean;
  titulo: string;
  detalle: string;
  icono: ReactNode;
  onMarcar: () => void;
}) {
  return (
    <label
      className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-3 text-sm focus-within:ring-2 focus-within:ring-primary-500 ${
        marcada
          ? 'border-primary-600 bg-primary-50'
          : 'border-neutral-300 bg-white hover:bg-neutral-50'
      }`}
    >
      <input
        id={id}
        type="radio"
        name={`${nombre}_lugar`}
        value={valor}
        checked={marcada}
        onChange={onMarcar}
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600"
      />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 font-medium text-neutral-900">
          <span className="text-neutral-500">{icono}</span>
          <span className="break-words">{titulo}</span>
        </span>
        <span className="block break-words text-neutral-600 text-xs">{detalle}</span>
      </span>
    </label>
  );
}
