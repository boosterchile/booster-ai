import { z } from 'zod';

/**
 * Lo que espera a alguien de Booster, para el Inicio del panel de
 * administración (`.specs/frente10-panel-pendientes`). Lo entrega
 * `GET /admin/plataforma/pendientes`: una entrada por tipo, siempre todas y en
 * el orden de `TIPOS_PENDIENTE_PANEL`.
 */
export const TIPOS_PENDIENTE_PANEL = [
  'solicitudes_acceso',
  'invitaciones_por_vencer',
  'camiones_sin_lectura',
  'equipos_sin_vehiculo',
  'solicitudes_booster',
  'desistimientos_por_resolver',
  'desviaciones_por_revisar',
] as const;
export const tipoPendientePanelSchema = z.enum(TIPOS_PENDIENTE_PANEL);
export type TipoPendientePanel = z.infer<typeof tipoPendientePanelSchema>;

/** Una invitación cuenta como «por vencer» si vence dentro de estos días. */
export const DIAS_INVITACION_POR_VENCER = 7;

/** De dónde sale una invitación sin usar; dice en qué pantalla se reenvía. */
export const ORIGENES_INVITACION_PANEL = [
  'enlace_alta',
  'codigo_personal',
  'codigo_empresa',
  'correo_personal',
  'correo_stakeholder',
] as const;
export const origenInvitacionPanelSchema = z.enum(ORIGENES_INVITACION_PANEL);
export type OrigenInvitacionPanel = z.infer<typeof origenInvitacionPanelSchema>;

export const pendientePanelSchema = z.object({
  tipo: tipoPendientePanelSchema,
  cantidad: z.number().int().min(0),
  /** Cuándo empezó a esperar el más antiguo. Null sin pendientes y en las invitaciones. */
  desde: z.string().nullable(),
  /** Solo en las invitaciones: el vencimiento más próximo. */
  vence_en: z.string().nullable(),
  /** Solo en las invitaciones: el origen de la que vence primero. */
  origen_proximo: origenInvitacionPanelSchema.nullable(),
});
export type PendientePanel = z.infer<typeof pendientePanelSchema>;

export const pendientesPanelSchema = z.object({
  calculado_en: z.string(),
  pendientes: z.array(pendientePanelSchema),
});
export type PendientesPanel = z.infer<typeof pendientesPanelSchema>;

const HORA_MS = 3_600_000;
const DIA_MS = 24 * HORA_MS;

/** «3 días», «1 hora», «menos de una hora»: un lapso en palabras, hacia abajo. */
export function lapsoEnPalabras(ms: number): string {
  const lapso = Math.max(0, ms);
  if (lapso >= DIA_MS) {
    const dias = Math.floor(lapso / DIA_MS);
    return dias === 1 ? '1 día' : `${dias} días`;
  }
  if (lapso >= HORA_MS) {
    const horas = Math.floor(lapso / HORA_MS);
    return horas === 1 ? '1 hora' : `${horas} horas`;
  }
  return 'menos de una hora';
}
