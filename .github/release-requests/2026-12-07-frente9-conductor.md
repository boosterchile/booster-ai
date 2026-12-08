# Release request — rediseño, frente 9: el conductor con voz honesta y «Tu Booster»

**Fecha**: 2026-12-07 · America/Santiago
**Pedido**: el PO, el 2026-12-07 (goal del frente 9: «hay una solicitud de release a producción fusionada, esperando la aprobación del PO»).

## Qué entra

Desde `47b7750b` (Release on request 47964414869, aprobado por el PO el 2026-12-07 y **todavía desplegando** al preparar esta solicitud) hasta la punta de `main` al fusionar esta solicitud. Solo cambia la web (`apps/web`, `packages/ui-tokens`) y la spec `.specs/frente9-conductor/`:

- #1286 (`46dc37ec`): el Inicio del conductor empieza por el saludo (empresa y patente arriba, en chico) y sigue con el viaje; el aviso de seguridad va al pie. Con la activación por voz apagada ninguna parte de la pantalla nombra «Oye Booster»: hay un micrófono «Toca y dilo con la voz» con las frases de cada fase («confirmar retiro», «confirmar entrega», «incidente», «repetir»). Ningún comando confirma por sí solo.
- #1287 (`491e8cc2`): `/app/conductor/configuracion` pasa a ser «Tu Booster»: tamaño de letra, color, contraste alto, avisos por audio y dos voces. Se guarda en el teléfono y se aplica solo en las pantallas del conductor. Trae el E2E `conductor-voz-honesta.spec.ts`.
- #1288 (`e6c1b490`): en ruta, «Voy con demora» y «Falla mecánica» a un toque; el panel de incidente con cinco motivos de un toque y «Emergencia: llamar al 133»; sin viajes, «Antes de salir»; al entregar, «Tu manejo en este viaje» si el API tiene el mensaje y «Por hoy, eso es todo.» si no queda otro viaje.
- El handoff de este mismo PR.

**Sin migraciones, Terraform, variables ni cambios en el API**: `git diff --stat 47b7750b..origin/main -- infrastructure apps/api` no devuelve nada. No se enciende ninguna bandera: `wake_word_voice_activated` sigue apagada y `PRICING_V3_ACTIVATED` no se toca.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión.
- Con una cuenta de conductor: el Inicio parte con «Buenos días/Buenas tardes/Buenas noches, <nombre>» y no contiene «Oye Booster», con viaje y sin viaje.
- En «Tu Booster», «Muy grande» agranda la letra de las dos pantallas del conductor y sigue elegida al salir de la cuenta y volver a entrar; fuera de esas pantallas la aplicación se ve igual que antes.
- Con un viaje en ruta: «Voy con demora» responde «Quedó avisado…» y el incidente aparece en el detalle de la carga de quien la envía. **Ojo**: es un incidente real sobre un viaje real; probar con un viaje de prueba.
- «Tu manejo en este viaje» no se pudo comprobar antes del release con un mensaje real: el seed del E2E no genera telemetría de manejo. Mirarlo en la primera entrega de un camión con equipo.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Al preparar esta solicitud está abierto #1284 (handoff de PLFL57): si se fusiona después de esta solicitud y antes de la aprobación, el release se anula. Aprobar cuando el release 47964414869 haya terminado: el workflow no parte con otro deploy a prod en curso.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076).
