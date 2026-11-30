/**
 * Tipos compartidos del certificate-generator.
 *
 * Diseño:
 *   - Las funciones de generación PDF + firma + upload son independientes
 *     y se componen en `emitirCertificado()`. Se pueden testear por
 *     separado (PDF sin firma, firma sin upload, etc.).
 *   - Los tipos de input son agnósticos al schema de Drizzle — el caller
 *     en apps/api mapea de `trips` + `tripMetrics` + `empresas` a estos.
 *     Sin esta indirección el package quedaría acoplado al schema y
 *     romper schema rompería el package.
 */

import type { ConsolidacionCertificado } from './consolidacion.js';
import type { VersionCertificado } from './reemision.js';

/**
 * Datos del viaje necesarios para imprimir el certificado. Subset de
 * `trips` mapeado por el caller.
 */
export interface DatosViajeCertificado {
  trackingCode: string;
  origenDireccion: string;
  origenRegionCode: string | null;
  destinoDireccion: string;
  destinoRegionCode: string | null;
  cargoTipo: string;
  cargoPesoKg: number | null;
  pickupAt: Date | null;
  deliveredAt: Date | null;
  /**
   * Versión del certificado (`certificados_viaje`). Ausente = v1. Una
   * posterior imprime «Versión N · reemplaza a vM» arriba y la línea de
   * reemplazo con la fecha de la anterior y el motivo
   * (`.specs/reemision-certificado/` §8-2).
   */
  version?: VersionCertificado;
  /**
   * Evidencia de posición de la entrega (`.specs/viaje-por-fases/` §3.2).
   * Ausente = sin dato: el certificado no afirma ni niega. Con
   * `conEvidenciaPosicion: false` declara «sin evidencia de posición».
   */
  evidenciaEntrega?: { conEvidenciaPosicion: boolean; distanciaM: number | null };
}

/**
 * Métricas de carbono ya calculadas. Subset de `tripMetrics`.
 *
 * Si `distanciaKmActual` o `kgco2eActual` están presentes, se usan ESOS
 * (precision exacto_canbus o modelado post-entrega). Si no, se usa el
 * estimado.
 */
export interface DatosMetricasCertificado {
  distanciaKmEstimated: number | null;
  distanciaKmActual: number | null;
  kgco2eWtwEstimated: number | null;
  kgco2eWtwActual: number | null;
  kgco2eTtw: number | null;
  kgco2eWtt: number | null;
  combustibleConsumido: number | null;
  combustibleUnidad: 'L' | 'm3' | 'kWh' | 'kg' | null;
  intensidadGco2ePorTonKm: number | null;
  precisionMethod: 'exacto_canbus' | 'modelado' | 'por_defecto';
  glecVersion: string;
  emissionFactorUsado: number;
  /** `factores_fuente` de la emisión; null en filas previas a 0068 (sin etiqueta legacy). */
  fuenteFactores: string | null;
  /**
   * HC-004 — factores por litro resueltos desde la tabla versionada por
   * `fuenteFactores` (carbon-calculator). Null o ausente → se imprime solo
   * `emissionFactorUsado`, sin desglose TTW/WTT.
   */
  factoresLinea?: { etiqueta: string; ttw: number; wtt: number; wtw: number } | null;
  /** HC-004 — referencia HuellaChile guardada en la emisión (0068). Null → sin línea. */
  referencia?: { ttw: number; wtt: number; fuente: string } | null;
  calculatedAt: Date;
  /**
   * ADR-028 — Origen del polyline real recorrido. Junto con
   * `precisionMethod` y `coveragePct` determina `certificationLevel`. Si
   * está ausente, el cert se renderiza con `precisionMethod` como única
   * señal (legacy path, backwards-compatible). `movil_gps` (ADR-077 §1):
   * distancia medida por el GPS del móvil del conductor; nunca primario.
   */
  routeDataSource?: 'teltonika_gps' | 'maps_directions' | 'manual_declared' | 'movil_gps';
  /**
   * ADR-028 — Fracción del trip cubierta por la fuente principal,
   * [0..100]. Si está ausente, no se imprime en el cert.
   */
  coveragePct?: number;
  /**
   * ADR-028 — Nivel de certificación derivado al cierre del trip. HC-004:
   * el título es siempre «Certificado de huella de carbono»; solo
   * `primario_verificable` es primario. Cualquier otro valor (o ausente)
   * lleva sello ESTIMADO, badge de estimado y disclaimer.
   */
  certificationLevel?: 'primario_verificable' | 'secundario_modeled' | 'secundario_default';
  /**
   * ADR-028 — Factor de incertidumbre publicado en el cert. Si está
   * presente y > 0, se imprime "X.XX ± Y.YY kg CO2e" junto al número
   * principal. Decimal en [0, 1].
   */
  uncertaintyFactor?: number;
  /**
   * ADR-021 §6.4 — Empty backhaul allocation (GLEC v3.0). Si están
   * presentes Y `ahorroCo2eVsSinMatchingKgco2eWtw > 0`, el cert renderiza
   * una sección "Ahorro CO₂e via matching de retorno" con el factor de
   * matching aplicado y el ahorro absoluto. Si `factorMatchingAplicado`
   * es null, asumimos que el viaje no tuvo medición de backhaul (modo
   * por_defecto, o cálculo legacy pre-ADR-021).
   */
  factorMatchingAplicado?: number | null;
  emisionesEmptyBackhaulKgco2eWtw?: number | null;
  ahorroCo2eVsSinMatchingKgco2eWtw?: number | null;
  /**
   * ADR-089: la carga viajó con otras en la misma ruta. Las cifras de arriba
   * son su parte, y la distancia es su distancia directa. Ausente = viajó
   * sola y el certificado no cambia.
   */
  consolidacion?: ConsolidacionCertificado;
}

