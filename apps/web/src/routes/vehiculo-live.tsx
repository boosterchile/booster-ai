import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { Activity, Cloud, Fuel, Gauge, Power, Thermometer } from 'lucide-react';
import type { ReactNode } from 'react';
import { ProtectedRoute } from '../components/ProtectedRoute.js';
import { LiveTrackingScreen } from '../components/map/LiveTrackingScreen.js';
import { api } from '../lib/api-client.js';
import { formatoDecimal } from '../lib/formato-decimal.js';
import { ageSeconds, formatAge } from '../lib/freshness.js';

/**
 * /app/vehiculos/:id/live — pantalla full-screen estilo Uber.
 *
 * Solo accesible si el user es de la empresa dueña del vehículo (el
 * endpoint /vehiculos/:id/ubicacion ya tiene ownership check).
 *
 * Polling: 15s (más agresivo que /vehiculos/:id detail porque el contexto
 * de uso es ver-en-tiempo-real, no editar).
 */
interface UbicacionResponse {
  vehicle_id: string;
  plate: string;
  teltonika_imei: string | null;
  ubicacion: {
    timestamp_device: string;
    latitude: number | null;
    longitude: number | null;
    altitude_m: number | null;
    angle_deg: number | null;
    satellites: number | null;
    speed_kmh: number | null;
    priority: number;
    /**
     * W3 — 2º sensor por envío (IO 72 Dallas, FMC150). `null` explícito si
     * el punto no trae IO 72, el valor es inválido, o la fuente es el
     * fallback browser_gps (sin sensores). Ver apps/api/src/routes/vehiculos.ts.
     */
    temperatura_c: number | null;
    temperatura_registrada_en: string | null;
    /**
     * Sanity de varianza (migración 0051): `true` si el vehículo tiene
     * `tiene_sensor_temperatura` pero IO 72 es 0 constante (instalación fallida /
     * sonda desconectada). NO es alerta — hint de ops. Espejo MANUAL del DTO en
     * apps/api/src/routes/vehiculos.ts (resolverTemperaturaCarga).
     */
    temperatura_sensor_sospechoso: boolean;
    /**
     * W4 — CAN LVCAN en vivo (81 vehicle speed km/h, 85 engine RPM, 89 fuel
     * level %). `null` si el ping no trae CAN (motor apagado / sin adaptador
     * CAN / fuente browser_gps). Espejo MANUAL del DTO en
     * apps/api/src/routes/vehiculos.ts (extractCan).
     */
    can_speed_kmh: number | null;
    rpm: number | null;
    fuel_pct: number | null;
    /**
     * Temperatura AMBIENTE del lugar donde está el vehículo (Google Weather
     * API, cacheada server-side por celda geográfica, TTL 30 min; NO se
     * persiste — ToS Maps Platform). Distinta de `temperatura_c` (sensor Dallas
     * de la CARGA). `null` si el proveedor está off o la API falló. Espejo
     * MANUAL del DTO en apps/api/src/routes/vehiculos.ts.
     */
    temperatura_ambiente_c: number | null;
    /**
     * Estado del motor del último punto (`.specs/indicador-motor-en-vivo`).
     * Espejo MANUAL de `EstadoMotorResuelto` (shared-schemas). Opcional para
     * no romper si responde un api anterior durante un deploy.
     */
    motor?: MotorDto;
  };
}

interface MotorDto {
  estado: 'en_marcha' | 'contacto_puesto' | 'apagado' | 'sin_dato';
  fuente: 'rpm' | 'movimiento' | 'voltaje' | 'ignicion' | null;
  razon: 'sin_reporte_reciente' | null;
}

const TEXTO_ESTADO_MOTOR: Record<MotorDto['estado'], string> = {
  en_marcha: 'En marcha',
  contacto_puesto: 'Contacto puesto',
  apagado: 'Apagado',
  sin_dato: 'Sin dato',
};

