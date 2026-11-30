/**
 * Resultado del viaje en la tarjeta del conductor, tras confirmar la entrega
 * (Slot 3, paso 4 — decisión D3: solo lectura). Muestra la huella, distancia,
 * cobertura, nivel de certificación y la línea de método de ADR-077, y deja
 * descargar el certificado cuando existe. La emisión del PDF es asíncrona
 * (fire-and-forget tras la entrega): mientras no exista se reconsulta cada
 * 3 s durante un minuto y se dice «Certificado en proceso».
 */
import { Button } from '@booster-ai/ui-components';
import { Download, Leaf, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  type MotivoCoberturaCero,
  type ResultadoAsignacion,
  descargarCertificadoDeAsignacion,
  getResultadoAsignacion,
} from '../../services/assignment-resultado.js';
import { CifraHuella } from '../huella/CifraHuella.js';
import { TablaMedicion } from '../huella/TablaMedicion.js';

const REINTENTO_MS = 3_000;
const MAX_REINTENTOS = 20;

const NIVEL_EN_PALABRAS: Record<string, string> = {
  primario_verificable: 'Primario verificable',
  secundario_modeled: 'Secundario modelado',
  secundario_default: 'Secundario por defecto',
};

function numero(valor: string | null, decimales: number): string | null {
  if (valor == null) {
    return null;
  }
  const n = Number.parseFloat(valor);
  return Number.isFinite(n)
    ? n.toLocaleString('es-CL', { minimumFractionDigits: 0, maximumFractionDigits: decimales })
    : null;
}

