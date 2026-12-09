# Release request — el trabajo marca las desviaciones que el método deja de detectar

**Fecha**: 2026-12-08 · America/Santiago
**Pedido**: el PO, el 2026-12-08 («prepara la solicitud de release con #1293»). Esta solicitud queda preparada; la fusiona el agente cuando el PO lo pida.

## Qué entra

Desde el último release (`76611ed9`, Release on request 47970512771, SUCCESS el 2026-12-08 13:30) hasta la punta de `main` al fusionar esta solicitud:

- #1293 (`5d52722a`): entrega 1 de `.specs/desviaciones-fuera-del-metodo`. Después de analizar cada camión, el trabajo `analisis-combustible` marca las desviaciones abiertas que no vinieron en la corrida: retirada por el método (sigue en la ventana y ya no es candidata; deja de contar en «desviaciones por revisar»), cerrada por antigüedad (salió de los 30 días; sigue contando) o confirmada sin detección (no se retira; queda marcada para Booster). Sin nivel en la corrida o sin serie que cubra la detención, no marca nada y lo deja en el log. La lista de desviaciones del panel trae la marca en cada fila, pero la pantalla no cambia todavía. No cambia el método ni su versión (sigue en 10), ni lo que ve el cliente.
- #1296 (`e18458d8`): solo web, de otra sesión (`.specs/cambio-de-cuenta-mismo-navegador`). La empresa activa se guarda con el usuario que la eligió y se borra al cambiar de usuario; `/me` la borra si no está entre las membresías activas; las demás pestañas siguen el cambio de empresa y vuelven al Inicio. Entró a `main` después de preparar esta solicitud.
- #1298 (`1c82c4de`): solo web, de otra sesión (`.specs/defectos-recorrido-2026-12-08`). Seis defectos del recorrido de prod del 2026-12-08: el panel dice «Esta sección es del personal de Booster.» a quien no lo es; «Regla pendiente» ya no tapa la huella en el Inicio del generador; «Ubicación del vehículo» solo con la carga asignada o en proceso; Equipo dice «Sin correo» en vez del correo de relleno; la ayuda del método ya no nombra el ADR; distancias y temperaturas con coma decimal. Entró a `main` después de preparar esta solicitud.
- #1299 (`bf136dd4`): solo api, de otra sesión (`.specs/ficha-vehiculo-lectura-rapida`). La lectura de trayectos validaba el análisis de combustible guardado dos veces por punto de telemetría; ahora lo valida una vez por vehículo. La salida no cambia; la ficha del vehículo y el panel de la flota deberían cargar más rápido. Entró a `main` después de preparar esta solicitud.
- Documentación: la spec (#1292), los handoffs #1290, #1291, #1284 y #1297, y el de este mismo PR.

**Sin migraciones, Terraform ni variables nuevas**: `git diff 76611ed9..origin/main -- infrastructure apps/api/src/config.ts apps/api/drizzle` no devuelve nada. La marca va dentro de los datos que ya guarda cada desviación.

**Escribe en producción en la primera corrida**: es el primer release de esta serie que cambia filas ya guardadas. Simulado el 2026-12-08 con lecturas de solo lectura, no ejecutado: de las 8 desviaciones abiertas, la del 2026-11-08 queda cerrada por antigüedad y la del 2026-11-12 queda retirada por el método; las otras seis vinieron en la última corrida y no se tocan. La simulación es una aproximación por SQL, no la función corrida contra producción.

**Plazo**: la del 2026-11-12 queda retirada solo si la primera corrida con este release ocurre antes de que cumpla 30 días (2026-12-12, 12:52 de Santiago). Después queda cerrada por antigüedad y la resuelve Booster a mano.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200.
- La corrida siguiente de `analisis-combustible` (minuto 7 de cada hora) responde 200, sin errores, y su respuesta trae `desviacionesMarcadas`. Los 11 análisis siguen en la versión 10.
- En `desviaciones_combustible`, tras esa corrida: exactamente dos filas con marca, las dos de arriba y con el tipo previsto. Si marca otra fila o con otro tipo, avisar al PO antes de seguir.
- «Desviaciones por revisar» en el Inicio del panel baja de 8 a 7.
- De #1296: la web sirve la versión nueva (el código trae `booster.activeEmpresaUid`). Entrar con una cuenta y luego con otra en el mismo navegador sin pasar por «Salir» queda para el PO: desde la sesión no se entra a prod con cuentas reales.
- De #1298: la web sirve la versión nueva (el código trae «Esta sección es del personal de Booster.»). Verlo con cuentas reales queda para el PO.
- De #1299: la ficha de un vehículo con equipo responde sin errores y en menos tiempo que antes (tardaba cerca de 8 s); el dato a mirar es `conversionMs` en el log de la lectura de trayectos.
- En el log de la corrida, si aparece «quedaron sin tocar», anotar qué camión y con qué motivo.
- La corrida de la hora siguiente no vuelve a marcar nada.

## Si hay que deshacer

La marca es un campo dentro de `datos`. Volver al release anterior deja de escribirla y el contador vuelve a contar las retiradas; las marcas ya escritas quedan en la fila sin que nadie las lea. Quitar una marca escrita exige tocar datos de producción y lo decide el PO.

#1296, #1298 y #1299 no guardan nada en el servidor: volver al release anterior los deshace.

## Para que no venza

El workflow despliega solo si el commit de esta solicitud sigue siendo la punta de `main` al aprobar. Al preparar esta solicitud está abierto #1294 (spec de las dos medidas de calibración, de otra sesión): si se fusiona antes que esta solicitud, entra en el release y hay que sumarlo arriba; si se fusiona después y antes de la aprobación, el release se anula.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076).