const COLOR_ESTADO_MOTOR: Record<MotorDto['estado'], string> = {
  en_marcha: 'text-success-700',
  contacto_puesto: 'text-amber-700',
  apagado: 'text-neutral-700',
  sin_dato: 'text-neutral-700',
};

const TEXTO_FUENTE_MOTOR: Record<NonNullable<MotorDto['fuente']>, string> = {
  rpm: 'según las RPM',
  movimiento: 'según la velocidad',
  voltaje: 'según el voltaje',
  ignicion: 'según la llave',
};

/**
 * Stat «Motor»: en marcha (verde, con punto), contacto puesto (ámbar),
 * apagado o sin dato (gris). Debajo, de dónde sale el estado (D4 de la spec).
 */
function MotorStat({ motor }: { motor: MotorDto | undefined }) {
  const estado = motor?.estado ?? 'sin_dato';
  const texto =
    estado === 'sin_dato' && motor?.razon === 'sin_reporte_reciente'
      ? 'Sin dato reciente'
      : TEXTO_ESTADO_MOTOR[estado];
  const fuente = motor?.fuente ? TEXTO_FUENTE_MOTOR[motor.fuente] : null;
  return (
    <div className="flex flex-1 flex-col" data-testid="motor-stat" data-estado={estado}>
      <div className="flex items-center gap-1 text-neutral-500 text-xs uppercase tracking-wide">
        <Power className="h-4 w-4" aria-hidden />
        Motor
      </div>
      <div
        className={`mt-0.5 flex items-center gap-1.5 font-semibold text-lg ${COLOR_ESTADO_MOTOR[estado]}`}
      >
        {estado === 'en_marcha' ? (
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-success-500" aria-hidden />
        ) : null}
        {texto}
      </div>
      {fuente ? <div className="text-neutral-500 text-xs">{fuente}</div> : null}
    </div>
  );
}

/**
 * Stat "Temperatura" del bottomExtra de LiveTrackingScreen. `null` se
 * muestra como "Sin dato" explícito — nunca se oculta el stat completo,
 * porque la ausencia de sensor de temperatura es información relevante
 * para el transportista (ej. sensor Dallas desconectado en tránsito).
 */
function TemperaturaStat({
  temperaturaC,
  temperaturaRegistradaEn,
  sospechoso,
}: {
  temperaturaC: number | null;
  temperaturaRegistradaEn: string | null;
  sospechoso: boolean;
}) {
  const ageLabel = formatAge(ageSeconds(temperaturaRegistradaEn));
  return (
    <div className="flex flex-1 flex-col">
      <div className="flex items-center gap-1 text-neutral-500 text-xs uppercase tracking-wide">
        <Thermometer className="h-4 w-4" aria-hidden />
        Temp. carga
      </div>
      <div className="mt-0.5 font-semibold text-lg text-neutral-700">
        {temperaturaC != null ? (
          <>
            {formatoDecimal(temperaturaC, { min: 1, max: 1 })} °C{' '}
            <span className="font-normal text-neutral-500 text-xs">{ageLabel ?? '—'}</span>
            {sospechoso ? (
              <span
                className="font-normal text-danger-600 text-xs"
                data-testid="temp-sensor-sospechoso"
              >
                {' '}
                ⚠ revisar sensor
              </span>
            ) : null}
          </>
        ) : (
          'Sin dato'
        )}
      </div>
    </div>
  );
}

/**
 * W4 — Stat CAN LVCAN del `bottomExtra` (fuel %, RPM, velocidad CAN). Mismo
 * molde visual que `TemperaturaStat`. `null` (motor apagado / sin CAN) se
 * muestra como "Sin dato" explícito, nunca se oculta — la ausencia de CAN es
 * información relevante (vehículo apagado o adaptador CAN desconectado).
 */
function CanStat({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string | null;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <div className="flex items-center gap-1 text-neutral-500 text-xs uppercase tracking-wide">
        {icon}
        {label}
      </div>
      <div className="mt-0.5 font-semibold text-lg text-neutral-700">{value ?? 'Sin dato'}</div>
    </div>
  );
}

