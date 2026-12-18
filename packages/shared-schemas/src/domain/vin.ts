import { z } from 'zod';

/**
 * VIN del vehículo (`.specs/vin-ficha-camion/spec.md`). Se valida solo la
 * forma: 17 caracteres, letras y dígitos, sin I, O ni Q. El dígito
 * verificador del noveno carácter no se comprueba.
 */
export const MENSAJE_VIN = 'El VIN tiene 17 caracteres, con letras y números, sin I, O ni Q.';

/** Misma expresión que el CHECK `chk_vehiculos_vin` de la tabla `vehiculos`. */
export const VIN_REGEX = /^[A-HJ-NPR-Z0-9]{17}$/;

/** Quita espacios y guiones y pasa a mayúsculas. No valida. */
export function normalizarVin(texto: string): string {
  return texto.replace(/[\s-]/g, '').toUpperCase();
}

/** Texto → VIN normalizado. Todo rechazo usa `MENSAJE_VIN`. */
export const vinSchema = z
  .string({ message: MENSAJE_VIN })
  .transform(normalizarVin)
  .pipe(z.string().regex(VIN_REGEX, { message: MENSAJE_VIN }));

/** Cuerpo de alta y edición: `null` borra el VIN; omitido no lo toca. */
export const vinInputSchema = vinSchema.nullable().optional();

export type Vin = z.infer<typeof vinSchema>;
