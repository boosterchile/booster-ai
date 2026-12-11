# Vista en vivo: motor y zoom del mapa: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** la vista en vivo dice si el motor está en marcha y encuadra bien los trayectos cortos.
**Nivel:** main; desplegado en prod el 2026-12-01, sin ver.
**Siguiente paso:** ver «En marcha» en pantalla y el mapa de un trayecto corto.
**Te toca:** nada.

## Sin verificar

- «En marcha» en pantalla.
- el mapa de un trayecto corto.

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

En prod desde el 2026-12-01 (#1199 `.specs/indicador-motor-en-vivo/`, #1200 `.specs/mapa-zoom-trayecto-corto/`, #1209 `.specs/motor-rpm-llave-apagada/`): `/app/vehiculos/:id/live` muestra «Motor» según RPM, velocidad, llave y voltaje del alternador (`ubicacion.motor` nuevo en `GET /vehiculos/:id/ubicacion`); con la llave en 0 las RPM cuentan solo si el alternador carga (FHJS10 congela 703 RPM). Los mapas de trayecto corto encuadran al menos 0,01°. **Sin ver**: «En marcha» en pantalla y el mapa de un trayecto corto.
