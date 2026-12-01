import { z } from 'zod';
import { cargoTypeSchema } from './domain/cargo-request.js';
import { type RegionCode, regionCodeSchema } from './primitives/chile.js';
import { comunasDeRegion } from './primitives/comunas-chile.js';

/**
 * Schema del body POST /trip-requests.
 *
 * Es la creación canónica de una carga (vs `whatsapp_intake_drafts` que es
 * el flow legacy anónimo del bot). El shipper autenticado pasa todos los
 * datos en una sola request; el handler:
 *   1. Crea trip_request con shipper_empresa_id = activeMembership.empresa.id
 *   2. Cambia status a 'pending_match' inmediatamente
 *   3. Dispara matching engine que genera offers a carriers candidatos
 *
 * Slice B.5: scoring geográfico reducido a "carrier tiene zona pickup que
 * cubre la región origen". Slice posterior agregará comuna, distancia desde
 * base, ratings, historial.
 */

/** Mínimo de caracteres para una dirección razonable (calle + altura o nombre). */
const MIN_ADDRESS_LENGTH = 5;

/**
 * Lead time mínimo entre `start_at` y `now()`. 30 minutos da margen para
 * matching + notificación a transportista, sin frustrar al shipper que
 * está cargando algo "para ahora".
 */
const MIN_PICKUP_LEAD_MS = 30 * 60 * 1000;

/**
 * Ventana máxima entre `start_at` y `end_at`. 30 días es generoso para
 * cargas planificadas; previene errores tipo "1 año" por typo.
 */
const MAX_PICKUP_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const addressSchema = z
  .string()
  .trim()
  .min(MIN_ADDRESS_LENGTH, 'Ingresa una dirección (mínimo 5 caracteres)')
  .max(500, 'La dirección es demasiado larga');

/**
 * Región obligatoria con mensaje en español. El enum pelado responde en
 * inglés con la lista completa de códigos cuando el select queda en «».
 */
const regionRequeridaSchema = z.string().transform((valor, ctx): RegionCode => {
  const parsed = regionCodeSchema.safeParse(valor);
  if (!parsed.success) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Selecciona una región' });
    return z.NEVER;
  }
  return parsed.data;
});

const latitudSchema = z.number().finite().gte(-90).lte(90);
const longitudSchema = z.number().finite().gte(-180).lte(180);

/** Caja de Chile continental, Pascua y el extremo sur. Fuera de esto no es un punto del viaje. */
const CHILE_LAT_MIN = -56;
const CHILE_LAT_MAX = -17;
const CHILE_LNG_MIN = -110;
const CHILE_LNG_MAX = -66;

/**
 * Un extremo del viaje. `comuna_code` es el CUT/INE (5 dígitos) cuando el
 * selector lo conoce; se mantiene string ≤ 10 para no cerrarle la puerta a
 * un cliente que ya mande otro código corto. Lat/lng van juntas o no van:
 * el pin, la sugerencia o el link las llenan. Sin ellas el viaje se crea
 * igual y, en el origen, Routes API sigue como respaldo.
 */
export const lugarSchema = z
  .object({
    address_raw: addressSchema,
    region_code: regionRequeridaSchema,
    comuna_code: z.string().trim().min(1).max(10).optional(),
    latitude: latitudSchema.optional(),
    longitude: longitudSchema.optional(),
  })
  .superRefine((lugar, ctx) => {
    const tieneLat = lugar.latitude !== undefined;
    const tieneLng = lugar.longitude !== undefined;
    if (tieneLat !== tieneLng) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [tieneLat ? 'longitude' : 'latitude'],
        message: 'Latitud y longitud van juntas',
      });
      return;
    }
    if (tieneLat && tieneLng && lugar.latitude !== undefined && lugar.longitude !== undefined) {
      if (lugar.latitude === 0 || lugar.longitude === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['latitude'],
          message: 'Coordenadas no válidas',
        });
        return;
      }
      if (
        lugar.latitude < CHILE_LAT_MIN ||
        lugar.latitude > CHILE_LAT_MAX ||
        lugar.longitude < CHILE_LNG_MIN ||
        lugar.longitude > CHILE_LNG_MAX
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['latitude'],
          message: 'El punto tiene que estar en Chile',
        });
      }
    }
    if (
      lugar.comuna_code !== undefined &&
      !comunasDeRegion(lugar.region_code).some((comuna) => comuna.code === lugar.comuna_code)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['comuna_code'],
        message: 'La comuna no pertenece a la región',
      });
    }
  });

