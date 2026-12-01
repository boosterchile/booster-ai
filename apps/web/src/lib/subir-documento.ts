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
