# Frente 9 — El conductor: voz honesta, personalización y calidez

**Estado**: aceptada (goal del PO del 2026-12-07; frente 9 de `docs/design/rediseno-2026-11-25/FRENTES.md`).
**Se apoya en**: `inicio-conductor`, `conductor-tarjeta-guiada`, `viaje-por-fases` (frente 3), `mensajes-cortos-conductor`, `wake-word-porcupine` ([ADR-036](../../docs/adr/036-wake-word-voice-driver.md)) y `frente4-alta-primer-viaje` §5 (texto del conductor sin viajes).
**Reemplaza**: la salida 4 de `inicio-conductor` («Card calma "Oye Booster"»). El goal del PO fija que el Inicio no nombra la frase con la activación por voz apagada.
**No toca**: el API, el esquema de la base, el flujo de retiro y entrega, la evidencia de entrega, ni las pantallas de otros roles.

## Objetivo

Que la pantalla de quien conduce diga solo lo que es cierto sobre la voz, abra con el saludo y el viaje, se pueda adaptar a la persona (letra, color, contraste y voz) y le hable en frases cortas, escritas para quien maneja.

## Entradas

- `GET /me` (nombre, empresa activa) y `GET /me/assignments` (viajes y patente).
- La bandera `wake_word_voice_activated` y la preferencia del conductor (`services/wake-word-preference.ts`). **La activación por voz está encendida solo con las dos encendidas.**
- Web Speech API del navegador (reconocimiento con un toque y síntesis de voz).
- `POST /assignments/:id/incidents` (incidente, ya existe) y `GET /assignments/:id/coaching` (mensaje de manejo tras la entrega, ya existe).
- La paleta `conductorPresets` de `packages/ui-tokens`.
- `localStorage` del teléfono: las preferencias se guardan ahí, no en la cuenta.

## Diferencias entre cada captura y la pantalla real

Comparación hecha el 2026-12-07 contra `main` en `92abc9ac`, leyendo `routes/conductor.tsx`, `routes/conductor-configuracion.tsx` y sus componentes. «Entra» va en este frente; «Fuera» queda anotado abajo.

### `Main` · Próximo viaje (`/app/conductor`)

| Diferencia | Qué se hace |
|---|---|
| La cabecera dice «Conductor» y el nombre completo; la maqueta dice empresa y patente, y saluda («Buenas tardes, Rosa»). | Entra. |
| La tarjeta «Di "Oye Booster"» se muestra siempre; la maqueta muestra un micrófono con «Toca y dilo con la voz» y lo que se puede decir. | Entra. La pantalla del conductor no tenía ningún control de voz: se monta el reconocimiento con un toque. |
| El aviso de seguridad es una caja ámbar «No uses WhatsApp manejando»; la maqueta lo deja al pie: «Con el camión en marcha, Booster te habla. El teléfono se queda quieto.» | Entra. |
| «Tu camión reporta la posición automáticamente. No necesitas hacer nada.» frente a «Tu camión reporta la posición solo. No tienes que hacer nada.» | Entra (texto). |
| El botón «Confirmar retiro» va debajo de la tarjeta; la maqueta lo pone dentro del bloque verde, con «Tócalo cuando la carga esté arriba del camión.» | Fuera: es la estructura del frente 3, ya aceptada. |
| La maqueta muestra el mapa siempre y la tarjeta «Ruta ecoeficiente» con litros de ahorro. | Fuera: el mapa se abre con «Cómo llegar» (`mapa-unico-viaje`); el ahorro quedó fuera por decisión del PO del 2026-11-30. |
| «Recibe en … · Llamar» como tarjeta propia. | Fuera: el contacto ya está en la tarjeta (`DatosLibresViaje`). |

### `ConductorEnCamino` (`/app/conductor`)

| Diferencia | Qué se hace |
|---|---|
| Saludo «Buen camino, Rosa». | Entra. |
| «Si pasa algo, un toque»: «Voy con demora» y «Falla mecánica». No existe. | Entra: cada botón registra el incidente con un toque. |
| Micrófono con «Confirmar entrega», «incidente», «repetir». | Entra. |
| Barra de tres pasos (retiro, en camino, entrega) dentro del bloque. | Fuera: frente 3. |

### `ConductorEntregado` (`/app/conductor`)