/**
 * Ventana de recogida. El bot WhatsApp manda raw text; aquí esperamos ISO
 * 8601 datetimes parseados por el cliente. Si solo hay fecha, ambos campos
 * comparten valor (rango = día completo). Reglas:
 *   - `start_at` debe ser futuro con margen (`MIN_PICKUP_LEAD_MS`).
 *   - `end_at` debe ser estrictamente posterior a `start_at`.
 *   - El rango total no puede exceder `MAX_PICKUP_WINDOW_MS` (30 días).
 * Se reutiliza en la propuesta de cambio (`cambio-carga`).
 */
export const pickupWindowSchema = z
  .object({
    start_at: z.string().datetime(),
    end_at: z.string().datetime(),
  })
  .superRefine((ventana, ctx) => {
    const startMs = Date.parse(ventana.start_at);
    const endMs = Date.parse(ventana.end_at);

    // Z.string().datetime() ya validó formato; Date.parse no debería fallar.
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
      return;
    }

    if (startMs <= Date.now() + MIN_PICKUP_LEAD_MS - 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['start_at'],
        message: 'La ventana debe empezar al menos 30 minutos en el futuro',
      });
    }

    if (endMs <= startMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['end_at'],
        message: '"Hasta" debe ser estrictamente posterior a "Desde"',
      });
    } else if (endMs - startMs > MAX_PICKUP_WINDOW_MS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['end_at'],
        message: 'La ventana de pickup no puede exceder 30 días',
      });
    }
  });

/** Carga: tipo, peso, volumen y descripción. Se reutiliza en `cambio-carga`. */
export const cargoWeightKgSchema = z
  .number({ message: 'Ingresa el peso en kg' })
  .int('Ingresa el peso en kg')
  .positive('El peso tiene que ser mayor a 0')
  .max(100_000, 'El peso máximo es 100.000 kg');
export const cargoVolumeM3Schema = z.number().int().positive().max(200);
export const cargoDescriptionSchema = z.string().max(1_000);

/** editar-anular-cargas §12-P4 — topes de los datos libres de la carga. */
export const NOTAS_MAX = 1000;
export const REFERENCIA_MAX = 100;

/** Texto opcional al crear: sin espacios; vacío cuenta como ausente. */
function textoOpcionalCreacion(max: number) {
  return z
    .string()
    .trim()
    .max(max, `Hasta ${max} caracteres`)
    .optional()
    .transform((v) => (v ? v : undefined));
}

/**
 * Datos opcionales del destinatario. Se reutiliza en la edición de datos
 * libres (`cambio-carga`).
 */
export const consigneeSchema = z.object({
  /** Nombre legible del destinatario. Para mostrar en saludo del template. */
  name: z.string().trim().min(1).max(100).optional(),
  /**
   * Phone E.164 (con +). Validamos formato pero NO carrier-side —
   * Twilio rechazará al envío si el número no tiene WhatsApp.
   */
  phone_e164: z
    .string()
    .regex(/^\+\d{8,15}$/, 'Debe estar en formato E.164 (+56912345678)')
    .optional(),
  /**
   * seguimiento-por-correo — correo opcional. Si está, el link de
   * tracking también le llega por correo al asignar. Se guarda sin
   * espacios y en minúsculas.
   */
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Ingresa un correo válido, como nombre@empresa.cl')
    .max(254)
    .optional(),
});

/**
 * ADR-095 §1 — cómo se asigna la carga. Opcional: sin este bloque la carga es
 * automática, como siempre. El plazo y los invitados solo cuentan en las
 * formas en que el generador elige.
 */
