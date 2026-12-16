# VIN en la ficha del camión: estado

Actualizado: 2026-12-16

**Objetivo:** la ficha del camión guarda el VIN y propone el fabricante a partir de él.
**Nivel:** spec propuesta, sin código.
**Siguiente paso:** el PO responde D1 a D5 de la spec; después, entrega 1 (campo, validación, único).
**Te toca:** responder D1 a D5 y pasar el VIN real de un Scania de la flota.

## Sin verificar

- Los números de elemento del VIN en Teltonika (256 y 325 son de memoria del agente).
- ISO 3779 y 3780: lo dicho en §3 de la spec es conocimiento general, sin la norma abierta.
- Cómo consultar la base de staging.

## Detalle

- La ficha no tiene VIN y ningún equipo lo envía (prod, 3 días, 9 camiones).
- La validación es solo de forma: el dígito verificador no aplica a camiones europeos.
- El VIN no trae la capacidad del estanque; 13 de 19 vehículos siguen sin declararla.
