import { Link } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { type CargaEnLista, ordenarPorUrgencia, quePasaAhora } from '../../lib/que-pasa-ahora.js';
import { comunaDesdeDireccion } from '../inicio-transportista/modelo.js';

/**
 * Cargas activas del generador con «qué pasa ahora» (maqueta
 * `GeneradorMisCargas`; `.specs/asignacion-el-generador-elige`, frente 7).
 * Cada fila dice en qué está la carga y qué puede hacer el generador; la que
 * espera que elija transportista va primero y destacada.
 */
export interface CargaActiva extends CargaEnLista {
  id: string;
  tracking_code: string;
  origin_address_raw: string;
  destination_address_raw: string;
}

const TONO: Record<ReturnType<typeof quePasaAhora>['tono'], string> = {
  te_toca: 'bg-amber-100 text-amber-900',
  en_curso: 'bg-primary-50 text-primary-700',
  espera: 'bg-neutral-100 text-neutral-700',
};

function lugar(direccion: string): string {
  const limpia = direccion.trim();
  return comunaDesdeDireccion(limpia) ?? limpia;
}

function Etiqueta({ q }: { q: ReturnType<typeof quePasaAhora> }) {
  return (
    <span
      className={`inline-flex rounded-md px-2 py-0.5 font-medium text-xs ${TONO[q.tono]}`}
      data-testid="carga-etiqueta"
    >
      {q.etiqueta}
    </span>
  );
}

function Accion({ carga, q }: { carga: CargaActiva; q: ReturnType<typeof quePasaAhora> }) {
  return (
    <Link
      to="/app/cargas/$id"
      params={{ id: carga.id }}
      // El código hace único el nombre del enlace para quien navega por enlaces.
      aria-label={`${q.accion}: ${carga.tracking_code}`}
      className={`inline-flex min-h-11 items-center gap-1 rounded-md px-3 font-medium text-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
        q.tono === 'te_toca'
          ? 'bg-primary-600 text-white hover:bg-primary-700'
          : 'text-primary-700 hover:bg-primary-50 hover:underline'
      }`}
    >
      {q.accion}
      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
    </Link>
  );
}

export function CargasActivas({
  cargas,
  ahora = new Date(),
}: {
  cargas: readonly CargaActiva[];
  /** Solo para pruebas: la hora contra la que se leen plazos y retiros. */
  ahora?: Date;
}) {
  const filas = ordenarPorUrgencia(cargas).map((carga) => ({
    carga,
    q: quePasaAhora(carga, ahora),
  }));

  return (
    <>
      {/* Escritorio: tabla. En el teléfono las cinco columnas no caben. */}
      <div className="hidden overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-sm md:block">
        <table className="min-w-full divide-y divide-neutral-200">
          <thead className="bg-neutral-50">
            <tr>
              {['Carga', 'Estado', 'Qué pasa ahora', 'Transportista'].map((titulo) => (
                <th
                  key={titulo}
                  scope="col"
                  className="px-4 py-3 text-left font-medium text-neutral-600 text-xs"
                >
                  {titulo}
                </th>
              ))}
              <th scope="col" className="px-4 py-3 text-right font-medium text-neutral-600 text-xs">
                Acción
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {filas.map(({ carga, q }) => (
              <tr
                key={carga.id}
                data-testid="carga-activa"
                data-tono={q.tono}
                className={q.tono === 'te_toca' ? 'bg-amber-50' : 'bg-white hover:bg-neutral-50'}
              >
                <th scope="row" className="px-4 py-4 text-left align-top font-normal">
                  <span className="block font-semibold text-neutral-900 text-sm">
                    {lugar(carga.origin_address_raw)} → {lugar(carga.destination_address_raw)}
                  </span>
                  <span className="block font-mono font-semibold text-neutral-600 text-xs">
                    {carga.tracking_code}
                  </span>
                </th>
                <td className="px-4 py-4 align-top">
                  <Etiqueta q={q} />
                </td>
                <td className="px-4 py-4 align-top text-neutral-800 text-sm">{q.frase}</td>
                <td className="px-4 py-4 align-top text-neutral-700 text-sm">{q.transportista}</td>
                <td className="px-4 py-2 text-right align-top">
                  <Accion carga={carga} q={q} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Teléfono: la misma información en tarjetas. */}
      <ul className="space-y-3 md:hidden">
        {filas.map(({ carga, q }) => (
          <li
            key={carga.id}
            data-testid="carga-activa-movil"
            className={`rounded-lg border p-4 shadow-sm ${
              q.tono === 'te_toca' ? 'border-amber-300 bg-amber-50' : 'border-neutral-200 bg-white'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold text-neutral-900 text-sm">
                  {lugar(carga.origin_address_raw)} → {lugar(carga.destination_address_raw)}
                </p>
                <p className="font-mono font-semibold text-neutral-600 text-xs">
                  {carga.tracking_code}
                </p>
              </div>
              <span className="shrink-0">
                <Etiqueta q={q} />
              </span>
            </div>
            <p className="mt-3 text-neutral-800 text-sm">{q.frase}</p>
            <div className="mt-3 flex items-center justify-between gap-2">
              <span className="text-neutral-700 text-sm">{q.transportista}</span>
              <Accion carga={carga} q={q} />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
