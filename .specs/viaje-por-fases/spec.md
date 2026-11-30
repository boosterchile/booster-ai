# Spec: viaje-por-fases (rediseño, frente 3)

- **Autor**: agente, por objetivo del PO del 2026-11-30.
- **Estado**: aceptada por el objetivo del PO («El frente 3 de `docs/design/rediseno-2026-11-25/FRENTES.md` está terminado…»).
- **Vinculada a**: `docs/design/rediseno-2026-11-25/FRENTES.md` §3, `MAPA.md` (maquetas `Main`, `ConductorEnCamino`, `ConductorEntregado`, `ConductorIncidente`, `TransportistaViajeDetalle`, `GeneradorCargaEnCamino`, `GeneradorCargaEntregada`, `PublicoSeguimiento`, `PublicoSeguimientoEntregado`), `.specs/seguimiento-publico-minimizacion/`, `.specs/conductor-tarjeta-guiada/`, ADR-091 (sello), ADR-066 (migraciones expand-only).

## 1. Objetivo

Un mismo viaje, visto por quien conduce, la empresa de transporte, quien genera la carga y quien la recibe, abre con un bloque que cambia en cada fase: próximo viaje, en camino, entregado. Al entregar queda registrado si la confirmación ocurrió en el destino; cuando no, la entrega queda «sin evidencia de posición» y el certificado lo declara.

## 2. Criterio de término (del frente)

Una prueba E2E recorre un viaje completo y comprueba que el primer bloque visible cambia en cada fase para los cuatro usuarios, y que una entrega confirmada lejos del destino queda marcada como sin evidencia de posición.

## 3. Alcance

### 3.1 Evidencia de posición de la entrega

- Al confirmar una entrega (conductor o generador), el API compara la última posición conocida del camión con el destino geocodificado del viaje.
  - Posición: la de `resolverPosicionEnVivo` (Teltonika o, si no hay, teléfono del conductor). La que el teléfono envía en el cuerpo se usa cuando el servidor no tiene una vigente, o cuando la del servidor también es del teléfono y es más vieja. La del equipo del camión no se reemplaza nunca. Vigencia: 5 minutos.
  - Radio: `GEOFENCE_ENTREGA_RADIUS_M`, 300 m por defecto.
- Resultado, uno de cuatro estados: `en_destino`, `lejos`, `sin_posicion`, `sin_destino`. Solo `en_destino` es evidencia de posición.
- La entrega nunca se rechaza por esto. Lo que falta queda declarado.
- Se guarda en `asignaciones` (migración 0095, expand-only): `entrega_posicion_estado`, `entrega_distancia_m`, `entrega_latitud`, `entrega_longitud`, `entrega_posicion_fuente`, `entrega_receptor_nombre`. Una entrega anterior a esta regla queda con el estado nulo: ni se afirma ni se niega.
- Quién recibe: el conductor puede anotar el nombre al confirmar (opcional, hasta 120 caracteres; se propone el destinatario de la carga).
- El evento `entrega_confirmada` suma `evidencia_posicion` a su carga útil.

### 3.2 Certificado

- En «Trayecto», el certificado imprime «Entrega confirmada a N m del destino.» con evidencia, y «Entrega confirmada sin evidencia de posición.» sin ella. Con el estado nulo no imprime nada. La reemisión hereda el dato.

### 3.3 La entrega se activa al llegar

- `POST /assignments/:id/llegada` (conductor asignado; no escribe nada) responde `{ estado, distancia_m, detenido, puede_confirmar }` con la misma regla, y `detenido` = velocidad menor que 5 km/h o sin dato de velocidad. Es POST porque el teléfono manda su última posición en el cuerpo: el reporte al servidor se espacia (10 a 25 s) y la pantalla ya conoce el punto siguiente.
- En camino, «Confirmar entrega» queda activo cuando el camión está en el destino y detenido, o cuando no hay con qué comprobarlo (sin posición o sin destino geocodificado). Si la posición dice que está lejos o en marcha, el botón queda inactivo con la frase «Se activa cuando llegues y el camión esté detenido».
- Siempre existe la salida «Entregar sin estar en el destino», que avisa que quedará sin evidencia de posición. Un botón olvidado o un destino mal geocodificado no congela la operación.

### 3.4 El bloque superior por fase

