# ADR-101 — La allowlist de Sentry admite un contexto `diagnostico` de claves cerradas

**Estado**: Vigente. Decisión del PO en el chat del 2026-12-16. Sin implementar (ver «Estado de la implementación»).
**Fecha**: 2026-12-16
**Decider**: Felipe Vicencio (Product Owner). En el chat del 2026-12-16, ante la pregunta «¿Dejo el diagnóstico en el mensaje del error, o preparo el ADR que abre la allowlist a un contexto?», respondió: «Prepara el ADR».
**Supersede parcialmente a**: [ADR-074](./074-sink-errores-client-side-sentry-scrubbing.md), solo en la lista «Se envía (allowlist exhaustiva)»: se agrega una entrada, `contexts.diagnostico`, con las reglas de este ADR. Sigue vigente todo lo demás de ADR-074: el principio de proyección por allowlist, la lista «Se descarta SIEMPRE», el scrub por patrón del message, los patrones de datos protegidos, la regla de no interpolar datos personales ni de negocio en mensajes de `Error`, y que cambiar la allowlist exige un ADR.
**Related**: [ADR-076](./076-gobernanza-operador-unico.md), `apps/web/src/lib/error-reporting.ts` (`scrubEvent`, `reportError`), `apps/web/src/lib/consultas-transportista.ts` (`RespuestaInvalidaError`), PR #1346

---

## Contexto

El 2026-12-15 Sentry reportó en producción `Error: respuesta de ofertas inválida` (issue JAVASCRIPT-REACT-1J, release `3afbc57`). Lo lanza `parsear()` en `apps/web/src/lib/consultas-transportista.ts` cuando la respuesta de `GET /offers/mine?status=pendiente` no valida contra su esquema. El evento no decía por qué: no se sabía si el cliente recibió HTML como texto, `null` o un objeto con otra forma.

El PR #1346 hace que el error conserve ese diagnóstico: el tipo del payload y la ruta y el mensaje del primer issue de zod. Para que llegue a Sentry solo había un canal. `scrubEvent` reconstruye el evento con la allowlist de ADR-074, que de `contexts` deja salir `browser` y `os`, y descarta `extra` y `tags`. Lo único propio del error que sale es `exception.type` y `exception.value`. Por eso el PR #1346 pone el diagnóstico dentro del message.

Ese canal tiene tres costos:

- El message deja de ser un texto fijo. Cada combinación de tipo, ruta y detalle produce un texto distinto, y el título del issue cambia con ella.
- El message tiene un tope de 300 caracteres compartido entre el texto y el diagnóstico.
- ADR-074 prohíbe interpolar datos de negocio en el message. Un diagnóstico de forma (tipos, rutas del esquema) no lo es, pero queda mezclado en el mismo campo que la regla vigila, y la frontera se sostiene solo por revisión.

## Decisión

**1. La allowlist de ADR-074 suma una entrada: `contexts.diagnostico`.** Es un objeto plano con, como máximo, estas tres claves, todas de tipo string:

| Clave | Qué lleva | Ejemplo |
|---|---|---|
| `tipo_payload` | El tipo de lo recibido | `string`, `null`, `object`, `array` |
| `ruta` | La ruta del primer issue de validación: claves del esquema e índices | `offers.1.expires_at`, `(raíz)` |
| `detalle` | El mensaje del validador para ese issue | `Invalid input: expected string, received undefined` |

**2. `scrubEvent` lo proyecta igual que al resto del evento: por lista cerrada.** De `contexts.diagnostico` copia solo esas tres claves y solo si su valor es string. Cualquier otra clave, un valor que no sea string o un objeto anidado se descartan. Agregar una clave exige un ADR, igual que cualquier otro cambio de la allowlist.

**3. Cada valor pasa por el mismo scrub por patrón que el message y se trunca a 300 caracteres.** Si hubo al menos un reemplazo, el evento sale con el tag `scrubbed=true`, como hoy.

**4. El diagnóstico describe la forma del fallo, nunca lo recibido.** Tipos, rutas del esquema y mensajes del validador. No van el cuerpo de la respuesta, fragmentos de él ni valores de sus campos. El scrub del punto 3 es la segunda barrera, no el permiso para relajar esta regla.

**5. El contexto sale del propio error, no de quien lo reporta.** `reportError` lo adjunta cuando el error trae un diagnóstico con esa forma (hoy, `RespuestaInvalidaError.diagnostico`). `reportError` no acepta un contexto arbitrario como argumento.

**6. Con el contexto disponible, el message vuelve a ser un texto fijo.** `RespuestaInvalidaError` conserva «respuesta de ofertas inválida» (y los textos equivalentes de las otras lecturas) como message, y el diagnóstico viaja solo en `contexts.diagnostico`.

## Contrato verificable

La suite de `scrubEvent` (`apps/web/src/lib/error-reporting.test.ts`) sigue siendo el contrato y se amplía así:

1. **Golden test de allowlist**: el evento sintético cargado con todo lo prohibido trae además un `contexts.diagnostico` con las tres claves, una clave extra, un valor numérico y un objeto anidado. Sale con exactamente los campos de la allowlist de ADR-074 más las tres claves string de `contexts.diagnostico`.
2. **Test de supervivencia**: con los fixtures de datos protegidos de ADR-074 puestos en los valores de `tipo_payload`, `ruta` y `detalle`, `JSON.stringify(eventoSaliente)` no coincide con ningún patrón y el evento lleva `scrubbed=true`.
3. **Test de origen**: `reportError` con un `RespuestaInvalidaError` produce un evento con `contexts.diagnostico`; con un `Error` común, no.

## Estado de la implementación

No implementado al 2026-12-16. Hoy `scrubEvent` descarta todo `contexts` salvo `browser` y `os`, y `reportError` no adjunta contexto. Mientras tanto rige lo que hace el PR #1346: el diagnóstico viaja en el message, que ADR-074 permite.

La implementación toca `error-reporting.ts` y su suite (puntos 1 a 3 y 5), y `consultas-transportista.ts` y su test (punto 6).

## Consecuencias

**Positivas.** El diagnóstico de una respuesta inválida se lee en Sentry como campos separados. El message vuelve a ser estable, así que el título del issue no depende de la ruta que falló. El campo que vigila la regla de no interpolar datos queda otra vez sin interpolaciones.

**Negativas y riesgos aceptados.** La allowlist crece por primera vez desde ADR-074: sale del browser un campo cuyo contenido escribe nuestro código. Lo acotan la lista cerrada de claves, el tipo string, el scrub y el truncado. El mensaje del validador lo escribe zod: con los esquemas actuales de `consultas-transportista.ts` nombra el tipo recibido y lo que el esquema esperaba, no el valor; un esquema futuro con `z.record`, `.strict()` o un `refine` con mensaje propio podría meter claves o valores recibidos en `ruta` o `detalle`, y ahí la barrera es el scrub por patrón.

**Fuera de alcance.** Otros contextos, `extra`, `tags` distintos de `scrubbed`, breadcrumbs y datos de usuario siguen descartados. Este ADR no cambia el backend ni la causa del error que motivó el diagnóstico.