| Diferencia | Qué se hace |
|---|---|
| Saludo de cierre «Listo, Rosa. Una menos.»; hoy dice «Entrega confirmada. ¡Gracias!». | Entra. |
| «Tu manejo en este viaje». No existe en la pantalla del conductor. | Entra, con el mensaje que ya genera el API tras la entrega. Si no hay mensaje, el bloque no se muestra. |
| «Después · Mañana 08:00 · Coquimbo → Ovalle · Por hoy, eso es todo.» | Parcial: la lista «Después» ya existe; se suma la frase de cierre cuando no queda otro viaje. |
| Huella, tabla de medición, nivel y certificado. | Ya está (`ResultadoViaje`, frente 2). |

### `ConductorSinViajes` (`/app/conductor`)

| Diferencia | Qué se hace |
|---|---|
| «Antes de salir»: ubicación del teléfono y avisos por audio, con «Encender avisos por audio». Hoy solo hay un chip «GPS activo». | Entra. |
| «La voz, por ahora, con un toque. En cada viaje vas a ver un micrófono. "Oye Booster", sin tocar nada, llega pronto.» | Entra **sin la segunda oración**: nombra la frase con la activación apagada, y el criterio del frente lo prohíbe. |
| Enlace «Letra, color y voz». | Entra. |
| Icono de camión en lugar de la bandeja. | Entra. |
| «Camino despejado.» y su texto. | Ya está (frente 4). |

### `ConductorAjustes` (`/app/conductor/configuracion`)

| Diferencia | Qué se hace |
|---|---|
| Título «Configuración del Modo Conductor»; la maqueta dice «Tu Booster · Se guarda en este teléfono.» | Entra. |
| Tamaño de la letra (Normal, Grande, Muy grande). No existe. | Entra. |
| Color y «Contraste alto, para el sol». No existen. | Entra, con la paleta de los tokens. |
| «La voz de Booster»: avisos por audio, Voz 1 tranquila y Voz 2 animada. Hoy hay una casilla «Audio coaching automático». | Entra. Las dos voces son la misma voz en español del teléfono, con distinto ritmo y tono: el navegador no garantiza dos voces distintas. |
| Permisos en dos filas cortas: ubicación «Lista», micrófono «Solo cuando lo tocas». | Entra. |
| «Cómo funciona Booster contigo» plegado. Hoy la explicación técnica y legal está siempre abierta y habla de «aceptar oferta». | Entra: plegada y sin ofertas. |
| «Salir de la cuenta» como botón ancho al pie. | Entra. |
| La tarjeta «Activación por voz · Próximamente». | Con la bandera apagada no se muestra; con la bandera encendida queda como interruptor dentro de «La voz de Booster». |

### `ConductorDocumentos` (sección del viaje)

| Diferencia | Qué se hace |
|---|---|
| Documentos del conductor (licencia) y del camión (permiso, revisión técnica, SOAP). | Fuera: el conductor no tiene hoy una ruta del API que se los entregue. |
| «Avisar a mi oficina». | Fuera: no existe ese aviso. |
| Documentos «de este viaje». | Ya está (`DocumentosViajeConductor`). |

### `ConductorIncidente` (panel del viaje)

| Diferencia | Qué se hace |
|---|---|
| Lista desplegable y botón «Avisar»; la maqueta tiene cinco botones de un toque: «Voy con demora», «Falla mecánica», «Problema con la carga», «Accidente», «Otra cosa». | Entra. Son los cinco tipos que ya acepta el API. |
| «Emergencia: llamar al 133». | Entra (enlace `tel:`). |
| «Le avisamos a tu oficina y a quien espera la carga, con la hora y el lugar.» | Entra con el texto de lo que ocurre: el incidente queda en el viaje con su hora y se avisa a quien envió la carga. No se avisa a la oficina ni se guarda el lugar. |
| «O dilo con la voz». | Fuera: los comandos de voz no distinguen el motivo. |

## Salidas

