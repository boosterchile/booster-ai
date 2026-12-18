# VIN en la ficha del camión: estado

Actualizado: 2026-12-18

**Objetivo:** la ficha del camión guarda el VIN y propone el fabricante a partir de él.
**Nivel:** entrega 1 (guardar el VIN) en main (#1354); entrega 2 (fabricante desde el VIN) en código.
**Siguiente paso:** comprobar la tabla con VIN reales, fusionar la entrega 2 y ver las dos en staging.
**Te toca:** decidir si `3HS` propone International, y si los VIN reales se escriben en los tests (repo público).

## Sin verificar

- Criterio 7 para Volvo, Freightliner, Hino, Hyundai y Chevrolet: sin VIN real; esos códigos salen solo del registro.
- Las entregas 1 y 2 en staging (§9 de la spec) y el formulario visto en un navegador.
- Los números de elemento del VIN en Teltonika (256 y 325 son de memoria del agente).
- ISO 3779 y 3780: lo dicho en §3 de la spec es conocimiento general, sin la norma abierta.

## Detalle

- Spec aceptada por el PO el 2026-12-16, con D1 a D5 como se recomendaban.
- Entrega 1: migración 0106 (`vehiculos.vin`, `chk_vehiculos_vin`, `uq_vehiculos_vin`), `vin` en alta,
  edición y lecturas de `/vehiculos`, 409 `vin_duplicado`, campo «VIN (número de chasis)» en el formulario.
- La validación es solo de forma: el dígito verificador no aplica a camiones europeos.
- El VIN no trae la capacidad del estanque; 13 de 19 vehículos siguen sin declararla.
- Entrega 2: `fabricanteDesdeVin` y `marcaCoincideConFabricante` en `vin.ts`; el formulario propone la
  marca con el botón «Usar <fabricante>» o avisa si no coincide. El servidor no cambia la marca.
- Códigos que nombran varias marcas quedan fuera de la tabla (`JAL`, `1HS`, `1HT`, `3HS`, `3HT`, `KMF`,
  `VG6`): con ellos no hay propuesta. Los Chevrolet hechos por Isuzu desde 2016 usan `JAL`.
- 2026-12-18, ocho VIN reales que pasó el PO, corridos a mano contra el código (no quedan en el repo):
  los ocho son válidos; 4 Scania `9BS` → Scania y 3 Mack `1M1` → Mack, igual que la marca en prod.
  En los 4 Scania el carácter 9 es `0` y no cumple el dígito norteamericano (criterio 2).
- El International (`3HS`) da `null`: la fila del registro nombra también a Caterpillar.
