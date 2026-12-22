/**
 * @booster-ai/shared-schemas/avl-ids
 *
 * Catálogo de AVL IDs Teltonika FMC150 + interpretadores de unidades.
 * El parser binario (`@booster-ai/codec8-parser`) entrega entries
 * agnósticos `{ id, value, byteSize }`; este módulo los convierte a
 * objetos tipados con unidades canónicas Booster.
 *
 * Estructura por wave del rollout:
 *   - low-priority.ts               — 14 IDs Wave 2 Low Priority (Track B1)
 *   - interpret-low-priority.ts     — interpretador Low Priority
 *   - high-panic.ts                 — 10 IDs Wave 2 eventuales (Track B2)
 *   - event-router.ts               — routing de eventuales a Pub/Sub topics
 *   - dallas-temperature.ts         — IDs 72-75 Dallas Temperature (Wave 3)
 *   - interpret-dallas-temperature.ts — interpretador Dallas Temperature
 *
 * El parser binario sigue siendo agnóstico de IDs por diseño (ver
 * tipos.ts del codec8-parser): este package es donde reside la
 * **semántica**. Tanto `apps/telemetry-tcp-gateway` como
 * `apps/telemetry-processor` lo consumen.
 */

export {
  AVL_ID,
  LOW_PRIORITY_IDS,
  LOW_PRIORITY_RAW_SCHEMAS,
  type AvlIdLowPriority,
  ignitionRawSchema,
  movementRawSchema,
  sleepModeRawSchema,
  gsmSignalRawSchema,
  gnssStatusRawSchema,
  gnssPdopRawSchema,
  gnssHdopRawSchema,
  externalVoltageRawSchema,
  batteryVoltageRawSchema,
  batteryCurrentRawSchema,
  speedRawSchema,
  totalOdometerRawSchema,
  tripOdometerRawSchema,
  dataModeRawSchema,
  type IgnitionRaw,
  type MovementRaw,
  type SleepModeRaw,
  type GsmSignalRaw,
  type GnssStatusRaw,
  type GnssPdopRaw,
  type GnssHdopRaw,
  type ExternalVoltageRaw,
  type BatteryVoltageRaw,
  type BatteryCurrentRaw,
  type SpeedRaw,
  type TotalOdometerRaw,
  type TripOdometerRaw,
  type DataModeRaw,
} from './low-priority.js';

export {
  interpretLowPriority,
  toSignedInt16,
  type LowPriorityTelemetry,
  type LowPriorityInterpretResult,
  type MinimalIoEntry,
  type UnknownEntry,
  type InvalidEntry,
} from './interpret-low-priority.js';

export {
  AVL_ID_DALLAS,
  DALLAS_TEMPERATURE_IDS,
  DALLAS_TEMPERATURE_RAW_SCHEMAS,
  DALLAS_TEMPERATURE_MIN_C,
  DALLAS_TEMPERATURE_MAX_C,
  dallasTemperatureRawSchema,
  type AvlIdDallas,
  type DallasTemperatureRaw,
} from './dallas-temperature.js';

export {
  interpretDallasTemperature,
  type DallasTemperatureTelemetry,
  type DallasTemperatureInterpretResult,
} from './interpret-dallas-temperature.js';

export {
  AVL_ID_EVENT,
  EVENT_AVL_IDS,
  EVENT_RAW_SCHEMAS,
  type AvlIdEvent,
  crashRawSchema,
  unplugRawSchema,
  gnssJammingRawSchema,
  towingRawSchema,
  autoGeofenceRawSchema,
  excessiveIdlingRawSchema,
  greenDrivingRawSchema,
  overSpeedingRawSchema,
  tripRawSchema,
  geofenceZoneRawSchema,
  type CrashRaw,
  type UnplugRaw,
  type GnssJammingRaw,
  type TowingRaw,
  type AutoGeofenceRaw,
  type ExcessiveIdlingRaw,
  type GreenDrivingRaw,
  type OverSpeedingRaw,
  type TripRaw,
  type GeofenceZoneRaw,
} from './high-panic.js';

export {
  routeEvent,
  CHANNEL_TO_PUBSUB_TOPIC,
  type EventChannel,
  type EventPriority,
  type RoutedEvent,
  type RouteEventResult,
  type InvalidEventEntry,
} from './event-router.js';

export {
  AVL_ID_CAN,
  CAN_LVCAN_IDS,
  CAN_LVCAN_RAW_SCHEMAS,
  CAN_FUEL_LEVEL_L_SCALE,
  CAN_FUEL_CONSUMED_L_SCALE,
  CAN_MILEAGE_KM_SCALE,
  canVehicleSpeedRawSchema,
  canFuelLevelLRawSchema,
  canEngineRpmRawSchema,
  canFuelLevelPctRawSchema,
  canFuelConsumedRawSchema,
  canTotalMileageRawSchema,
  type AvlIdCan,
  type CanVehicleSpeedRaw,
  type CanFuelLevelLRaw,
  type CanEngineRpmRaw,
  type CanFuelLevelPctRaw,
  type CanFuelConsumedRaw,
  type CanTotalMileageRaw,
} from './can-lvcan.js';

export {
  interpretCanLvcan,
  type CanLvcanTelemetry,
  type CanLvcanInterpretResult,
} from './interpret-can-lvcan.js';

export {
  extraerCapacidadesMaximas,
  type CapacidadesEquipo,
  type CapacidadCan,
  type DetalleEquipo,
  type RangoDallas,
} from './equipo-telemetria.js';

export {
  resolverEstadoMotor,
  MOTOR_VELOCIDAD_MOVIMIENTO_KMH,
  MOTOR_CARGA_24V_MV,
  MOTOR_CARGA_12V_MV,
  MOTOR_VIGENCIA_CONTACTO_S,
  MOTOR_VIGENCIA_APAGADO_S,
  type EstadoMotor,
  type FuenteEstadoMotor,
  type RazonEstadoMotor,
  type EstadoMotorResuelto,
  type EntradaEstadoMotor,
} from './estado-motor.js';
export { AVL_ID_SALUD_MOTOR } from './salud-motor.js';