1. **Voz honesta.** Con la activación por voz apagada, ninguna parte de `/app/conductor` muestra la frase «Oye Booster». El viaje destacado muestra un micrófono con «Toca y dilo con la voz» y las frases que esa fase acepta; al tocarlo, el navegador escucha una frase y abre la misma confirmación que el botón. Si el navegador no reconoce voz, la tarjeta no se muestra. Con la activación encendida, se muestra el estado real del micrófono (`WakeWordBanner`), como hasta ahora.
2. **Comandos.** «Confirmar retiro» (nuevo), «confirmar entrega», «incidente» y «repetir». Ninguno confirma por sí solo: retiro y entrega abren la confirmación de siempre; «incidente» abre el panel; «repetir» lee en voz alta el viaje y lo que sigue.
3. **Orden del Inicio.** Primero el saludo (empresa y patente arriba, en chico) y enseguida el viaje o el estado vacío. El saludo cambia con la fase: por la hora del día, «Buen camino» en ruta, «Listo, <nombre>. Una menos.» al entregar. El aviso de seguridad va al pie.
4. **«Tu Booster»** (`/app/conductor/configuracion`): tamaño de letra, color, contraste alto, avisos por audio y voz. Todo se guarda en el teléfono y se aplica al instante en las dos pantallas del conductor; al salir de ellas, la aplicación vuelve a su aspecto normal.
   - Letra: Normal (100 %), Grande (112,5 %), Muy grande (125 %).
   - Color: verde Booster por defecto (DESIGN.md 8.1) y seis de `conductorPresets`. El color elegido reemplaza al verde de la acción principal solo en las pantallas del conductor.
   - Contraste alto: textos y bordes grises pasan a oscuros.
   - Voz: «Voz 1 · tranquila» y «Voz 2 · animada»; elegir una la hace sonar.
5. **Avisos de un toque en ruta**: «Voy con demora» y «Falla mecánica» registran el incidente sin abrir un formulario.
6. **Incidente de un toque**: cinco motivos, emergencia al 133.
7. **Sin viajes**: bloque «Antes de salir», tarjeta de la voz y enlace a «Letra, color y voz».
8. **Cierre**: frase de cierre y «Tu manejo en este viaje» cuando el API tiene el mensaje.
9. **Textos**: sin la palabra «coaching» ni menciones a ofertas en lo que ve quien conduce.

## Criterios de éxito

1. Con la bandera o la preferencia apagadas, `/app/conductor` no contiene el texto «Oye Booster», con viaje y sin viaje. Pruebas de componente y E2E.
2. El primer elemento con texto del Inicio es el saludo, y lo que sigue es el viaje o el estado vacío; el aviso de seguridad queda después. Prueba de componente y E2E.
3. Elegir «Muy grande» cambia el tamaño de la letra de la pantalla; al cerrar la sesión y volver a entrar en el mismo teléfono, se conserva. E2E.
4. Color y contraste se aplican y se conservan igual; fuera de las pantallas del conductor no queda ningún atributo aplicado. Pruebas de componente.
5. Decir «confirmar retiro» abre la confirmación del retiro y no llama al API; «repetir» habla; un comando que la fase no acepta no hace nada. Pruebas de componente con el reconocedor simulado.
6. «Voy con demora» llama a `POST /assignments/:id/incidents` con `demora` y muestra que quedó avisado. Prueba de componente.
7. El panel de incidente muestra los cinco motivos y el enlace al 133. Prueba de componente.
8. El contraste de cada color con texto blanco cumple WCAG AA (lo comprueba `contrast.test.ts` de los tokens) y axe no encuentra faltas en las dos pantallas. E2E con `revisarPantalla`.
9. `pnpm run ci` en verde y el E2E del PR en verde.

## Entregas

1. **Inicio**: voz honesta, comandos, saludo, orden y aviso al pie (salidas 1 a 3).
2. **«Tu Booster»** (salida 4) y el E2E `apps/web/e2e-conductor/conductor-voz-honesta.spec.ts`, que cierra el «Hecho cuando» del frente.
3. **Calidez**: avisos de un toque, incidente, sin viajes, cierre y textos (salidas 5 a 9).

## Fuera de alcance

- **Documentos del conductor y del camión en la pantalla del conductor**, y **«Avisar a mi oficina»**: piden rutas nuevas del API. Se propone aparte.
- **Estructura del bloque del viaje** (botón dentro del bloque verde, barra de pasos, mapa siempre visible): es del frente 3, ya aceptado.
- **Ahorro de la ruta ecoeficiente**: fuera por decisión del PO del 2026-11-30.
- **Elegir el motivo del incidente por voz**.
- **Preferencias guardadas en la cuenta**: se guardan en el teléfono, como dice la maqueta. Otro teléfono parte con los valores normales.
- **Modo de una mano** (DESIGN.md §6): no está en las maquetas.
- **Resumen de manejo con cifras propias** («Sin frenadas bruscas»): se muestra el mensaje que el API ya genera; no se construye un resumen nuevo.
- **La voz en producción**: la bandera `WAKE_WORD_VOICE_ACTIVATED` sigue apagada; encenderla es decisión del PO.
