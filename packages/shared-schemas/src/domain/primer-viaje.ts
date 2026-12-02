import { z } from 'zod';

/**
 * «Tu primer viaje» (`.specs/frente4-alta-primer-viaje` §5): los pasos que le
 * faltan a una empresa recién creada para cerrar su primer viaje con
 * certificado. `GET /me/primer-viaje` los calcula para la empresa activa y el
 * Inicio los muestra mientras el último paso no esté hecho.
 */

/** Pasos de la transportista, en orden. */
export const PASOS_PRIMER_VIAJE_TRANSPORTISTA = [
  'camion',
  'conductor',
  'viaje',
  'certificado',
] as const;

/** Pasos del generador de carga, en orden. */
export const PASOS_PRIMER_VIAJE_GENERADOR = ['carga', 'tomada', 'certificado'] as const;

export const tipoPrimerViajeSchema = z.enum(['transportista', 'generador']);
export type TipoPrimerViaje = z.infer<typeof tipoPrimerViajeSchema>;

export const clavePasoPrimerViajeSchema = z.enum([
  ...PASOS_PRIMER_VIAJE_TRANSPORTISTA,
  'carga',
  'tomada',
]);
export type ClavePasoPrimerViaje = z.infer<typeof clavePasoPrimerViajeSchema>;

export const pasoPrimerViajeSchema = z.object({
  clave: clavePasoPrimerViajeSchema,
  hecho: z.boolean(),
});
export type PasoPrimerViaje = z.infer<typeof pasoPrimerViajeSchema>;

/** Respuesta de `GET /me/primer-viaje`. */
export const primerViajeRespuestaSchema = z.object({
  tipo: tipoPrimerViajeSchema,
  pasos: z.array(pasoPrimerViajeSchema).min(1),
  /** El último paso está hecho: la empresa ya tiene su primer certificado. */
  completo: z.boolean(),
});
export type PrimerViajeRespuesta = z.infer<typeof primerViajeRespuestaSchema>;

/** Lo que la empresa ya tiene, leído de la base. */
export interface HechosPrimerViaje {
  camion: boolean;
  conductor: boolean;
  viaje: boolean;
  carga: boolean;
  tomada: boolean;
  certificado: boolean;
}

/**
 * Qué pasos le tocan a una empresa. Con un solo rol, el de ese rol. Con los
 * dos, los de transportista si ya tiene camiones o conductores y, si no, los
 * de generador (spec, «Fuera de alcance»). Sin ninguno de los dos: `null`.
 */
export function tipoPrimerViaje(
  roles: { transportista: boolean; generador: boolean },
  flota: { camion: boolean; conductor: boolean },
): TipoPrimerViaje | null {
  if (roles.transportista && roles.generador) {
    return flota.camion || flota.conductor ? 'transportista' : 'generador';
  }
  if (roles.transportista) {
    return 'transportista';
  }
  if (roles.generador) {
    return 'generador';
  }
  return null;
}

/** Arma la respuesta: los pasos del tipo en orden y si el último está hecho. */
export function armarPrimerViaje(
  tipo: TipoPrimerViaje,
  hechos: HechosPrimerViaje,
): PrimerViajeRespuesta {
  const claves =
    tipo === 'transportista' ? PASOS_PRIMER_VIAJE_TRANSPORTISTA : PASOS_PRIMER_VIAJE_GENERADOR;
  const pasos = claves.map((clave) => ({ clave, hecho: hechos[clave] }));
  return { tipo, pasos, completo: pasos.at(-1)?.hecho === true };
}
