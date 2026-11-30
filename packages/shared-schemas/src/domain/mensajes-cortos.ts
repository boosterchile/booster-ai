import { z } from 'zod';

/**
 * Mensajes cortos hacia quien conduce (`.specs/mensajes-cortos-conductor`,
 * rediseño frente 3). Quien genera la carga y quien la recibe eligen una
 * frase de esta lista cerrada; Booster se la lee por audio al conductor. No
 * hay texto libre ni respuesta: nada que moderar y ningún dato del conductor
 * sale hacia quien recibe. Tabla `mensajes_cortos_viaje` (migración 0096).
 */

export const REMITENTES_MENSAJE_CORTO = ['generador', 'destinatario'] as const;
export const remitenteMensajeCortoSchema = z.enum(REMITENTES_MENSAJE_CORTO);
export type RemitenteMensajeCorto = z.infer<typeof remitenteMensajeCortoSchema>;

export const CODIGOS_MENSAJE_CORTO = [
  'porton_trasero',
  'preguntar_al_llegar',
  'esperar_en_porteria',
  'recibo_hasta',
] as const;
export const codigoMensajeCortoSchema = z.enum(CODIGOS_MENSAJE_CORTO);
export type CodigoMensajeCorto = z.infer<typeof codigoMensajeCortoSchema>;

/** Horas que acepta `recibo_hasta`: cada 30 minutos, de 08:00 a 22:00. */
export const HORAS_MENSAJE_CORTO: readonly string[] = Array.from({ length: 29 }, (_, i) => {
  const minutos = 8 * 60 + i * 30;
  const hh = String(Math.floor(minutos / 60)).padStart(2, '0');
  const mm = String(minutos % 60).padStart(2, '0');
  return `${hh}:${mm}`;
});

interface DefinicionMensajeCorto {
  /** `{hora}` se reemplaza por la hora elegida. */
  texto: Record<RemitenteMensajeCorto, string>;
  /** Cómo se nombra el botón para quien lo envía. */
  etiqueta: Record<RemitenteMensajeCorto, string>;
  requiereHora: boolean;
}

export const MENSAJES_CORTOS: Record<CodigoMensajeCorto, DefinicionMensajeCorto> = {
  porton_trasero: {
    texto: {
      generador: 'Recibimos por el portón de atrás.',
      destinatario: 'Recibo por el portón de atrás.',
    },
    etiqueta: {
      generador: 'Recibimos por el portón de atrás',
      destinatario: 'Recibo por el portón de atrás',
    },
    requiereHora: false,
  },
  preguntar_al_llegar: {
    texto: {
      generador: 'Al llegar, pregunta por quien recibe.',
      destinatario: 'Pregunta por mí al llegar.',
    },
    etiqueta: {
      generador: 'Que pregunte por quien recibe',
      destinatario: 'Pregunta por mí al llegar',
    },
    requiereHora: false,
  },
  esperar_en_porteria: {
    texto: {
      generador: 'Espera en la portería; salen a recibirte.',
      destinatario: 'Espera en la portería; salgo a recibirte.',
    },
    etiqueta: {
      generador: 'Que espere en la portería',
      destinatario: 'Espera en la portería',
    },
    requiereHora: false,
  },
  recibo_hasta: {
    texto: {
      generador: 'Hoy recibimos hasta las {hora}.',
      destinatario: 'Hoy recibo hasta las {hora}.',
    },
    etiqueta: {
      generador: 'Hoy recibimos hasta las…',
      destinatario: 'Hoy recibo hasta las…',
    },
    requiereHora: true,
  },
};

/** La frase que oye y lee quien conduce. */
export function textoMensajeCorto(
  codigo: CodigoMensajeCorto,
  remitente: RemitenteMensajeCorto,
  hora: string | null,
): string {
  return MENSAJES_CORTOS[codigo].texto[remitente].replace('{hora}', hora ?? '');
}

/** Cómo se nombra a quien manda el mensaje en la pantalla del conductor. */
export const ETIQUETA_REMITENTE_MENSAJE_CORTO: Record<RemitenteMensajeCorto, string> = {
  generador: 'Quien envía la carga',
  destinatario: 'Quien recibe',
};

/**
 * Body de `POST /public/tracking/:token/mensajes` y de
 * `POST /trip-requests-v2/:id/mensajes-cortos`. Estricto: ningún campo de
 * texto libre pasa.
 */
export const enviarMensajeCortoBodySchema = z
  .object({
    codigo: codigoMensajeCortoSchema,
    hora: z.string().optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const requiere = MENSAJES_CORTOS[body.codigo].requiereHora;
    if (requiere && (!body.hora || !HORAS_MENSAJE_CORTO.includes(body.hora))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['hora'],
        message: 'Elige una hora de la lista.',
      });
    }
    if (!requiere && body.hora !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['hora'],
        message: 'Este mensaje no lleva hora.',
      });
    }
  });
export type EnviarMensajeCortoBody = z.infer<typeof enviarMensajeCortoBodySchema>;

/** Un mensaje como lo ve la pantalla del conductor. */
export const mensajeCortoSchema = z.object({
  id: z.string(),
  remitente: remitenteMensajeCortoSchema,
  codigo: codigoMensajeCortoSchema,
  hora: z.string().nullable(),
  texto: z.string(),
  creado_en: z.string(),
  leido_en: z.string().nullable(),
});
export type MensajeCorto = z.infer<typeof mensajeCortoSchema>;

/** Body de `POST /assignments/:id/mensajes-cortos/leidos`. */
export const marcarMensajesLeidosBodySchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(20),
});