/** Un valor entre 0 y 1 no se redondea a «0 %»: eso es el mismo cero mentiroso. */
function textoPorcentaje(valor: string | null): string {
  if (valor == null) {
    return 'Sin dato';
  }
  const n = Number.parseFloat(valor);
  if (!Number.isFinite(n)) {
    return 'Sin dato';
  }
  if (n > 0 && n < 1) {
    return `${n.toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
  }
  return `${n.toLocaleString('es-CL', { maximumFractionDigits: 0 })} %`;
}

const MOTIVOS = new Set<MotivoCoberturaCero>([
  'sin_puntos',
  'fuera_de_tramo',
  'sin_tramo_continuo',
  'sin_desplazamiento',
  'sin_telemetria_dispositivo',
  'medicion_no_cerrada',
]);

function esMotivo(valor: string): valor is MotivoCoberturaCero {
  return MOTIVOS.has(valor as MotivoCoberturaCero);
}

/**
 * Texto del cero. No dice «0 %» cuando hubo puntos: el porcentaje guardado
 * sigue siendo 0 (ADR-028), pero la tarjeta explica la regla.
 */
export function textoMotivoCobertura(
  motivo: MotivoCoberturaCero,
  fuente: 'teltonika_gps' | 'movil_gps',
  puntosTelefono: number,
  puntosEnTramo: number,
): string {
  const delTelefono = fuente === 'movil_gps';
  const quien = delTelefono ? 'del teléfono' : 'del dispositivo';
  let base: string;
  switch (motivo) {
    case 'sin_telemetria_dispositivo':
      base = `Sin telemetría del dispositivo en el tramo. Los ${puntosTelefono} puntos del teléfono no entran en esta cobertura.`;
      break;
    case 'fuera_de_tramo':
      base = `Llegaron ${puntosTelefono} puntos del teléfono y ninguno cae entre la recogida y la entrega.`;
      break;
    case 'sin_tramo_continuo':
      base =
        puntosEnTramo < 2
          ? `Hay ${puntosEnTramo} punto ${quien} en el tramo. Hacen falta al menos dos, a menos de un minuto, para medir.`
          : `Hay ${puntosEnTramo} puntos ${quien} en el tramo, con más de un minuto entre ellos. No alcanzan para medir un tramo continuo.`;
      break;
    case 'sin_desplazamiento':
      base = `Hay ${puntosEnTramo} puntos ${quien} en el tramo, sin desplazamiento medible entre ellos.`;
      break;
    case 'medicion_no_cerrada':
      base =
        delTelefono && puntosTelefono > 0
          ? `Llegaron ${puntosTelefono} puntos del teléfono. Hay posición en el tramo, pero no se pudo cerrar la distancia. No se publica un porcentaje.`
          : 'Hay posición en el tramo, pero no se pudo cerrar la distancia. No se publica un porcentaje.';
      break;
    case 'sin_puntos':
      base = 'Sin telemetría del dispositivo ni puntos del teléfono en el tramo.';
      break;
    default: {
      const _nunca: never = motivo;
      base = String(_nunca);
    }
  }
  if (
    fuente === 'teltonika_gps' &&
    puntosTelefono > 0 &&
    motivo !== 'sin_telemetria_dispositivo' &&
    motivo !== 'sin_puntos'
  ) {
    return `${base} Los ${puntosTelefono} puntos del teléfono no entran en esta cobertura.`;
  }
  return base;
}

export function ResultadoViaje({
  assignmentId,
  onResultado,
}: {
  assignmentId: string;
  /** Avisa cada resultado leído (la tarjeta del conductor toma de ahí la evidencia de entrega). */
  onResultado?: (resultado: ResultadoAsignacion) => void;
}) {
  // En un ref: una función nueva en cada render no reinicia la consulta.
  const avisar = useRef(onResultado);
  avisar.current = onResultado;
  const [resultado, setResultado] = useState<ResultadoAsignacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [descargaError, setDescargaError] = useState<string | null>(null);
  const [descargando, setDescargando] = useState(false);

  useEffect(() => {
    let cancelado = false;
    let intentos = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const consultar = async () => {
      try {
        const r = await getResultadoAsignacion(assignmentId);
        if (cancelado) {
          return;
        }
        setResultado(r);
        avisar.current?.(r);
        setError(null);
        intentos += 1;
        if (!r.certificate && intentos < MAX_REINTENTOS) {
          timer = setTimeout(() => void consultar(), REINTENTO_MS);
        }
      } catch {
        if (!cancelado) {
          setError('No pudimos cargar el resultado. Tu empresa lo verá en Servicios.');
        }
      }
    };
    void consultar();
    return () => {
      cancelado = true;
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [assignmentId]);

  async function descargar() {
    setDescargaError(null);
    setDescargando(true);
    try {
      await descargarCertificadoDeAsignacion(assignmentId);
    } catch (err) {
      setDescargaError(
        err instanceof Error && err.name === 'CertNotIssuedError'
          ? 'El certificado todavía se está emitiendo. Intenta en unos segundos.'
          : 'No pudimos abrir el certificado. Intenta de nuevo.',
      );
    } finally {
      setDescargando(false);
    }
  }

  if (error) {
    return (
      <div
        role="alert"
        data-testid="resultado-viaje"
        className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900 text-sm"
      >
        {error}
      </div>
    );
  }
  if (!resultado) {
    return (
      <div
        data-testid="resultado-viaje"
        className="flex items-center gap-2 rounded-md border border-neutral-200 bg-neutral-50 p-3 text-neutral-600 text-sm"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Calculando la huella del viaje…
      </div>
    );
  }

  const m = resultado.metrics;
  const kgHuella =
    m?.carbon_emissions_kgco2e_actual ?? m?.carbon_emissions_kgco2e_estimated ?? null;
  const km = numero(m?.distance_km_actual ?? m?.distance_km_estimated ?? null, 1);
  const motivoRaw = resultado.cobertura?.motivo;
  const motivo = motivoRaw && esMotivo(motivoRaw) ? motivoRaw : null;
  const nivel = m?.certification_level ? NIVEL_EN_PALABRAS[m.certification_level] : null;

  return (
    <section
      data-testid="resultado-viaje"
      aria-label="Resultado del viaje"
      className="rounded-md border border-success-200 bg-success-50 p-3 text-sm"
    >
      <div className="flex items-center gap-2 font-semibold text-success-800">
        <Leaf className="h-4 w-4" aria-hidden />
        Resultado del viaje {resultado.trip.tracking_code}
      </div>
      {m ? (
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-neutral-800">
          <div className="col-span-2">
            {/* El sello dice qué se midió (ADR-091); el rótulo no lo repite. */}
            <dt className="text-neutral-500 text-xs">Huella del viaje</dt>
            <dd className="font-semibold text-lg">
              <CifraHuella
                valor={kgHuella}
                presentacion={m.presentacion ?? 'estimado'}
                data-testid="resultado-huella"
              />
            </dd>
          </div>
          <div>
            <dt className="text-neutral-500 text-xs">
              {m.distance_km_actual != null ? 'Distancia medida' : 'Distancia estimada'}
            </dt>
            <dd className="font-medium">{km != null ? `${km} km` : 'Sin dato'}</dd>
          </div>
          <div className={motivo ? 'col-span-2' : undefined}>
            <dt className="text-neutral-500 text-xs">Cobertura de posición</dt>
            <dd className="font-medium" data-testid="cobertura-posicion">
              {motivo && resultado.cobertura
                ? textoMotivoCobertura(
                    motivo,
                    resultado.cobertura.fuente,
                    resultado.cobertura.puntos_telefono,
                    resultado.cobertura.puntos_en_tramo,
                  )
                : textoPorcentaje(m?.coverage_pct ?? null)}
            </dd>
          </div>
          {m.medicion ? (
            <div className="col-span-2">
              <dt className="text-neutral-500 text-xs">Qué se midió</dt>
              <dd>
                <TablaMedicion medicion={m.medicion} data-testid="resultado-medicion" />
              </dd>
            </div>
          ) : (
            nivel && (
              <div className="col-span-2">
                <dt className="text-neutral-500 text-xs">Nivel de certificación</dt>
                <dd className="font-medium">{nivel}</dd>
              </div>
            )
          )}
          {m.linea_metodo && (
            <div className="col-span-2">
              <dt className="text-neutral-500 text-xs">Método</dt>
              <dd className="text-neutral-700">{m.linea_metodo}</dd>
            </div>
          )}
        </dl>
      ) : (
        <p className="mt-2 text-neutral-700">La huella se está calculando.</p>
      )}
      <div className="mt-3">
        {resultado.certificate ? (
          <Button
            variant="secondary"
            type="button"
            onClick={() => void descargar()}
            disabled={descargando}
            className="w-full"
          >
            <Download className="h-4 w-4" aria-hidden />
            {descargando ? 'Abriendo…' : 'Descargar certificado'}
          </Button>
        ) : (
          <output className="flex items-center gap-2 text-neutral-600">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Certificado en proceso. Tu empresa lo descarga en el detalle del servicio.
          </output>
        )}
        {descargaError && (
          <div
            role="alert"
            className="mt-2 rounded-md border border-danger-200 bg-danger-50 p-2 text-danger-700 text-xs"
          >
            {descargaError}
          </div>
        )}
      </div>
    </section>
  );
}
