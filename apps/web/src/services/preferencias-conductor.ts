import {
  COLOR_CONDUCTOR_DEFAULT,
  COLOR_CONDUCTOR_KEYS,
  type ColorConductor,
  LETRA_CONDUCTOR_DEFAULT,
  LETRA_CONDUCTOR_KEYS,
  type LetraConductor,
} from '@booster-ai/ui-tokens';
import { z } from 'zod';
import { logger } from '../lib/logger.js';

/**
 * Preferencias de quien conduce: letra, color, contraste y voz (rediseño,
 * frente 9; `.specs/frente9-conductor/` salida 4).
 *
 * Se guardan en el teléfono (`localStorage`), no en la cuenta: otro teléfono
 * parte con los valores normales. Se aplican como atributos de `<html>`, que
 * es donde el CSS generado por `@booster-ai/ui-tokens` los lee.
 */

export type VozConductor = 'tranquila' | 'animada';

export interface PreferenciasConductor {
  letra: LetraConductor;
  color: ColorConductor;
  contrasteAlto: boolean;
  voz: VozConductor;
}

export const PREFERENCIAS_POR_DEFECTO: PreferenciasConductor = {
  letra: LETRA_CONDUCTOR_DEFAULT,
  color: COLOR_CONDUCTOR_DEFAULT,
  contrasteAlto: false,
  voz: 'tranquila',
};

export const CLAVE_PREFERENCIAS = 'booster:conductor:preferencias';

const esquema = z.object({
  letra: z.custom<LetraConductor>((v) => LETRA_CONDUCTOR_KEYS.includes(v as LetraConductor)),
  color: z.custom<ColorConductor>((v) => COLOR_CONDUCTOR_KEYS.includes(v as ColorConductor)),
  contrasteAlto: z.boolean(),
  voz: z.enum(['tranquila', 'animada']),
});

function almacen(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch (err) {
    // Safari en modo privado puede negar el acceso al almacenamiento.
    logger.warn({ err }, 'preferencias del conductor: almacenamiento no disponible');
    return null;
  }
}

/** Lo guardado en este teléfono; si falta o no se entiende, los valores normales. */
export function leerPreferenciasConductor(): PreferenciasConductor {
  const guardado = almacen();
  if (!guardado) {
    return PREFERENCIAS_POR_DEFECTO;
  }
  let crudo: string | null;
  try {
    crudo = guardado.getItem(CLAVE_PREFERENCIAS);
  } catch (err) {
    logger.warn({ err }, 'preferencias del conductor: no se pudieron leer');
    return PREFERENCIAS_POR_DEFECTO;
  }
  if (crudo === null) {
    return PREFERENCIAS_POR_DEFECTO;
  }
  let dato: unknown;
  try {
    dato = JSON.parse(crudo);
  } catch (err) {
    logger.warn({ err }, 'preferencias del conductor: lo guardado no es JSON');
    return PREFERENCIAS_POR_DEFECTO;
  }
  // Cada campo se valida por separado: uno que no se entiende (una versión
  // anterior, un color retirado) no borra los demás.
  const base = typeof dato === 'object' && dato !== null ? dato : {};
  const resultado = { ...PREFERENCIAS_POR_DEFECTO };
  for (const campo of Object.keys(esquema.shape) as Array<keyof PreferenciasConductor>) {
    const leido = esquema.shape[campo].safeParse((base as Record<string, unknown>)[campo]);
    if (leido.success) {
      Object.assign(resultado, { [campo]: leido.data });
    }
  }
  return resultado;
}

/** Devuelve si quedó guardado: la pantalla lo dice cuando no. */
export function guardarPreferenciasConductor(preferencias: PreferenciasConductor): boolean {
  const guardado = almacen();
  if (!guardado) {
    return false;
  }
  try {
    guardado.setItem(CLAVE_PREFERENCIAS, JSON.stringify(preferencias));
    return true;
  } catch (err) {
    logger.warn({ err }, 'preferencias del conductor: no se pudieron guardar');
    return false;
  }
}

/** Pone los atributos en `<html>`. Los valores normales no dejan atributo. */
export function aplicarPreferenciasConductor(preferencias: PreferenciasConductor): void {
  if (typeof document === 'undefined') {
    return;
  }
  const html = document.documentElement;
  const poner = (atributo: string, valor: string | null) => {
    if (valor === null) {
      html.removeAttribute(atributo);
    } else {
      html.setAttribute(atributo, valor);
    }
  };
  poner(
    'data-letra-conductor',
    preferencias.letra === LETRA_CONDUCTOR_DEFAULT ? null : preferencias.letra,
  );
  poner(
    'data-color-conductor',
    preferencias.color === COLOR_CONDUCTOR_DEFAULT ? null : preferencias.color,
  );
  poner('data-contraste-conductor', preferencias.contrasteAlto ? 'alto' : null);
}

/** Deja `<html>` como estaba: fuera de las pantallas del conductor no se aplica nada. */
export function quitarPreferenciasConductor(): void {
  aplicarPreferenciasConductor(PREFERENCIAS_POR_DEFECTO);
}

/**
 * Las dos voces son la misma voz en español del teléfono con distinto ritmo y
 * tono: el navegador no garantiza dos voces distintas instaladas.
 */
export function perfilDeVoz(voz: VozConductor): { rate: number; pitch: number } {
  return voz === 'animada' ? { rate: 1.05, pitch: 1.2 } : { rate: 0.92, pitch: 1.0 };
}