export function VehiculoLiveRoute() {
  return (
    <ProtectedRoute meRequirement="require-onboarded">
      {(ctx) => {
        if (ctx.kind !== 'onboarded') {
          return null;
        }
        return <VehiculoLivePage />;
      }}
    </ProtectedRoute>
  );
}

function VehiculoLivePage() {
  const { id } = useParams({ strict: false }) as { id: string };

  const ubicacionQ = useQuery({
    queryKey: ['vehiculos', id, 'ubicacion'],
    queryFn: async () => {
      try {
        return await api.get<UbicacionResponse>(`/vehiculos/${id}/ubicacion`);
      } catch {
        return null;
      }
    },
    refetchInterval: 15_000,
  });

  return (
    <LiveTrackingScreen
      title={ubicacionQ.data?.plate ? `${ubicacionQ.data.plate} · En vivo` : 'Vehículo en vivo'}
      subtitle={
        ubicacionQ.data?.teltonika_imei
          ? `IMEI ${ubicacionQ.data.teltonika_imei}`
          : 'Sin Teltonika asociado'
      }
      backTo={`/app/vehiculos/${id}`}
      latitude={ubicacionQ.data?.ubicacion.latitude ?? null}
      longitude={ubicacionQ.data?.ubicacion.longitude ?? null}
      speedKmh={ubicacionQ.data?.ubicacion.speed_kmh ?? null}
      angleDeg={ubicacionQ.data?.ubicacion.angle_deg ?? null}
      timestampDevice={ubicacionQ.data?.ubicacion.timestamp_device ?? null}
      isLoading={ubicacionQ.isLoading}
      isFetching={ubicacionQ.isFetching}
      onRefresh={() => void ubicacionQ.refetch()}
      bottomExtra={
        ubicacionQ.data ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <MotorStat motor={ubicacionQ.data.ubicacion.motor} />
              <TemperaturaStat
                temperaturaC={ubicacionQ.data.ubicacion.temperatura_c}
                temperaturaRegistradaEn={ubicacionQ.data.ubicacion.temperatura_registrada_en}
                sospechoso={ubicacionQ.data.ubicacion.temperatura_sensor_sospechoso}
              />
              <CanStat
                icon={<Fuel className="h-4 w-4" aria-hidden />}
                label="Combustible"
                value={
                  ubicacionQ.data.ubicacion.fuel_pct != null
                    ? `${ubicacionQ.data.ubicacion.fuel_pct} %`
                    : null
                }
              />
              <CanStat
                icon={<Gauge className="h-4 w-4" aria-hidden />}
                label="RPM"
                value={
                  ubicacionQ.data.ubicacion.rpm != null ? `${ubicacionQ.data.ubicacion.rpm}` : null
                }
              />
              <CanStat
                icon={<Activity className="h-4 w-4" aria-hidden />}
                label="Vel. CAN"
                value={
                  ubicacionQ.data.ubicacion.can_speed_kmh != null
                    ? `${ubicacionQ.data.ubicacion.can_speed_kmh} km/h`
                    : null
                }
              />
              {/* Temperatura AMBIENTE (Google Weather) — distinta de "Temperatura"
                  de carga (Dallas). El operador no las confunde: label + icono nube. */}
              <CanStat
                icon={<Cloud className="h-4 w-4" aria-hidden />}
                label="Temp. ambiente"
                value={
                  ubicacionQ.data.ubicacion.temperatura_ambiente_c != null
                    ? `${formatoDecimal(ubicacionQ.data.ubicacion.temperatura_ambiente_c, { min: 1, max: 1 })} °C`
                    : null
                }
              />
            </div>
            {/* Atribución obligatoria de Google Maps Platform (Weather API). */}
            <p className="text-[10px] text-neutral-400" data-testid="clima-atribucion">
              Powered by Google · Source: Includes weather data from Google
            </p>
          </div>
        ) : undefined
      }
    />
  );
}
