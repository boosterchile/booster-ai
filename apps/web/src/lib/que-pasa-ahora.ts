/**
 * «Qué pasa ahora» con cada carga activa del generador (maqueta
 * `GeneradorMisCargas`; `.specs/asignacion-el-generador-elige`, frente 7).
 *
 * De una carga del listado y la hora sale lo que la fila dice: la etiqueta,
 * una frase, quién la lleva y la acción. Funciones puras: todo lo que dicen
 * sale de datos del listado, y un dato que falta acorta la frase en vez de
 * inventarlo. No prometen avisos.
 */

export interface CargaEnLista {
  status: string;
  created_at: string;
  pickup_window_start: string | null;
  pickup_window_end: string | null;
  /** ADR-095. Ausente en un API anterior: se lee como automática. */
  forma_asignacion?: string | undefined;
  plazo_eleccion_hasta?: string | null | undefined;
  /** Postulaciones vigentes. Ausente en un API anterior. */
  postulantes?: number | null | undefined;
  /** Invitaciones que todavía no responden. */
  ofertas_pendientes?: number | null | undefined;
  transportista_nombre?: string | null | undefined;
  /** Cuándo se registró el retiro. */
  retirado_en?: string | null | undefined;
}

export interface QuePasaAhora {
  etiqueta: string;
  /** `te_toca`: espera una decisión del generador; va primera y destacada. */
  tono: 'te_toca' | 'en_curso' | 'espera';
  frase: string;
  transportista: string;
  accion: string;
}

const ZONA = 'America/Santiago';
const MINUTO_MS = 60_000;

