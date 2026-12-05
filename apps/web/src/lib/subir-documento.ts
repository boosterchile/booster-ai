/**
 * Subir un documento de la flota (`.specs/frente7-flota-diaria` §1). Vive
 * fuera de la pantalla para que el router valide la búsqueda sin cargar su
 * chunk y para que los enlaces de Flota armen la misma dirección.
 */
export const DUENOS_DOCUMENTO = ['vehiculo', 'conductor'] as const;
export type DuenoDocumento = (typeof DUENOS_DOCUMENTO)[number];

export const TIPOS_DOCUMENTO_VEHICULO = [
  { value: 'revision_tecnica', label: 'Revisión técnica', articulo: 'la revisión técnica' },
  {
    value: 'permiso_circulacion',
    label: 'Permiso de circulación',
    articulo: 'el permiso de circulación',
  },
  { value: 'soap', label: 'SOAP', articulo: 'el SOAP' },
  { value: 'padron', label: 'Padrón', articulo: 'el padrón' },
  { value: 'seguro_carga', label: 'Seguro de carga', articulo: 'el seguro de carga' },
  {
    value: 'poliza_responsabilidad',
    label: 'Póliza de responsabilidad civil',
    articulo: 'la póliza de responsabilidad civil',
  },
  {
    value: 'certificado_emisiones',
    label: 'Certificado de emisiones',
    articulo: 'el certificado de emisiones',
  },
  { value: 'otro', label: 'Otro', articulo: 'un documento' },
] as const;

export const TIPOS_DOCUMENTO_CONDUCTOR = [
  {
    value: 'licencia_conducir',
    label: 'Licencia de conducir',
    articulo: 'la licencia de conducir',
  },
  { value: 'curso_b6', label: 'Curso B6 (cargas peligrosas)', articulo: 'el curso B6' },
  {
    value: 'certificado_antecedentes',
    label: 'Certificado de antecedentes',
    articulo: 'el certificado de antecedentes',
  },
  {
    value: 'examen_psicotecnico',
    label: 'Examen psicotécnico',
    articulo: 'el examen psicotécnico',
  },
  {
    value: 'hoja_vida_conductor',
    label: 'Hoja de vida del conductor',
    articulo: 'la hoja de vida',
  },
  {
    value: 'certificado_salud',
    label: 'Certificado de salud',
    articulo: 'el certificado de salud',
  },
  { value: 'otro', label: 'Otro', articulo: 'un documento' },
] as const;

export interface TipoDocumento {
  value: string;
  label: string;
  /** Con artículo y en minúscula, para la frase del título. */
  articulo: string;
}

export function tiposDe(de: DuenoDocumento): readonly TipoDocumento[] {
  return de === 'vehiculo' ? TIPOS_DOCUMENTO_VEHICULO : TIPOS_DOCUMENTO_CONDUCTOR;
}

export interface BusquedaSubirDocumento {
  de?: DuenoDocumento;
  id?: string;
  tipo?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `?de=&id=&tipo=` de la pantalla. Lo que no calza se descarta. */
export function searchSubirDocumento(search: Record<string, unknown>): BusquedaSubirDocumento {
  const de = DUENOS_DOCUMENTO.find((d) => d === search.de);
  if (!de || typeof search.id !== 'string' || !UUID.test(search.id)) {
    return {};
  }
  const tipo = tiposDe(de).find((t) => t.value === search.tipo)?.value;
  return { de, id: search.id, ...(tipo ? { tipo } : {}) };
}

/** Lo que `GET /cumplimiento` devuelve; la pantalla y Flota leen la misma entrada de caché. */
export type EstadoDocumentoPendiente =
  | 'vencido'
  | 'faltante'
  | 'sin_fecha'
  | 'sin_archivo'
  | 'por_vencer'
  | 'vigente';

export interface CumplimientoResponse {
  resumen: {
    vencidos: number;
    por_vencer_30d: number;
    faltantes: number;
    incompletos: number;
    total_pendientes: number;
  };
  vehiculos: {
    vehiculo_id: string;
    plate: string;
    tipo: string;
    estado: EstadoDocumentoPendiente;
    fecha_vencimiento: string | null;
  }[];
  conductores: {
    conductor_id: string;
    full_name: string;
    rut: string;
    tipo: string;
    estado: EstadoDocumentoPendiente;
    fecha_vencimiento: string | null;
  }[];
}

export const TEXTO_ESTADO_PENDIENTE: Record<EstadoDocumentoPendiente, string> = {
  vencido: 'Vencido',
  faltante: 'Falta',
  sin_fecha: 'Sin fecha',
  sin_archivo: 'Falta el archivo',
  por_vencer: 'Por vencer',
  vigente: 'Vigente',
};

/** Tope de un archivo, el mismo del API (`MAX_ARCHIVO_DOCUMENTO_BYTES`). */
export const MAX_ARCHIVO_BYTES = 15 * 1024 * 1024;

/** «2,4 MB», «830 KB». */
export function tamanoLegible(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toLocaleString('es-CL', { maximumFractionDigits: 1 })} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** La dirección del API del archivo de un documento. */
export function rutaArchivo(de: DuenoDocumento, documentoId: string): string {
  return `/documentos/${de}-doc/${documentoId}/archivo`;
}

/** Entrega un archivo ya descargado al navegador, con su nombre. */
export function entregarAlNavegador(blob: Blob, nombre: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = nombre;
    enlace.rel = 'noopener';
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Descarga el archivo de un documento con la sesión y lo entrega al navegador. */
export async function descargarArchivoDocumento(opts: {
  de: DuenoDocumento;
  documentoId: string;
  nombre: string;
  obtener: (ruta: string) => Promise<Blob>;
}): Promise<void> {
  entregarAlNavegador(await opts.obtener(rutaArchivo(opts.de, opts.documentoId)), opts.nombre);
}

/** El texto que se muestra cuando el API rechaza la subida del archivo. */
export function mensajeSubidaArchivo(code: string | undefined): string {
  switch (code) {
    case 'file_too_large':
    case 'payload_too_large':
      return 'El archivo pesa más de 15 MB. Sube uno más liviano.';
    case 'storage_unavailable':
      return 'Por ahora no se pueden guardar archivos. Guarda el documento sin archivo e inténtalo más tarde.';
    case 'file_missing':
      return 'El archivo está vacío. Elige otro.';
    default:
      return 'No se pudo guardar el archivo. Inténtalo de nuevo.';
  }
}