export const INVITADOS_MAXIMO = 50;
export const PLAZO_ELECCION_MAXIMO_MINUTOS = 7 * 24 * 60;
export const asignacionInputSchema = z
  .object({
    forma: z.enum(['automatica', 'elijo_yo', 'pido_ofertas', 'directa']),
    /** Minutos para elegir desde la publicación. Sin valor: el plazo por defecto. */
    plazo_minutos: z
      .number()
      .int('El plazo va en minutos enteros')
      .min(30, 'El plazo mínimo es de 30 minutos')
      .max(PLAZO_ELECCION_MAXIMO_MINUTOS, 'El plazo máximo es de 7 días')
      .optional(),
    /** A cuántos transportistas se invita, o `todos` los que cumplen. Sin valor: 5. */
    invitados: z
      .union([
        z.number().int().min(1, 'Invita al menos a uno').max(INVITADOS_MAXIMO),
        z.literal('todos'),
      ])
      .optional(),
    /** Solo en `directa`: la empresa transportista invitada. */
    transportista_empresa_id: z.string().uuid().optional(),
    /** Solo en `directa`: a qué forma pasa la carga si el invitado no acepta. */
    si_no_acepta: z.enum(['automatica', 'elijo_yo']).optional(),
    /**
     * Solo en `pido_ofertas`: lo más que el generador está dispuesto a pagar
     * por el viaje, sin IVA. Sin valor, las ofertas no tienen tope.
     */
    precio_maximo_clp: z
      .number()
      .int('El precio máximo va en pesos enteros')
      .positive('El precio máximo debe ser mayor que 0')
      .optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.forma !== 'directa' && (v.transportista_empresa_id || v.si_no_acepta)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El transportista invitado solo va en la forma directa',
        path: ['forma'],
      });
    }
    if (v.forma !== 'pido_ofertas' && v.precio_maximo_clp !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El precio máximo solo va cuando pides ofertas',
        path: ['precio_maximo_clp'],
      });
    }
  });
export type AsignacionInput = z.infer<typeof asignacionInputSchema>;

export const tripRequestCreateInputSchema = z.object({
  /** Origen — donde se recoge la carga. */
  origin: lugarSchema,
  /** Destino — donde se entrega. */
  destination: lugarSchema,
  cargo: z.object({
    cargo_type: cargoTypeSchema,
    /** Peso en kg. Filtra vehículos con capacidad menor. */
    weight_kg: cargoWeightKgSchema,
    volume_m3: cargoVolumeM3Schema.optional(),
    description: cargoDescriptionSchema.optional(),
  }),
  /** Ventana de recogida (reglas en `pickupWindowSchema`). */
  pickup_window: pickupWindowSchema,
  /** Precio sugerido por shipper en CLP. Null = pricing-engine sugiere. */
  proposed_price_clp: z.number().int().nonnegative().nullable(),
  /**
   * ADR-079 §2 — modalidad comercial (define la tasa de comisión).
   * `programada` exige contrato programado habilitado; default `spot`.
   */
  modalidad_carga: z.enum(['spot', 'programada']).default('spot'),
  /** ADR-095 §1 — forma de asignar. Se fija al publicar; la edición no la cambia. */
  asignacion: asignacionInputSchema.optional(),
  /**
   * Phase 5 PR-L3b — Datos opcionales del consignee (destinatario en
   * el lugar de entrega). Si están presentes:
   *   - El link público de tracking se envía DIRECTAMENTE al
   *     consignee vía WhatsApp al asignar (vs forwarding manual del
   *     shipper).
   *   - El destinatario aparece como rol abstracto en el chat
   *     conductor↔destinatario (futuro PR-L5).
   *
   * Opt-in deliberado: el shipper típico tiene la relación con el
   * consignee y prefiere NO compartir su número con plataforma —
   * solo quien quiere la experiencia "Uber-like" para su recipient
   * llena estos campos.
   */
  consignee: consigneeSchema.optional(),
  /** editar-anular-cargas §12-P4 — notas para el transportista y el conductor. */
  notes: textoOpcionalCreacion(NOTAS_MAX),
  /** editar-anular-cargas §12-P4 — referencia del generador (p. ej. su número de pedido). */
  reference: textoOpcionalCreacion(REFERENCIA_MAX),
});

export type TripRequestCreateInput = z.infer<typeof tripRequestCreateInputSchema>;

/**
 * Body de `PUT /trip-requests-v2/:id` (editar-anular-cargas §6.1): el mismo
 * formulario de creación, con sus reglas, incluidas notas y referencia.
 */
export const tripRequestEditInputSchema = tripRequestCreateInputSchema;
export type TripRequestEditInput = TripRequestCreateInput;

/**
 * Constantes exportadas para que el cliente (form) muestre el mismo
 * mensaje y el mismo lead-time sin duplicar lógica.
 */
export const TRIP_REQUEST_CREATE_LIMITS = {
  MIN_ADDRESS_LENGTH,
  MIN_PICKUP_LEAD_MS,
  MAX_PICKUP_WINDOW_MS,
} as const;
