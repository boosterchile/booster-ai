# Spec — VIN en la ficha del camión

**Estado**: aceptada por el PO el 2026-12-16, con D1 a D5 tal como se recomiendan en §6.
**Pedido**: el PO, el 2026-12-16: consignar el VIN en los datos del camión, porque sirve para
identificar el modelo y sus configuraciones, y ver si con él se puede llenar la ficha sola.

## 1. Problema

La ficha del camión no guarda el VIN. Sin él no hay un identificador del vehículo que no dependa de
lo que escribe el transportista: la patente identifica la inscripción, y la marca y el modelo son
texto libre.

## 2. Qué dice el dato (2026-12-16)

- **Sin campo VIN.** `git grep -i -E '\bvin\b|chasis'` sobre `apps/*/src`, `packages/*/src` y
  `apps/api/drizzle`: sin resultados. `information_schema.columns` de `vehiculos` en prod no tiene
  columna `vin`.
- **Ningún equipo envía el VIN.** En 3 días de `telemetria_puntos` en prod, 9 camiones y 0 puntos con
  los elementos 256 o 325 en `io_data`. Esos dos números son los que el agente recuerda como VIN en
  Teltonika; no se confirmaron contra la documentación del fabricante.
- **La marca es texto libre y ya está inconsistente.** 19 vehículos no retirados en prod, con 11
  escrituras distintas de 8 marcas: `SCANIA` (4) y `Scania` (1), `HYUNDAI` (2) y `Hyundai` (1),
  `CHEVROLET` (1) y `Chevrolet` (1), `FREIGHLINER` (1, mal escrita), `MACK` (4), `INTERNATIONAL` (2),
  `Volvo` (1), `HINO` (1).
- **Año y estanque.** Los 19 tienen año. A 13 les falta la capacidad del estanque.

## 3. Qué da el VIN y qué no

Conocimiento general del agente sobre ISO 3779 y 3780; no se abrió la norma en esta sesión.

| Dato | ¿Sale del VIN? |
|---|---|
| Fabricante (caracteres 1 a 3) | Sí, en todo VIN |
| Año del modelo (carácter 10) | Solo donde la norma local lo exige (Norteamérica); los fabricantes europeos no están obligados |
| Dígito verificador (carácter 9) | Solo donde la norma local lo exige (Norteamérica); en un Scania o un Volvo europeo ese carácter no es un dígito verificador |
| Modelo, motor, ejes (caracteres 4 a 8) | Cada fabricante lo codifica a su manera; no hay tabla pública común |
| Capacidad del estanque, peso vacío, consumo | No |

**Corrección a lo dicho al PO antes de esta spec**: el agente propuso validar el dígito verificador.
Con Scania y Volvo en la flota esa validación rechazaría VIN correctos. Esta spec valida solo la
forma (§4).

El estanque sigue saliendo de lo que declara el dueño o el administrador de la empresa.

## 4. Entradas y salidas

### Entrega 1 — guardar el VIN

**Dominio** — `packages/shared-schemas/src/domain/vin.ts` (nuevo):

- `normalizarVin(texto)`: quita espacios y guiones, pasa a mayúsculas.
- `vinSchema`: 17 caracteres, letras y dígitos, sin `I`, `O` ni `Q`. Un solo mensaje para todo
  rechazo: «El VIN tiene 17 caracteres, con letras y números, sin I, O ni Q.»

**Base** — migración aditiva en `apps/api/drizzle/` (el número se fija al poner la rama al día):

- `vehiculos.vin varchar(17)`, nula. Ningún dato existente se toca.
- `chk_vehiculos_vin`: `vin IS NULL OR vin ~ '^[A-HJ-NPR-Z0-9]{17}$'`.
- `uq_vehiculos_vin`: índice único parcial sobre `vin` donde no es nulo (D2).

**API** — `apps/api/src/routes/vehiculos.ts`:

- `POST /vehiculos` y `PATCH /vehiculos/:id` aceptan `vin` (texto, nulo u omitido). Se normaliza y
  pasa por `vinSchema`. `null` lo borra.
- `GET /vehiculos` y `GET /vehiculos/:id` devuelven `vin` (texto o `null`). Campo nuevo; no cambia
  ninguno existente.
- VIN repetido → 409 `vin_duplicado`. Hoy todo `23505` responde `plate_duplicate`; el handler pasa a
  distinguir por el nombre de la restricción (`esVinDuplicado` en `apps/api/src/db/pg-error.ts`).