function fecha(iso: string | null | undefined): Date | null {
  if (!iso) {
    return null;
  }
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function partes(d: Date): Record<string, string> {
  const formato = new Intl.DateTimeFormat('es-CL', {
    timeZone: ZONA,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return Object.fromEntries(formato.formatToParts(d).map((p) => [p.type, p.value]));
}

/** Días de calendario, en Santiago, entre `ahora` y `d` (0 = hoy, 1 = mañana). */
function diasHasta(d: Date, ahora: Date): number {
  const dia = (x: Date) => {
    const p = new Intl.DateTimeFormat('en-CA', {
      timeZone: ZONA,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(x);
    return Date.parse(`${p}T00:00:00Z`);
  };
  return Math.round((dia(d) - dia(ahora)) / (24 * 60 * MINUTO_MS));
}

/** «hoy a las 15:00», «mañana a las 09:00» o «el jueves 3 de diciembre a las 14:00». */
function cuando(d: Date, ahora: Date): string {
  const p = partes(d);
  const hora = `a las ${p.hour}:${p.minute}`;
  const dias = diasHasta(d, ahora);
  if (dias === 0) {
    return `hoy ${hora}`;
  }
  if (dias === 1) {
    return `mañana ${hora}`;
  }
  if (dias === -1) {
    return `ayer ${hora}`;
  }
  return `el ${p.weekday} ${p.day} de ${p.month} ${hora}`;
}

function haceCuanto(desde: Date | null, ahora: Date): string | null {
  if (!desde) {
    return null;
  }
  const minutos = Math.floor((ahora.getTime() - desde.getTime()) / MINUTO_MS);
  if (minutos < 1) {
    return 'hace un momento';
  }
  if (minutos < 60) {
    return minutos === 1 ? 'hace 1 minuto' : `hace ${minutos} minutos`;
  }
  const horas = Math.floor(minutos / 60);
  if (horas < 48) {
    return horas === 1 ? 'hace 1 hora' : `hace ${horas} horas`;
  }
  return `hace ${Math.floor(horas / 24)} días`;
}

function juntar(...frases: Array<string | null>): string {
  return frases.filter((f): f is string => f !== null).join(' ');
}

function porElegir(carga: CargaEnLista, ahora: Date): QuePasaAhora {
  const n = carga.postulantes ?? null;
  const plazo = fecha(carga.plazo_eleccion_hasta);
  const ofertas = carga.forma_asignacion === 'pido_ofertas';
  let cuantos: string;
  if (n === null || n <= 0) {
    cuantos = 'Hay transportistas esperando tu elección.';
  } else if (ofertas) {
    cuantos =
      n === 1 ? '1 transportista hizo su oferta.' : `${n} transportistas hicieron su oferta.`;
  } else {
    cuantos = n === 1 ? '1 transportista postuló.' : `${n} transportistas postularon.`;
  }
  return {
    etiqueta: 'Te toca a ti',
    tono: 'te_toca',
    frase: juntar(cuantos, plazo ? `Puedes elegir hasta ${cuando(plazo, ahora)}.` : null),
    transportista: 'Por elegir',
    accion: 'Elegir transportista',
  };
}

function buscando(carga: CargaEnLista, ahora: Date): QuePasaAhora {
  const plazo = fecha(carga.plazo_eleccion_hasta);
  const base = { tono: 'espera', transportista: 'Sin asignar', accion: 'Ver' } as const;
  const enviadas = carga.status === 'ofertas_enviadas';

  if (enviadas && carga.forma_asignacion === 'directa') {
    return {
      ...base,
      etiqueta: 'Esperando respuesta',
      frase: plazo
        ? `El transportista que invitaste tiene hasta ${cuando(plazo, ahora)} para aceptar.`
        : 'Esperando que el transportista que invitaste acepte.',
    };
  }
  if (
    enviadas &&
    (carga.forma_asignacion === 'elijo_yo' || carga.forma_asignacion === 'pido_ofertas')
  ) {
    return {
      ...base,
      etiqueta: 'Esperando postulantes',
      frase: juntar(
        carga.forma_asignacion === 'pido_ofertas'
          ? 'Todavía no llegan ofertas.'
          : 'Todavía nadie postuló.',
        plazo ? `El plazo para elegir termina ${cuando(plazo, ahora)}.` : null,
      ),
    };
  }

  const hace = haceCuanto(fecha(carga.created_at), ahora);
  const publicada = hace ? `Publicada ${hace}.` : null;
  const evaluando = carga.ofertas_pendientes ?? null;
  let detalle = 'Estamos buscando transportistas.';
  if (enviadas && evaluando !== null) {
    if (evaluando <= 0) {
      detalle =
        'Las invitaciones vencieron; sigue abierta para que un transportista la tome hasta el retiro.';
    } else if (evaluando === 1) {
      detalle = 'La está evaluando 1 transportista.';
    } else {
      detalle = `La están evaluando ${evaluando} transportistas.`;
    }
  }
  return { ...base, etiqueta: 'Buscando transportista', frase: juntar(publicada, detalle) };
}

function asignada(carga: CargaEnLista, ahora: Date): QuePasaAhora {
  const inicio = fecha(carga.pickup_window_start);
  const fin = fecha(carga.pickup_window_end);
  let frase = 'Tiene transportista.';
  if (fin && fin.getTime() < ahora.getTime()) {
    frase = `La ventana de retiro terminó ${cuando(fin, ahora)} y el retiro todavía no se registra.`;
  } else if (inicio) {
    frase = `El retiro es ${cuando(inicio, ahora)}.`;
  }
  return {
    etiqueta: 'Asignada',
    tono: 'en_curso',
    frase,
    transportista: carga.transportista_nombre ?? 'Asignado',
    accion: 'Ver',
  };
}

function enCamino(carga: CargaEnLista, ahora: Date): QuePasaAhora {
  const retiro = fecha(carga.retirado_en);
  return {
    etiqueta: 'En camino',
    tono: 'en_curso',
    frase: juntar(retiro ? `Se retiró ${cuando(retiro, ahora)}.` : null, 'Va camino a la entrega.'),
    transportista: carga.transportista_nombre ?? 'Asignado',
    accion: 'Ver en el mapa',
  };
}

export function quePasaAhora(carga: CargaEnLista, ahora: Date): QuePasaAhora {
  switch (carga.status) {
    case 'esperando_eleccion':
      return porElegir(carga, ahora);
    case 'asignado':
      return asignada(carga, ahora);
    case 'en_proceso':
      return enCamino(carga, ahora);
    case 'borrador':
      return {
        etiqueta: 'Borrador',
        tono: 'espera',
        frase: 'Todavía no está publicada.',
        transportista: 'Sin asignar',
        accion: 'Ver',
      };
    default:
      return buscando(carga, ahora);
  }
}

/** Las que esperan una elección van primero; el resto conserva su orden. */
export function ordenarPorUrgencia<T extends CargaEnLista>(cargas: readonly T[]): T[] {
  const teToca = (c: T) => c.status === 'esperando_eleccion';
  return [...cargas.filter(teToca), ...cargas.filter((c) => !teToca(c))];
}

/** El título de Mis cargas: cuántas hay activas y cuántas esperan una elección. */
export function resumenDeActivas(cargas: readonly CargaEnLista[]): string {
  if (cargas.length === 0) {
    return 'No tienes cargas activas.';
  }
  const total = cargas.length === 1 ? '1 carga activa.' : `${cargas.length} cargas activas.`;
  const porElegirN = cargas.filter((c) => c.status === 'esperando_eleccion').length;
  if (porElegirN === 0) {
    return total;
  }
  return `${total} ${
    porElegirN === 1
      ? 'Una espera que elijas transportista.'
      : `${porElegirN} esperan que elijas transportista.`
  }`;
}
