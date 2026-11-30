import { Button } from '@booster-ai/ui-components';
import { useState } from 'react';
import { logger } from '../../lib/logger.js';

/**
 * «Datos para tu guía de despacho» (`.specs/datos-guia-despacho`): lo que la
 * guía o la factura del generador debe decir del transporte, según la
 * Resolución Exenta SII N.º 144 de 2026, listo para copiar. Lo que todavía no
 * existe dice qué falta; no se inventa.
 */
export interface DatosGuia {
  transportista: { rut: string; razon_social: string | null };
  conductor: { nombre: string | null; rut: string | null } | null;
  patente: string | null;
  origen: { direccion: string; comuna: string | null };
  destino: { direccion: string; comuna: string | null };
  fecha_salida: string | null;
}

interface Fila {
  clave: string;
  rotulo: string;
  valor: string | null;
  falta: string;
}

function lugar(l: { direccion: string; comuna: string | null }): string {
  // La comuna suele venir ya escrita en la dirección: no se repite.
  return l.comuna && !l.direccion.toLowerCase().includes(l.comuna.toLowerCase())
    ? `${l.direccion}, ${l.comuna}`
    : l.direccion;
}

function fechaLarga(ymd: string | null): string | null {
  if (!ymd) {
    return null;
  }
  const [a, m, d] = ymd.split('-').map(Number);
  if (!a || !m || !d) {
    return null;
  }
  return new Intl.DateTimeFormat('es-CL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(Date.UTC(a, m - 1, d)))
    .replace(/\./g, '');
}

export function filasDeGuia(d: DatosGuia): Fila[] {
  const sinConductor = 'El transportista todavía no asigna conductor.';
  return [
    {
      clave: 'rut-transportista',
      rotulo: 'RUT del transportista',
      valor: d.transportista.razon_social
        ? `${d.transportista.rut} · ${d.transportista.razon_social}`
        : d.transportista.rut,
      falta: '',
    },
    {
      clave: 'nombre-conductor',
      rotulo: 'Nombre completo del conductor',
      valor: d.conductor?.nombre ?? null,
      falta: sinConductor,
    },
    {
      clave: 'cedula-conductor',
      rotulo: 'Cédula del conductor',
      valor: d.conductor?.rut ?? null,
      falta: d.conductor ? 'El conductor todavía no activa su cuenta.' : sinConductor,
    },
    {
      clave: 'patente',
      rotulo: 'Patente del camión',
      valor: d.patente,
      falta: 'El transportista todavía no asigna camión.',
    },
    { clave: 'origen', rotulo: 'Origen, con comuna', valor: lugar(d.origen), falta: '' },
    { clave: 'destino', rotulo: 'Destino, con comuna', valor: lugar(d.destino), falta: '' },
    {
      clave: 'fecha-salida',
      rotulo: 'Fecha de salida',
      valor: fechaLarga(d.fecha_salida),
      falta: 'La carga no tiene ventana de retiro.',
    },
  ];
}

/** Todos los datos presentes, uno por línea, para pegar de una vez. */
export function textoDeGuia(d: DatosGuia): string {
  return filasDeGuia(d)
    .filter((f) => f.valor !== null)
    .map((f) => `${f.rotulo}: ${f.valor}`)
    .join('\n');
}

export function DatosGuiaDespacho({ datos }: { datos: DatosGuia }) {
  const [copiado, setCopiado] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const filas = filasDeGuia(datos);

  async function copiar(clave: string, texto: string) {
    setError(false);
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(clave);
    } catch (err) {
      logger.warn({ err }, 'no se pudo copiar al portapapeles');
      setCopiado(null);
      setError(true);
    }
  }

  return (
    <section
      data-testid="datos-guia"
      aria-label="Datos para tu guía de despacho"
      className="rounded-lg border border-neutral-200 bg-white p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold text-base text-neutral-900">
            Datos para tu guía de despacho
          </h2>
          <p className="mt-1 text-neutral-600 text-sm">
            Lo que tu guía o factura debe decir del transporte, según la Resolución Exenta SII N.º
            144 de 2026.
          </p>
        </div>
        <Button
          variant="secondary"
          onClick={() => void copiar('todos', textoDeGuia(datos))}
          data-testid="copiar-todos-guia"
        >
          {copiado === 'todos' ? 'Copiados' : 'Copiar todos los datos'}
        </Button>
      </div>
      <ul className="mt-4 divide-y divide-neutral-100">
        {filas.map((fila) => (
          <li
            key={fila.clave}
            data-testid={`guia-${fila.clave}`}
            className="flex flex-wrap items-center justify-between gap-2 py-3"
          >
            <div className="min-w-0">
              <p className="text-neutral-600 text-sm">{fila.rotulo}</p>
              <p
                className={
                  fila.valor ? 'break-words font-medium text-neutral-900' : 'text-neutral-600'
                }
              >
                {fila.valor ?? fila.falta}
              </p>
            </div>
            {fila.valor ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void copiar(fila.clave, fila.valor ?? '')}
                aria-label={`Copiar ${fila.rotulo.toLowerCase()}`}
              >
                {copiado === fila.clave ? 'Copiado' : 'Copiar'}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {error ? (
        <p role="alert" className="mt-2 text-danger-700 text-sm">
          No pudimos copiar. Selecciona el texto y cópialo a mano.
        </p>
      ) : null}
    </section>
  );
}