- Lo escribe cualquier rol que hoy edita la ficha (D1).

**Web** — `apps/web/src/routes/vehiculos.tsx`: campo «VIN (número de chasis)» después de «Modelo»,
opcional, con la ayuda «17 caracteres. Está en el padrón y en el permiso de circulación.» El error de
duplicado dice: «Ese VIN ya está en otro vehículo.»

Sin Terraform, sin variables nuevas, sin dependencias nuevas.

### Entrega 2 — fabricante desde el VIN

- `fabricanteDesdeVin(vin)` en el mismo archivo: devuelve el fabricante según los caracteres 1 a 3, o
  `null` si el VIN no es válido o el código no está en la tabla.
- La tabla sale de Wikibooks, «World Manufacturer Identifier (WMI)», leída el 2026-12-18. Entran solo
  las filas que nombran una sola marca de las ocho de la flota (§2). Quedan fuera las que nombran
  varias: `JAL` (Isuzu, Chevrolet e Hino), `1HS` y `3HT` (International y Caterpillar), `1HT` (esas dos y
  Chevrolet),
  `KMF` (Hyundai y Bering), `VG6` (Renault y Mack). Con esos códigos no se propone ni se avisa nada.
- Excepción decidida por el PO el 2026-12-18: `3HS` (International y Caterpillar) entra como
  International, porque es el código del International de la flota.
- Comprobados contra VIN reales de la flota el 2026-12-18: `9BS`, `1M1` y `3HS`. El resto, no (§7).
- En el formulario, con un VIN de fabricante conocido: si «Marca» está vacía, se muestra «El VIN
  corresponde a <fabricante>.» y el botón «Usar <fabricante>», que la escribe; si «Marca» no nombra a
  ese fabricante, se muestra un aviso que no bloquea: «El VIN corresponde a <fabricante>. Revisa la
  marca.» La comparación es por palabras, sin mayúsculas ni tildes.
- El servidor no cambia la marca por su cuenta.

## 5. Criterios de aceptación

Entrega 1:

1. **Dado** un VIN de 17 caracteres válidos escrito en minúsculas y con espacios, **cuando** pasa por
   `normalizarVin` y `vinSchema`, **entonces** queda en mayúsculas, sin espacios, y es válido. **Dado**
   uno de 16 caracteres, o con `I`, `O` o `Q`, **entonces** falla con el mensaje de §4.
   `pnpm --filter @booster-ai/shared-schemas exec vitest run src/domain/vin.test.ts`
2. **Dado** un VIN europeo real cuyo carácter 9 no cumple el cálculo norteamericano del dígito
   verificador, **cuando** pasa por `vinSchema`, **entonces** es válido. Mismo comando; el VIN sale
   del padrón de un Scania de la flota (§7).
3. **Dado** un vehículo sin VIN, **cuando** un rol que edita la ficha hace `PATCH` con un VIN válido,
   **entonces** responde 200 y `GET /vehiculos/:id` lo devuelve. **Cuando** hace `PATCH` con
   `vin: null`, **entonces** queda en `null`.
4. **Dado** un vehículo con un VIN, **cuando** otro vehículo, de la misma o de otra empresa, se guarda
   con ese VIN, **entonces** responde 409 `vin_duplicado` y no `plate_duplicate`. **Dado** dos
   vehículos sin VIN, **entonces** ambos se guardan.
   Criterios 3 y 4, contra Postgres real:
   `pnpm --filter @booster-ai/api exec vitest run --config vitest.integration.config.ts test/integration/vehiculos-vin.integration.test.ts`
5. **Dado** el esquema de Drizzle con `vin`, **cuando** corre
   `esquema-drizzle-igual-a-postgres.integration.test.ts`, **entonces** pasa.
6. **Dado** el formulario del vehículo, **cuando** el usuario escribe un VIN inválido, **entonces** ve
   el mensaje de §4 y no se envía; **cuando** el servidor responde `vin_duplicado`, **entonces** ve
   «Ese VIN ya está en otro vehículo.»
   `pnpm --filter @booster-ai/web exec vitest run src/routes/vehiculos.test.tsx`

Entrega 2:

7. **Dado** el VIN real de un camión de cada fabricante de la flota, **cuando** pasa por
   `fabricanteDesdeVin`, **entonces** devuelve ese fabricante. **Dado** un código que no está en la
   tabla, **entonces** devuelve `null`. Mismo comando que el criterio 1.
