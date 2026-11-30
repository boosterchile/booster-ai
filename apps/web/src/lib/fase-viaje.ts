/**
 * El viaje por fases (rediseño, frente 3; `.specs/viaje-por-fases/` §3.4).
 *
 * Un mismo viaje abre con un bloque distinto en cada fase —próximo, en camino,
 * entregado— para quien conduce, la empresa de transporte, quien genera la
 * carga y quien la recibe. Aquí viven la fase y sus textos; el marcado es
 * `components/viaje/BloqueFase.tsx`. Funciones puras.
 */

export type FaseViaje = 'proximo' | 'en_camino' | 'entregado';

export type RolFase = 'conductor' | 'transportista' | 'generador' | 'publico';

/** Evidencia de posición de la entrega, como la entrega el API. */
export interface EvidenciaEntrega {
  estado: string;
  distancia_m: number | null;
  con_evidencia_posicion: boolean;
  receptor_nombre: string | null;
  /** Hay una foto de la entrega (`.specs/foto-entrega`). Ausente en respuestas anteriores. */
  tiene_foto?: boolean;
}

const ZONA = 'America/Santiago';

/** Fase a partir del estado del viaje. Null fuera de las tres fases (cancelado, sin asignar…). */
export function faseDeViaje(estadoViaje: string): FaseViaje | null {
  switch (estadoViaje) {
    case 'asignado':
      return 'proximo';
    case 'en_proceso':
      return 'en_camino';
    case 'entregado':
      return 'entregado';
    default:
      return null;
  }
}

function instante(iso: string | null | undefined): Date | null {
  if (!iso) {
    return null;
  }
  const fecha = new Date(iso);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

/** «15:12», en hora de Santiago. */
export function horaCorta(iso: string | null | undefined): string | null {
  const fecha = instante(iso);
  return fecha
    ? new Intl.DateTimeFormat('es-CL', {
        timeZone: ZONA,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(fecha)
    : null;
}

/** «24 nov a las 16:48», en hora de Santiago. */
export function fechaConHora(iso: string | null | undefined): string | null {
  const fecha = instante(iso);
  if (!fecha) {
    return null;
  }
  const dia = new Intl.DateTimeFormat('es-CL', { timeZone: ZONA, day: 'numeric', month: 'short' })
    .format(fecha)
    .replace(/\./g, '');
  return `${dia} a las ${horaCorta(iso)}`;
}

/**
 * Frase de la evidencia de posición. Sin evidencia se dice; sin dato (entrega
 * anterior a la regla) no se dice nada.
 */
export function textoEvidencia(evidencia: EvidenciaEntrega | null | undefined): string | null {
  if (!evidencia) {
    return null;
  }
  const foto = evidencia.tiene_foto ? ', con foto' : '';
  if (!evidencia.con_evidencia_posicion) {
    return `Entrega sin evidencia de posición${foto}.`;
  }
  return evidencia.distancia_m === null
    ? `Confirmada en el destino${foto}.`
    : `Confirmada a ${evidencia.distancia_m.toLocaleString('es-CL')} m del destino${foto}.`;
}

export interface DatosFase {
  origen: string;
  destino: string;
  /** Instante del retiro confirmado. */
  retiradoEn?: string | null;
  entregadoEn?: string | null;
  /** Nombre de quien conduce; solo lo usa la vista de la transportista. */
  conductor?: string | null;
  evidencia?: EvidenciaEntrega | null;
  /** Solo en el seguimiento público: null = sin dato. */
  conEvidenciaPosicion?: boolean | null;
}

export interface TextoFase {
  /** Línea chica en mayúsculas: la fase y su hora. */
  rotulo: string;
  titulo: string;
  detalle: string | null;
}

function unir(...partes: Array<string | null | undefined>): string | null {
  const presentes = partes.filter((p): p is string => typeof p === 'string' && p.length > 0);
  return presentes.length > 0 ? presentes.join(' ') : null;
}

function conHora(rotulo: string, prefijo: string, iso: string | null | undefined): string {
  const hora = horaCorta(iso);
  return hora ? `${rotulo} · ${prefijo} ${hora}` : rotulo;
}

function recibio(evidencia: EvidenciaEntrega | null | undefined): string | null {
  return evidencia?.receptor_nombre ? `Recibió ${evidencia.receptor_nombre}.` : null;
}

/** Textos del bloque superior, por rol y fase. */
export function textoFase(rol: RolFase, fase: FaseViaje, d: DatosFase): TextoFase {
  const entregado = fechaConHora(d.entregadoEn);
  const rotuloEntregado = entregado ? `Entregado · ${entregado}` : 'Entregado';
  const evidencia = textoEvidencia(d.evidencia);

  switch (rol) {
    case 'conductor':
      if (fase === 'proximo') {
        return { rotulo: 'Tu próximo viaje', titulo: `${d.origen} → ${d.destino}`, detalle: null };
      }
      if (fase === 'en_camino') {
        return {
          rotulo: conHora('En camino', 'retiraste a las', d.retiradoEn),
          titulo: `Vas a ${d.destino}`,
          detalle: null,
        };
      }
      return {
        rotulo: rotuloEntregado,
        titulo: `${d.origen} → ${d.destino}`,
        detalle: unir(recibio(d.evidencia), evidencia),
      };

    case 'transportista': {
      const quien = d.conductor ?? 'El conductor';
      if (fase === 'proximo') {
        return {
          rotulo: 'Próximo viaje',
          titulo: `${quien} retira en ${d.origen}.`,
          detalle: `${d.origen} → ${d.destino}`,
        };
      }
      if (fase === 'en_camino') {
        return {
          rotulo: conHora('En camino', 'retiro a las', d.retiradoEn),
          titulo: `${quien} va a ${d.destino}.`,
          detalle: `${d.origen} → ${d.destino}`,
        };
      }
      return {
        rotulo: rotuloEntregado,
        titulo: `Entregado en ${d.destino}.`,
        detalle: unir(recibio(d.evidencia), evidencia),
      };
    }

    case 'generador':
      if (fase === 'proximo') {
        return {
          rotulo: 'Asignada',
          titulo: `Tu carga tiene transportista. La retiran en ${d.origen}.`,
          detalle: `${d.origen} → ${d.destino}`,
        };
      }
      if (fase === 'en_camino') {
        return {
          rotulo: conHora('En camino', 'retiró a las', d.retiradoEn),
          titulo: `Tu carga va en camino a ${d.destino}.`,
          detalle: `${d.origen} → ${d.destino}`,
        };
      }
      return {
        rotulo: 'Entregada',
        titulo: entregado
          ? `Tu carga llegó a ${d.destino} el ${entregado}.`
          : `Tu carga llegó a ${d.destino}.`,
        detalle: unir(recibio(d.evidencia), evidencia),
      };

    case 'publico':
      if (fase === 'proximo') {
        // Origen y destino van en la tarjeta de ruta, justo debajo.
        return { rotulo: 'Asignado', titulo: 'Tu carga tiene camión asignado.', detalle: null };
      }
      if (fase === 'en_camino') {
        return { rotulo: 'En camino', titulo: 'Tu carga viene en camino.', detalle: null };
      }
      return {
        rotulo: entregado ? `Entregada · ${entregado}` : 'Entregada',
        titulo: 'Tu carga llegó.',
        detalle:
          d.conEvidenciaPosicion == null
            ? null
            : d.conEvidenciaPosicion
              ? 'La entrega se confirmó en el destino.'
              : 'Entrega sin evidencia de posición.',
      };

    default: {
      const _nunca: never = rol;
      return _nunca;
    }
  }
}
