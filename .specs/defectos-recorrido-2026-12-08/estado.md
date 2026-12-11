# Defectos del recorrido de prod del 2026-12-08: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** los seis defectos del recorrido y la ficha del vehículo que tardaba 8 s, arreglados.
**Nivel:** prod verificado para #1299 (`conversionMs` 704 con 40.000 puntos); #1298 en main y desplegado, sin ver.
**Siguiente paso:** ver el panel con cuenta de Booster y las pantallas del conductor.
**Te toca:** nada.

## Sin verificar

- cuatro de los seis defectos, probados solo con pruebas unitarias.
- el panel con cuenta de Booster y las pantallas del conductor.

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

**Recorrido de prod del 2026-12-08** (generador de prueba y transportista, solo lectura): frentes 2, 3, 5, 6 y 7 se ven como en la maqueta. Sus seis defectos están arreglados en #1298 (`.specs/defectos-recorrido-2026-12-08/`, solo web, en prod desde el 2026-12-09 con `a26c1c75`): el panel muestra «Esta sección es del personal de Booster.» a quien no lo es, en vez de `forbidden_platform_admin` y sus tarjetas; «Regla pendiente» ya no tapa «Huella …» en el Inicio del generador; «Ubicación del vehículo» solo con la carga asignada o en proceso; Equipo dice «Sin correo» en vez de `…@boosterchile.invalid`; la ayuda del método ya no nombra el ADR-077; distancias y temperaturas con coma decimal. Los dos primeros se probaron en Chromium (`e2e-conductor/defectos-recorrido.spec.ts`); los otros cuatro, solo con pruebas unitarias. **La ficha del vehículo tardaba 8 s** (#1299, `.specs/ficha-vehiculo-lectura-rapida/`, solo api, en prod desde el 2026-12-09 con `a26c1c75`): la lectura de trayectos validaba el análisis de combustible guardado dos veces por punto de telemetría (desde #1210); en prod, 40.000 puntos tomaban 7,8 s (7,3 s en esa conversión) y el panel de la flota, con 169.330 puntos, 40,9 s. Ahora se valida una vez por vehículo; la salida no cambia. Medido en local con el análisis real de un camión y 40.000 puntos: la conversión baja de 1.646 ms a 71 ms. **Comprobado en prod** (2026-12-09 15:15): `conversionMs` 704 con 40.000 puntos. **Fuera**: la ficha pide los trayectos más de una vez y depende del panel de toda la flota. Sin ver: el panel con cuenta de Booster y las pantallas del conductor.
