# VIN en la ficha del camión: estado

Actualizado: 2026-12-16

**Objetivo:** la ficha del camión guarda el VIN y propone el fabricante a partir de él.
**Nivel:** entrega 1 (guardar el VIN) en código; entrega 2 (fabricante desde el VIN) sin empezar.
**Siguiente paso:** fusionar la entrega 1 y verla en staging; después, la entrega 2.
**Te toca:** pasar el VIN real de un Scania de la flota (criterio 2) y, para la entrega 2, uno por fabricante.

## Sin verificar

- Criterio 2 con un VIN real: el test usa uno sintético cuyo noveno carácter no cumple el dígito norteamericano.
- La entrega 1 en staging (§9 de la spec) y el formulario visto en un navegador.
- Los números de elemento del VIN en Teltonika (256 y 325 son de memoria del agente).
- ISO 3779 y 3780: lo dicho en §3 de la spec es conocimiento general, sin la norma abierta.

## Detalle

- Spec aceptada por el PO el 2026-12-16, con D1 a D5 como se recomendaban.
- Entrega 1: migración 0106 (`vehiculos.vin`, `chk_vehiculos_vin`, `uq_vehiculos_vin`), `vin` en alta,
  edición y lecturas de `/vehiculos`, 409 `vin_duplicado`, campo «VIN (número de chasis)» en el formulario.
- La validación es solo de forma: el dígito verificador no aplica a camiones europeos.
- El VIN no trae la capacidad del estanque; 13 de 19 vehículos siguen sin declararla.
