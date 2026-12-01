import { AVL_ID_CAN } from './can-lvcan.js';
import { AVL_ID } from './low-priority.js';

/**
 * Estado del motor de un camión a partir de su último punto Teltonika.
 * Regla de `.specs/indicador-motor-en-vivo/spec.md` §3, aceptada por el PO
 * el 2026-12-01 (D1 a D4), con la regla 1 cambiada por
 * `.specs/motor-rpm-llave-apagada/spec.md` (D1 «solo si carga», 2026-12-01).
 */
export type EstadoMotor = 'en_marcha' | 'contacto_puesto' | 'apagado' | 'sin_dato';
export type FuenteEstadoMotor = 'rpm' | 'movimiento' | 'voltaje' | 'ignicion';
export type RazonEstadoMotor = 'sin_reporte_reciente';

export interface EstadoMotorResuelto {
  estado: EstadoMotor;
  fuente: FuenteEstadoMotor | null;
  /** Solo con `sin_dato` por vigencia vencida. */
  razon: RazonEstadoMotor | null;
}

export interface EntradaEstadoMotor {
  /** `io_data` del punto, ya validado (clave = AVL ID en texto). */
  io: Readonly<Record<string, number>>;
  /** Velocidad GPS del punto, km/h. */
  velocidadKmh: number | null;
  timestampDevice: Date;
  ahora: Date;
}

/** Sobre esta velocidad GPS el camión anda, así que el motor gira. */
export const MOTOR_VELOCIDAD_MOVIMIENTO_KMH = 5;
/** Alternador cargando en un sistema de 24 V (voltaje entre 18 y 32 V). */
export const MOTOR_CARGA_24V_MV = 27_000;
/** Alternador cargando en un sistema de 12 V (voltaje entre 9 y 18 V). */
export const MOTOR_CARGA_12V_MV = 13_500;
/** Con el contacto puesto el equipo reporta cada 30 s (p99 156 s). */
export const MOTOR_VIGENCIA_CONTACTO_S = 5 * 60;
/** Apagado, el equipo reporta hasta una vez por hora. */
export const MOTOR_VIGENCIA_APAGADO_S = 65 * 60;

const SIN_DATO: EstadoMotorResuelto = { estado: 'sin_dato', fuente: null, razon: null };

export function resolverEstadoMotor(entrada: EntradaEstadoMotor): EstadoMotorResuelto {
  const resuelto = estadoDelPunto(entrada.io, entrada.velocidadKmh);
  if (resuelto.estado === 'sin_dato') {
    return resuelto;
  }
  const edadS = (entrada.ahora.getTime() - entrada.timestampDevice.getTime()) / 1000;
  const vigenciaS =
    resuelto.estado === 'apagado' ? MOTOR_VIGENCIA_APAGADO_S : MOTOR_VIGENCIA_CONTACTO_S;
  if (edadS > vigenciaS) {
    return { estado: 'sin_dato', fuente: null, razon: 'sin_reporte_reciente' };
  }
  return resuelto;
}

function estadoDelPunto(
  io: Readonly<Record<string, number>>,
  velocidadKmh: number | null,
): EstadoMotorResuelto {
  const rpm = io[String(AVL_ID_CAN.CAN_ENGINE_RPM)];
  const ignicion = io[String(AVL_ID.IGNITION)];
  const voltajeMv = io[String(AVL_ID.EXTERNAL_VOLTAGE)];
  const cargando = voltajeMv !== undefined && alternadorCargando(voltajeMv);
  // RPM 0 no prueba que el motor esté detenido: hay adaptadores que mandan 0
  // con el motor girando. Solo cuenta RPM > 0, y con la llave en 0 solo si el
  // alternador carga (`.specs/motor-rpm-llave-apagada`): el CAN puede dejar la
  // última RPM pegada tras apagar (FHJS10, 703 con 0 V), mientras que KZXB64,
  // sin la llave conectada, gira con la llave en 0 y el alternador cargando.
  if (rpm !== undefined && rpm > 0 && (ignicion !== 0 || cargando)) {
    return { estado: 'en_marcha', fuente: 'rpm', razon: null };
  }
  if (velocidadKmh !== null && velocidadKmh > MOTOR_VELOCIDAD_MOVIMIENTO_KMH) {
    return { estado: 'en_marcha', fuente: 'movimiento', razon: null };
  }
  // La llave en 0 va antes que el voltaje: recién apagado, el voltaje tarda
  // en bajar (KZBB26 apagado con 28,4 V).
  if (ignicion === 0) {
    return { estado: 'apagado', fuente: 'ignicion', razon: null };
  }
  if (cargando) {
    return { estado: 'en_marcha', fuente: 'voltaje', razon: null };
  }
  if (ignicion === 1) {
    return { estado: 'contacto_puesto', fuente: 'ignicion', razon: null };
  }
  return SIN_DATO;
}

function alternadorCargando(voltajeMv: number): boolean {
  if (voltajeMv >= 18_000 && voltajeMv <= 32_000) {
    return voltajeMv >= MOTOR_CARGA_24V_MV;
  }
  if (voltajeMv >= 9_000 && voltajeMv < 18_000) {
    return voltajeMv >= MOTOR_CARGA_12V_MV;
  }
  return false;
}