8. **Dado** el formulario con «Marca» vacía y un VIN de fabricante conocido, **entonces** propone la
   marca; **dado** «Marca» distinta del fabricante, **entonces** muestra el aviso y deja guardar.
   Mismo comando que el criterio 6.

La referencia de los criterios 2 y 7 son VIN leídos de documentos de los camiones, no valores
generados por el código nuevo.

## 6. Decisiones (aceptadas por el PO el 2026-12-16)

| | Decisión | Resuelto |
|---|---|---|
| D1 | Quién escribe el VIN | Cualquier rol que hoy edita la ficha, igual que marca y modelo. La alternativa es solo dueño o administrador, como el estanque. |
| D2 | VIN único en toda la plataforma | Sí. Un camión que cambia de empresa obliga a retirar o corregir el registro anterior, igual que hoy con la patente. |
| D3 | VIN obligatorio | No. Los 19 vehículos actuales no lo tienen. |
| D4 | Qué se llena solo | Solo el fabricante, como propuesta que el usuario confirma (entrega 2). El año no: en camiones europeos el carácter 10 no lo garantiza. |
| D5 | VIN en la página Flota del panel de plataforma y en los informes PDF | Fuera de esta spec; se pide aparte si hace falta. |

## 7. Qué necesita del PO

El VIN real de al menos un camión por fabricante de la flota (padrón o permiso de circulación), para
los criterios 2 y 7. Con uno de Scania basta para la entrega 1.

## 8. Fuera de alcance

- Leer el VIN desde el CAN con el equipo Teltonika: hoy no llega (§2) y exige cambiar la
  configuración en FOTA y probar camión por camión.
- Consultar marca, modelo y VIN por patente a un proveedor externo.
- Tabla de modelos con sus estanques posibles.
- Unificar las marcas ya escritas (§2).
- Decodificar modelo, motor o ejes.

## 9. Verificación en staging

Tras `release-staging` en verde: en la web de staging, editar un vehículo de prueba y guardar un VIN;
recargar y verlo; guardar el mismo VIN en un segundo vehículo y ver «Ese VIN ya está en otro
vehículo.»; borrar el VIN y ver el campo vacío. La consulta directa a la base de staging queda por
confirmar: `scripts/db/agent-query.sh` apunta a prod por defecto.

## 10. Entrega 3 — carga de los VIN de la flota (pedida por el PO el 2026-12-18)

El PO pasó el VIN de ocho camiones y pidió cargarlos con una migración. Sabe que el repo es público.

- Migración `0107_vehiculos_vin_flota`: un `UPDATE vehiculos` por camión, que escribe el VIN en la
  fila de esa patente. **Toca datos**: necesita el visto del PO en el PR.
- Siete camiones: RCPC20, JLKT54, KZXB64, KZBB26, PLFL57, VFZH68 y JWTH77. El PO dio el séptimo como
  «Jwth71», patente que no existe en prod, y confirmó que es JWTH77.
- KFKW23 queda fuera por decisión del PO: no hay un vehículo con esa patente en prod.
- Cada sentencia escribe solo si la fila no tiene VIN y si ese VIN no está en otra fila. Así no pisa
  un VIN cargado a mano, no choca con `uq_vehiculos_vin` y repetirla no cambia nada. Donde la
  patente no existe (staging, bases de prueba) no hace nada.
- El reverso borra el VIN solo donde la patente y el VIN son los de esta carga.

Criterios:

9. **Dado** un vehículo con una de las siete patentes y sin VIN, **cuando** corren las sentencias de
   la migración, **entonces** queda con su VIN; un vehículo de otra patente no cambia. **Dado** que
   corren otra vez, **entonces** no cambian ninguna fila.
10. **Dado** un vehículo de esas patentes que ya tiene otro VIN, **entonces** lo conserva. **Dado**
    que el VIN de la carga ya está en otro vehículo, **entonces** la sentencia no falla y no escribe.
11. **Dado** el reverso, **cuando** corre, **entonces** borra los VIN de la carga y no uno distinto
    escrito después en esas patentes.
    `pnpm --filter @booster-ai/api exec vitest run --config vitest.integration.config.ts test/integration/vehiculos-vin-flota.integration.test.ts`

Verificación en prod, tras el release: `SELECT patente, vin FROM vehiculos WHERE vin IS NOT NULL`
devuelve las siete patentes con su VIN.
