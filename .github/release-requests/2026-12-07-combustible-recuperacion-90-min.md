# Release request — método de combustible, entrega 3: la recuperación del nivel se mira hasta 90 min

**Fecha**: 2026-12-07 · America/Santiago
**Pedido**: el PO, el 2026-12-07 («prepara la solicitud de release con #1277»). Esta solicitud queda preparada; la fusiona el agente cuando el PO lo pida.

## Qué entra

Desde el último release (`539b263b`, Release on request 47842877848, SUCCESS el 2026-12-07 12:29) hasta la punta de `main` al fusionar esta solicitud:

- #1277 (`eba5f9f3`): entrega 3 de `.specs/metodo-combustible-cobertura`. Además de los 10 a 30 minutos de siempre, el método mira el nivel entre 30 y 90 minutos después de salir, sumando lo que quemó el motor; si recupera al menos la mitad de la baja, la detención deja de ser candidata. No mira más allá de una carga; sin contador del motor usa solo el nivel. La detención que recupera tarde sigue contando como lectura alterada para el balance de las demás. El análisis pasa a la versión 10 y el informe del período dice que la baja es candidata si el nivel no la recupera en los 90 minutos siguientes. El PR declara que la sensibilidad baja en 1 confirmación de 31 con la extracción simulada de 50 L, y que el criterio 6 de la spec no se cumple del todo.
- Documentación: #1278, #1279 y #1280.

**Sin migraciones, Terraform ni variables nuevas**: `git diff 539b263b..origin/main -- infrastructure apps/api/src/config.ts apps/api/drizzle` no devuelve nada.

**Memoria del trabajo `analisis-combustible`**: no se midió para esta entrega. La corrida anterior, con la versión 9, terminó en 19,2 s sin errores ni reinicios (2026-12-07 13:07).

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión.
- La corrida siguiente de `analisis-combustible` (minuto 7 de cada hora) responde 200, sin errores ni reinicios por memoria, y deja los 11 análisis en la versión 10.
- Las desviaciones guardadas: antes de este release son 8, todas `sin_confirmar` y sin resolución. En la medición del PR, 11 candidatas de las ocho ventanas dejan de serlo; mirar cuántas de las 8 guardadas siguen y qué pasa con las que el método ya no detecta.
- El informe del período se descarga y su texto de «cómo se decide» nombra los 90 minutos.
- El cliente no ve desviaciones nuevas que no estén confirmadas.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Al preparar esta solicitud está abierto #1281 (texto del motivo de calibración sin comprobar en la web): si se fusiona antes que esta solicitud, entra en el release y hay que sumarlo arriba; si se fusiona después y antes de la aprobación, el release se anula.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076).
