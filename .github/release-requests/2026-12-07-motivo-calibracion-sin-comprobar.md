# Release request — el motivo de calibración sin comprobar dice la causa

**Fecha**: 2026-12-07 · America/Santiago
**Pedido**: el PO, el 2026-12-07 («prepara la solicitud de release con #1281»). Esta solicitud queda preparada; la fusiona el agente cuando el PO lo pida.

## Qué entra

Desde el último release (`f83e7e1b`, Release on request 47873795759, SUCCESS el 2026-12-07 14:49) hasta la punta de `main` al fusionar esta solicitud:

- #1281 (`76fb2db6`): solo textos. Con la calibración medida en el camión o con cargas registradas, y sin comprobar, el panel de plataforma (Combustible) deja de mandar a revisar la capacidad declarada: la fila del camión dice «Sin comprobar: lo medido entre cargas no coincide con la marcha; en marcha los datos dan X L por punto» y la baja dice «Sin confirmar: la calibración medida no coincide con la marcha». Con calibración declarada los textos no cambian. En el informe de la desviación (PDF), que no recibe el origen de la calibración, el dato del balance nombra las dos causas. No cambia el método, el esquema ni la versión del análisis (sigue en 10).
- Documentación: #1283.

**Sin migraciones, Terraform ni variables nuevas**: `git diff f83e7e1b..origin/main -- infrastructure apps/api/src/config.ts apps/api/drizzle` no devuelve nada.

**Sin probar con sesión real**: el PR declara que los textos no se vieron en la interfaz con sesión; los cubren los tests del componente y del informe.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200.
- La corrida siguiente de `analisis-combustible` (minuto 7 de cada hora) responde 200 y los 11 análisis siguen en la versión 10: este release no toca el método.
- En el panel de plataforma, Combustible: un camión con calibración medida y sin comprobar muestra el texto nuevo, y uno con calibración declarada conserva el anterior.
- El informe de una desviación con la calibración sin comprobar se descarga y nombra las dos causas.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Al preparar esta solicitud está abierto #1284 (handoff de PLFL57 con el CAN congelado): si se fusiona antes que esta solicitud, entra en el release y hay que sumarlo arriba; si se fusiona después y antes de la aprobación, el release se anula.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076).
