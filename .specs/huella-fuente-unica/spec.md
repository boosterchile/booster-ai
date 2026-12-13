# Huella: una sola fuente para los factores de emisión

**Estado**: pedida por el PO («Normalizar la información y el cálculo sobre la huella de
carbono») · **Fecha**: 2026-12-13 · **Rama**: `fix/huella-fuente-unica` (desde `acea5057`)

## 1. Problema

- La tarjeta «Cómo calculamos la huella de carbono» de Certificados
  (`apps/web/src/routes/certificados.tsx`, `MethodologyCard`) escribe a mano
  diésel 2,68, gasolina 2,32 y GNC 2,07 «kg CO₂e/L», y su ejemplo calcula
  `140 * 2.68` = 375,2 kg. El motor (`packages/carbon-calculator`,
  `factores/sec-chile-2024.ts`) usa TTW 2,67 / 2,31 / 2,05 y calcula la cifra del
  certificado con el factor del pozo a la rueda (WTW = TTW + WTT): diésel 3,24
  (GLEC v2.0, Tabla 32, HC-003), gasolina 2,76, GNC 2,41 por m³. Para 140 L de
  diésel el motor da 453,6 kg, no 375,2.
- La tarjeta atribuye los factores a la «SEC Chile 2024»; el motor dice que ya no
  salen de ahí (comentario HC-003 en `sec-chile-2024.ts`). El GNC se mide en m³,
  no en L.
- El guardián `apps/web/src/lib/sin-cifras-de-emisiones-sueltas.test.ts` revisa el
  formato de las cifras, no su valor: nada impide que una copia quede vieja.
- Dentro del motor, `round2`/`round3`/`round5` están repetidos en
  `modos/modelado.ts`, `modos/exacto-canbus.ts`, `glec/empty-backhaul.ts` y
  `ruta/emisiones-ruta.ts`.

## 2. Inventario (fuera de `packages/carbon-calculator`, código de producción)

| Dónde | Qué | ¿Coincide con el motor? |
|---|---|---|
| `apps/web/src/routes/certificados.tsx:235` | diésel 2,68 · gasolina 2,32 · GNC 2,07 «kg CO₂e/L», fuente «SEC Chile 2024» | No (TTW 2,67/2,31/2,05; WTW 3,24/2,76/2,41; GNC por m³) |
| `apps/web/src/routes/certificados.tsx:247-248` | ejemplo `140 L × 2,68` = 375,2 kg | No (motor: 140 × 3,24 = 453,6 kg WTW) |
| `apps/api/src/jobs/reemitir-certificado.ts:19-20,55` | «p. ej. 3.25 / 3.24» en comentario y mensaje de error del job | No es un factor aplicado; ejemplo de formato |
| `apps/api/src/jobs/README.md:158,165` | `FACTOR_ANTERIOR=3.25 FACTOR_NUEVO=3.24` | Documentación de la reemisión HC-003; correcto como historia |
| `apps/api`, `eco-routing`, `certificate-generator` | importan `factorWtw`, `obtenerFactorEmision`, `factoresLineaCertificado`, `REFERENCIA_HUELLACHILE_2025` | Sí: ya usan el motor |
| `coaching-generator`, `fuel-report`, `notification-service`, `whatsapp-bot`, `document-service`, plantillas | sin factores | — |

Búsqueda: `grep` de los valores vigentes e históricos y de «WTW/WTT/TTW/factor de
emisión/GLEC/HuellaChile/backhaul/kgco2e» en `apps/` y `packages/` (ts, tsx, html,
hbs, json, sql, tf, yaml), y el guardián del criterio 3 sobre el AST de todo el
código de producción.

## 3. Criterios de aceptación

1. **Dado** la tarjeta de metodología, **cuando** se muestra, **entonces** cada
   factor es el WTW del motor con su unidad (diésel 3,24 kg CO₂e/L con la cita
   «GLEC v2.0 (2019), Tabla 32», gasolina 2,76 /L, GNC 2,41 /m³, eléctrico 0,34
   /kWh) y no aparecen 2,68, 2,32, 2,07 ni «SEC».
   Test: `apps/web/src/components/certificados/MetodologiaHuella.test.tsx`
   (casos 1 y 2).
