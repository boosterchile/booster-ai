import { z } from 'zod';
import { ApiError, api } from './api-client.js';
import { reportError } from './error-reporting.js';

/**
 * Lecturas que comparten clave de TanStack Query con la pantalla dueña.
 * `queryFn` devuelve la forma que esa pantalla guarda. El inicio y los
 * badges del sidebar derivan con `select` y no reemplazan el valor.
 */

const ofertasSchema = z.object({
  offers: z.array(
    z
      .object({
        expires_at: z.string(),
        proposed_price_clp: z.number().nullish(),
        trip_request: z
          .object({
            origin_address_raw: z.string().optional(),
            destination_address_raw: z.string().optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough(),
  ),
});

const asignacionesSchema = z.object({
  assignments: z.array(
    z
      .object({
        id: z.string().optional(),
        status: z.string(),
        driver: z
          .object({
            user_id: z.string(),
            full_name: z.string().nullish(),
          })
          .passthrough()
          .nullable(),
        vehicle: z
          .object({
            plate: z.string().nullable(),
          })
          .passthrough()
          .nullish(),
        trip: z
          .object({
            pickup_window_start: z.string().nullable(),
            origin: z.object({ address_raw: z.string() }).passthrough(),
            destination: z.object({ address_raw: z.string() }).passthrough().optional(),
          })
          .passthrough(),
      })
      .passthrough(),
  ),
});

/** Estados del cálculo único de documentos (`calcularDocumental`). */
const docEstadoSchema = z.enum([
  'vencido',
  'faltante',
  'sin_fecha',
  'sin_archivo',
  'por_vencer',
  'vigente',
]);

const cumplimientoSchema = z.object({
  resumen: z
    .object({
      vencidos: z.number(),
      por_vencer_30d: z.number(),
      /** Todo documento no vigente: la cifra «documentos pendientes». */
      total_pendientes: z.number(),
    })
    .passthrough(),
  vehiculos: z.array(
    z
      .object({
        plate: z.string(),
        tipo: z.string(),
        estado: docEstadoSchema,
      })
      .passthrough(),
  ),
  conductores: z.array(
    z
      .object({
        full_name: z.string(),
        tipo: z.string(),
        estado: docEstadoSchema,
      })
      .passthrough(),
  ),
});

const flotaSchema = z.object({
  fleet: z.array(
    z
      .object({
        id: z.string().optional(),
        plate: z.string(),
        teltonika_imei: z.string().nullish(),
        teltonika_source: z.enum(['own', 'mirror', 'browser_gps']).nullish(),
        status: z.enum(['activo', 'mantenimiento', 'retirado']).optional(),
        position: z
          .object({
            timestamp_device: z.string().nullish(),
            latitude: z.number().nullish(),
            longitude: z.number().nullish(),
          })
          .passthrough()
          .nullish(),
      })
      .passthrough(),
  ),
});

const conductoresSchema = z.object({
  conductores: z.array(z.object({ id: z.string() }).passthrough()),
});

/**
 * Por qué no validó una respuesta, sin su contenido: el tipo del payload
 * y la ruta y el mensaje del primer issue de zod. La ruta son claves del
 * esquema e índices; el mensaje de zod nombra el tipo recibido y lo que el
 * esquema esperaba (tipo u opciones del enum), nunca el valor recibido.
 */
export interface DiagnosticoRespuesta {
  tipoPayload: string;
  ruta: string;
  detalle: string;
}

/**
 * El diagnóstico va también en el `message`: el scrub de ADR-074 solo deja
 * salir a Sentry el tipo y el mensaje de la excepción, no contextos propios.
 */
export class RespuestaInvalidaError extends Error {
  override readonly name = 'RespuestaInvalidaError';
  readonly diagnostico: DiagnosticoRespuesta;

  constructor(mensaje: string, diagnostico: DiagnosticoRespuesta) {
    super(
      `${mensaje}: payload ${diagnostico.tipoPayload}; ${diagnostico.ruta}: ${diagnostico.detalle}`,
    );
    this.diagnostico = diagnostico;
  }
}

function tipoDePayload(raw: unknown): string {
  if (raw === null) {
    return 'null';
  }
  if (Array.isArray(raw)) {
    return 'array';
  }
  return typeof raw;
}

function parsear<T>(schema: z.ZodType<T>, raw: unknown, mensaje: string): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new RespuestaInvalidaError(mensaje, {
      tipoPayload: tipoDePayload(raw),
      ruta: issue && issue.path.length > 0 ? issue.path.join('.') : '(raíz)',
      detalle: issue?.message ?? 'sin detalle',
    });
  }
  return parsed.data;
}

export type OfertasCache = z.infer<typeof ofertasSchema>;
export type AsignacionCache = z.infer<typeof asignacionesSchema>['assignments'][number];
export type CumplimientoCache = z.infer<typeof cumplimientoSchema>;
export type FlotaCache = z.infer<typeof flotaSchema>['fleet'][number];
export type ConductorCache = z.infer<typeof conductoresSchema>['conductores'][number];

/** Misma forma que `useOffersMine`: `{ offers }`, no el arreglo pelado. */
export async function fetchOfertasPendientes(init: RequestInit): Promise<OfertasCache> {
  const raw = await api.get<unknown>('/offers/mine?status=pendiente', init);
  return parsear(ofertasSchema, raw, 'respuesta de ofertas inválida');
}

/** Misma forma que `/app/servicios`: el arreglo `assignments`. */
export async function fetchAsignaciones(init: RequestInit): Promise<AsignacionCache[]> {
  const raw = await api.get<unknown>('/assignments', init);
  return parsear(asignacionesSchema, raw, 'respuesta de servicios inválida').assignments;
}

/** Misma forma que `/app/cumplimiento`: la respuesta cruda. */
export async function fetchCumplimiento(init: RequestInit): Promise<CumplimientoCache> {
  const raw = await api.get<unknown>('/cumplimiento', init);
  return parsear(cumplimientoSchema, raw, 'respuesta de cumplimiento inválida');
}

/** Misma forma que `/app/flota`: el arreglo `fleet`, con `position`. */
export async function fetchFlota(init: RequestInit): Promise<FlotaCache[]> {
  const raw = await api.get<unknown>('/vehiculos/flota', init);
  return parsear(flotaSchema, raw, 'respuesta de flota inválida').fleet;
}

/** Misma forma que `/app/conductores`: el arreglo `conductores`. */
export async function fetchConductores(init: RequestInit): Promise<ConductorCache[]> {
  const raw = await api.get<unknown>('/conductores', init);
  return parsear(conductoresSchema, raw, 'respuesta de conductores inválida').conductores;
}

/**
 * Estado de Cobra hoy para el Inicio. No comparte la clave ni la forma del
 * historial: un 503 o un cuerpo inválido no pueden tumbar el resto.
 * `enabled: false` (flag apagado, 200) y el 503 histórico significan lo mismo.
 */
export type CobraHoyLeido = 'apagado' | 'error' | 'disponible';

const cobraHoyApagadoSchema = z.object({ enabled: z.literal(false) }).passthrough();
const cobraHoyActivoSchema = z.union([
  z.object({ enabled: z.literal(true) }).passthrough(),
  z.object({ adelantos: z.array(z.unknown()) }).passthrough(),
]);

export function interpretarCobraHoy(raw: unknown): CobraHoyLeido {
  if (cobraHoyApagadoSchema.safeParse(raw).success) {
    return 'apagado';
  }
  if (cobraHoyActivoSchema.safeParse(raw).success) {
    return 'disponible';
  }
  reportError(new Error('respuesta de cobra hoy inválida'));
  return 'error';
}

export async function fetchEstadoCobraHoy(init: RequestInit): Promise<CobraHoyLeido> {
  try {
    const raw = await api.get<unknown>('/me/cobra-hoy/historial', init);
    return interpretarCobraHoy(raw);
  } catch (error) {
    if (error instanceof ApiError && error.status === 503) {
      return 'apagado';
    }
    reportError(error);
    return 'error';
  }
}