Un bloque `bloque-fase` con `data-fase` = `proximo`, `en_camino` o `entregado`, primero en el contenido de:

| Usuario | Pantalla | Próximo | En camino | Entregado |
|---|---|---|---|---|
| Conductor | `/app/conductor` | «Tu próximo viaje» y la ruta | «En camino» y «Vas a …» | «Entregado», quién recibió y la evidencia; el resultado del viaje ocupa ese lugar |
| Transportista | `/app/asignaciones/$id` | «Próximo viaje» | «En camino» | «Entregado» con la evidencia |
| Generador | `/app/cargas/$id` | «Tu carga tiene transportista» | «Tu carga va en camino a …» | «Tu carga llegó a …» con la evidencia |
| Quien recibe | `/tracking/$token` | «Tu carga tiene camión asignado» | «Tu carga viene en camino» | «Tu carga llegó», con la huella y su sello |

- En la pantalla del conductor el aviso de seguridad y la invitación a la voz pasan debajo del viaje.
- En el seguimiento público, con la carga entregada no se muestran las tarjetas de posición y progreso.
- El botón del retiro se llama «Confirmar retiro».
- «Incidente» está disponible también en camino, con los motivos cerrados que ya existen.

### 3.5 Lecturas

`evidencia_entrega` (`estado`, `distancia_m`, `con_evidencia_posicion`, `receptor_nombre`) se suma a `GET /assignments/:id`, `GET /assignments/:id/resultado` y `GET /trip-requests-v2/:id`. El seguimiento público suma `entrega` (`entregado_en`, `con_evidencia_posicion`) y `huella` (`kg_co2e`, `presentacion`) solo con el viaje entregado; no expone el nombre de quien recibió, la distancia ni coordenadas (minimización).

## 4. Fuera de alcance

- Por el objetivo del PO: el ahorro de la ruta ecoeficiente y los paneles de carta de porte y guía de despacho.
- **Mensajes cortos predefinidos hacia el conductor.** El canal desde quien recibe es `.specs/chat-destinatario-conductor/`, en borrador con siete decisiones del PO pendientes y sin autorización de código. Se hace completo cuando el PO las responda.
- **Foto de la entrega.** La columna `evidencia_entrega_url` existe, pero el conductor no tiene hoy ninguna vía de subida y el entorno de pruebas no tiene almacenamiento de archivos. Queda para una entrega propia.
- **Un solo mapa que parte de la posición real del camión.** Depende del componente de mapa común, pendiente del frente 8.
- La entrega activada al llegar para camiones de una ruta con varias cargas no cambia: cada parada usa su propio destino.

## 5. Criterios de éxito

1. `evaluarEvidenciaEntrega` da `en_destino` dentro del radio, `lejos` fuera, `sin_posicion` sin posición vigente o con 0,0, y `sin_destino` sin destino geocodificado (test unitario).
2. Confirmar una entrega con la última posición a más de 300 m del destino guarda `entrega_posicion_estado = 'lejos'` con su distancia, y la entrega queda confirmada (test del servicio; contra la base real, la prueba E2E del criterio 6).
3. Confirmar con la posición en el destino guarda `en_destino` (test del servicio y prueba E2E).
4. El certificado de una entrega sin evidencia contiene «Entrega confirmada sin evidencia de posición.» en una sola línea; el de una con evidencia, la distancia; el de una entrega sin dato, ninguna de las dos (test del generador de PDF).
5. La migración 0095 solo agrega columnas anulables y pasa `check-migration-safety`.
6. `apps/web/e2e-conductor/viaje-por-fases.spec.ts` recorre un viaje: en próximo, en camino y entregado comprueba, para conductor, transportista, generador y seguimiento público, que `bloque-fase` es el primer bloque visible del contenido, que su fase es la esperada y que su texto cambió respecto de la fase anterior. En un segundo viaje, entregado lejos del destino, comprueba que conductor, transportista, generador y seguimiento público lo muestran sin evidencia de posición y que el API lo guardó así.
7. `pnpm run ci` en verde.

## 6. Riesgos

- Un destino mal geocodificado marcaría «lejos» entregas correctas. Mitigación: radio de 300 m, la entrega no se bloquea y el texto dice «sin evidencia de posición», no que la entrega esté mal.
- La posición del teléfono es la que envía el propio conductor: es evidencia de la misma calidad que la traza del viaje sin Teltonika.