/**
 * Datos de la empresa shipper que recibe el certificado.
 */
export interface DatosEmpresaCertificado {
  id: string;
  legalName: string;
  rut: string | null;
}

/**
 * Cliente externo de un viaje propio del transportista (`.specs/frente2-cierre`
 * D2): no es una empresa de Booster. Con él, el certificado queda bajo la
 * transportista (`empresaShipper` es la titular) y el PDF imprime «Cliente».
 */
export interface DatosClienteExternoCertificado {
  nombre: string;
  rut: string | null;
}

/**
 * Datos de la empresa transportista (assignment.empresa_id). Opcional
 * porque el certificado puede emitirse antes de tener assignment final
 * (ej. para preview).
 */
export interface DatosTransportistaCertificado {
  legalName: string | null;
  rut: string | null;
  vehiclePlate: string | null;
}

/**
 * Configuración del backend KMS / GCS para las funciones que hacen I/O.
 */
export interface ConfigInfra {
  /**
   * Resource ID completo de la KMS key (sin :versions). Ejemplo:
   *   projects/<PROJECT_ID>/locations/<LOCATION>/keyRings/<KEYRING>/cryptoKeys/certificate-carbono-signing
   *   (el valor real se inyecta por env var CERTIFICATE_SIGNING_KEY_ID desde Terraform)
   *
   * El emisor pinea internamente la versión activa cuando llama a sign
   * (ver `firmar-pades.ts`); persistir la versión específica permite
   * validar después incluso si la key rota.
   */
  kmsKeyId: string;
  /**
   * Nombre del bucket GCS donde guardar el PDF firmado, el sidecar y el
   * cert X.509. Ejemplo: `booster-ai-documents`. El path se construye
   * internamente (`certificates/{empresaId}/{trackingCode}.pdf`, etc.).
   */
  certificatesBucket: string;
}

/**
 * Resultado de emitir un certificado. El caller persiste estos campos
 * en `tripMetrics`.
 */
export interface ResultadoEmisionCertificado {
  /** URL gs:// del PDF firmado embed. */
  pdfGcsUri: string;
  /** URL gs:// del sidecar `.sig` JSON. */
  sigGcsUri: string;
  /** SHA-256 hex (lowercase) del PDF firmado. */
  pdfSha256: string;
  /** Versión de KMS key usada (1, 2, 3, ...). Para validación. */
  kmsKeyVersion: string;
  /** Timestamp de emisión (cliente, no GCS). */
  issuedAt: Date;
  /** Tamaño del PDF firmado en bytes. */
  pdfBytes: number;
}

/**
 * Contenido del sidecar `.sig` (JSON serializado). Lo que un auditor
 * externo descarga junto con el PDF para verificar offline con OpenSSL.
 */
export interface SidecarFirma {
  trackingCode: string;
  signedAt: string; // ISO 8601
  algorithm: 'RSA_SIGN_PKCS1_4096_SHA256';
  kmsKeyId: string;
  kmsKeyVersion: string;
  pdfSha256: string;
  signatureB64: string;
  /** Cert X.509 PEM que respalda esta firma (incluye public key). */
  certPem: string;
  /**
   * URL pública del endpoint /verify (incluida para que el auditor pueda
   * validar online sin descargar nada).
   */
  verifyUrl: string;
}
