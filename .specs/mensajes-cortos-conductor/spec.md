# Spec: mensajes-cortos-conductor (rediseño, frente 3)

- **Autor**: agente, por pedido del PO del 2026-11-30 («resolver lo que no se construyó»).
- **Estado**: aceptada por las decisiones del PO del 2026-11-30 (ver §2).
- **Vinculada a**: `docs/design/rediseno-2026-11-25/FRENTES.md` §3 («mensajes cortos y predefinidos hacia el conductor, desde el generador y desde quien recibe, leídos por audio»), maquetas `PublicoSeguimiento` y `GeneradorCargaEnCamino`, `.specs/seguimiento-publico-minimizacion/`, `.specs/viaje-por-fases/` §4.
- **Reemplaza a**: `.specs/chat-destinatario-conductor/` (borrador, nunca aceptado). Ese borrador proponía texto libre en los dos sentidos; el PO decidió otra cosa.

## 1. Objetivo

Quien genera la carga y quien la recibe pueden avisarle algo a quien conduce con una frase de una lista cerrada. Booster se la lee por audio al conductor, para que no mire el teléfono.

## 2. Decisiones del PO (2026-11-30)

1. **Solo frases predefinidas, de una vía.** Sin texto libre ni respuesta. No hay contenido que moderar y no se publica ningún dato del conductor.
2. **El chat de texto libre se mantiene.** El conductor conserva su chat con el generador; los mensajes cortos se suman.

Con eso quedan resueltas las siete preguntas del borrador anterior: tabla propia (1), sin texto, foto ni ubicación (2), el generador no ve los mensajes de quien recibe (3), quien recibe no ve ninguna etiqueta del conductor porque no hay respuesta (4), sin notificaciones hacia quien recibe (5), límite por viaje y remitente (6), y esta spec autoriza el código (7).

## 3. Catálogo

`packages/shared-schemas/src/domain/mensajes-cortos.ts`. Cada mensaje es un código; el texto depende de quién lo manda.

| Código | Generador | Quien recibe |
|---|---|---|
| `porton_trasero` | «Recibimos por el portón de atrás.» | «Recibo por el portón de atrás.» |
| `preguntar_al_llegar` | «Al llegar, pregunta por quien recibe.» | «Pregunta por mí al llegar.» |
| `esperar_en_porteria` | «Espera en la portería; salen a recibirte.» | «Espera en la portería; salgo a recibirte.» |
| `recibo_hasta` | «Hoy recibimos hasta las HH:MM.» | «Hoy recibo hasta las HH:MM.» |

`recibo_hasta` lleva una hora de una lista cerrada (cada 30 minutos). Ningún mensaje lleva texto de quien lo envía.

## 4. Entradas y salidas

- `POST /public/tracking/:token/mensajes` — sin sesión, con el token del enlace. Body `{ codigo, hora? }`. Mismas reglas de vigencia que el seguimiento (token inexistente o vencido: 404 neutro).
- `POST /trip-requests-v2/:id/mensajes-cortos` — generador dueño de la carga, con permiso de escritura. Mismo body.
- `GET /assignments/:id/mensajes-cortos` — conductor asignado o quien gestiona la transportista. Devuelve los últimos 20 con `id`, `remitente` (`generador` | `destinatario`), `codigo`, `hora`, `texto`, `creado_en`, `leido_en`.
- `POST /assignments/:id/mensajes-cortos/leidos` — conductor asignado. Body `{ ids }`. Marca la hora en que el teléfono los leyó.
- Solo se envía con la asignación `asignado` o `recogido`; si no, 409 `viaje_cerrado`.
- Límite: 6 mensajes por hora por remitente y viaje, y el mismo mensaje no se repite dentro de 10 minutos. Si se supera, 429 `limite_mensajes`.
- Tabla `mensajes_cortos_viaje` (migración 0096, expand-only). `enviado_por` es nulo para quien recibe: no tiene cuenta.

## 5. Pantallas

- Seguimiento público y detalle de la carga del generador, con el viaje asignado o en camino: «Avísale algo a quien conduce», un botón por frase, y la nota «Booster se lo lee por audio, para que no mire el teléfono.» Tras enviar: «Enviado».
- Conductor: «Mensajes» en la tarjeta del viaje. Cada mensaje nuevo se lee por audio una vez (voz del teléfono, `speechSynthesis`) y queda escrito con quién lo mandó («Quien recibe» o «Quien envía la carga») y la hora, con un botón «Repetir». La pantalla consulta cada 15 segundos.
- Si el teléfono no tiene voz, el mensaje queda escrito y se marca leído igual: nada se pierde.

## 6. Minimización

El enlace público no recibe nada del conductor ni de la transportista: ni respuesta, ni si el mensaje fue leído. El conductor no ve el nombre ni el teléfono de quien manda el mensaje, solo el rol.

## 7. Fuera de alcance

- Respuestas del conductor y avisos de un toque del conductor (frente 9).
- Notificación push del mensaje con la pantalla apagada.
- Que la oficina de la transportista mande mensajes cortos.

## 8. Criterios de éxito

1. El catálogo rechaza un código desconocido, una hora fuera de la lista, `recibo_hasta` sin hora y una hora en un mensaje que no la lleva (test del dominio).
2. Un mensaje enviado desde el enlace público queda guardado con remitente `destinatario` y sin usuario; uno del generador, con su usuario (tests del servicio).
3. El séptimo mensaje de un remitente en una hora y un mensaje repetido dentro de 10 minutos responden 429; un viaje entregado, 409 (tests).
4. Un token inexistente o vencido responde 404 sin distinguir el motivo (test de ruta).
5. La pantalla del conductor muestra el mensaje con su remitente, lo manda a la voz una sola vez y lo marca leído (test de componente).
6. Una prueba E2E envía un mensaje desde el enlace público y otro desde el generador, y comprueba que el conductor ve los dos con el texto del catálogo.
7. `pnpm run ci` en verde.