2. **Dado** el ejemplo de la tarjeta, **cuando** se muestra, **entonces** dice
   `factor diésel = 2,67 + 0,57 = 3,24` y `emisiones = 140 L × 3,24 = 453,6 kg CO₂e`;
   y **si** el motor cambia el factor, la tarjeta cambia con él.
   Test: mismo archivo, casos 3 y 4 (el 4 sustituye el motor con `vi.doMock`).
3. **Dado** el código de producción de `apps/*` y `packages/*` fuera de
   `packages/carbon-calculator`, **cuando** un literal numérico o una cifra dentro
   de un string, template o texto JSX vale un factor vigente del motor o uno
   histórico (con dos decimales o más), **entonces** la prueba falla con archivo,
   línea y valor. Los comentarios no cuentan. Cada excepción declara el nodo
   exacto que cubre y su motivo; la prueba exige que aparezca exactamente una vez
   y que otro literal con el mismo valor en el archivo sí se reporte.
   Alcance del guardián: `src/` y `scripts/` de cada app y paquete, archivos
   JS/TS, sin pruebas. `index.html`, `public/`, assets y JSON quedan fuera: el
   inventario del §2 los revisó con `grep` y no tienen factores.
   Test: `packages/carbon-calculator/test/sin-factores-sueltos.test.ts`.
4. **Dado** `formatoFactorEmision(valor, unidad)`, **cuando** la unidad es `L`,
   `m3`, `kWh` o `kg`, **entonces** escribe `/L`, `/m³`, `/kWh` o `/kg`. La unidad
   es obligatoria (sale de `obtenerFactorEmision(c).unidad`).
   Test: `apps/web/src/lib/formato-emisiones.test.ts`.
5. **Dado** el helper único `redondear(n, 2|3|5)` del motor, **cuando** se compara
   con las fórmulas que reemplaza (`Math.round(n * 100) / 100` y sus pares),
   **entonces** da el mismo número (`Object.is`) en bordes y 5.000 valores; y las
   166 pruebas previas del motor siguen en verde sin tocarlas.
   Test: `packages/carbon-calculator/test/redondear.test.ts` + `pnpm --filter
   @booster-ai/carbon-calculator test`.

## 4. Archivos

- `packages/carbon-calculator/src/redondear.ts` (nuevo) y los cuatro módulos que lo usan.
- `packages/carbon-calculator/test/{sin-factores-sueltos,redondear}.test.ts` (nuevos).
- `apps/web/src/components/certificados/MetodologiaHuella.tsx` (+ test, nuevos).
- `apps/web/src/routes/certificados.tsx` (usa la tarjeta nueva).
- `apps/web/src/lib/formato-emisiones.ts` (+ test): unidad del combustible.
- `apps/web/package.json`, `pnpm-lock.yaml`: el web depende de `@booster-ai/carbon-calculator`.
- `turbo.json`: la tarea `test` de carbon-calculator declara como inputs el código
  de `apps/*` y `packages/*`, para que la caché de turbo no salte el guardián.
- Las pruebas nuevas del motor van en `test/`, como el resto del paquete.

El motor no tiene dependencias ni usa APIs de Node (`grep` de `node:`, `process`,
`Buffer`, `require`): es seguro en el navegador, como `@booster-ai/pricing-engine`.
No se exporta nada nuevo: `obtenerFactorEmision`, `factorWtw` y
`factoresLineaCertificado` ya son públicos.

## 5. Fuera de alcance

- Ningún valor del motor cambia. Ningún certificado ya emitido cambia.
- Migraciones SQL (son historia inmutable) y `docs/` (describen el pasado).
- Renombrar `sec-chile-2024.ts` (pendiente desde HC-003).
- Decisiones pendientes en el informe del PR (texto de la tarjeta, ejemplo WTW).

## 6. Verificación en staging

Tras `release-staging`: abrir Certificados con una empresa generadora de carga y
comprobar que la tarjeta dice «Diésel: 3,24 kg CO₂e/L (GLEC v2.0 (2019), Tabla 32)»,
«GNC: 2,41 kg CO₂e/m³» y «emisiones = 140 L × 3,24 kg CO₂e/L = 453,6 kg CO₂e»;
y que un certificado diésel descargado imprime «WTW 3,24» en su línea de factores.
