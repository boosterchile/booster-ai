import { useCallback, useLayoutEffect, useState } from 'react';
import {
  type PreferenciasConductor,
  aplicarPreferenciasConductor,
  guardarPreferenciasConductor,
  leerPreferenciasConductor,
  quitarPreferenciasConductor,
} from '../services/preferencias-conductor.js';

/**
 * Aplica las preferencias de quien conduce mientras una de sus pantallas está
 * montada y las quita al salir (`.specs/frente9-conductor/` salida 4).
 *
 * `useLayoutEffect`: al pasar del Inicio a «Tu Booster» una pantalla se
 * desmonta y la otra se monta en el mismo ciclo; así no se alcanza a pintar
 * un cuadro con la letra normal.
 */
export function usePreferenciasConductor(): {
  preferencias: PreferenciasConductor;
  /** Cambia, aplica al instante y guarda. */
  cambiar: (cambio: Partial<PreferenciasConductor>) => void;
  /** False si el último cambio no se pudo guardar en el teléfono. */
  guardado: boolean;
} {
  const [preferencias, setPreferencias] = useState(() => leerPreferenciasConductor());
  const [guardado, setGuardado] = useState(true);

  useLayoutEffect(() => {
    aplicarPreferenciasConductor(preferencias);
  }, [preferencias]);
  useLayoutEffect(() => quitarPreferenciasConductor, []);

  const cambiar = useCallback((cambio: Partial<PreferenciasConductor>) => {
    setPreferencias((previas) => {
      const nuevas = { ...previas, ...cambio };
      setGuardado(guardarPreferenciasConductor(nuevas));
      return nuevas;
    });
  }, []);

  return { preferencias, cambiar, guardado };
}
