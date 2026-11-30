# Frente 6 — Publicar desde lugares guardados y repetir una carga

**Estado**: aceptada (goal del PO del 2026-11-30; frente 6 de `docs/design/rediseno-2026-11-25/FRENTES.md`).
**Se apoya en**: el formulario de publicar (`apps/web/src/routes/cargas.tsx`), las sucursales (`/sucursales`, `routes/sucursales.tsx`) y el Inicio del generador (`components/inicio/`). Ninguna spec se reemplaza.
**No toca**: el matching ni la asignación. «Elegir transportista» tiene su propia spec, `.specs/asignacion-el-generador-elige/` ([ADR-095](../../docs/adr/095-asignacion-el-generador-elige.md)), que el PO aprueba antes de construir.

## Objetivo

Que publicar una carga parta por los lugares que la empresa ya tiene: sus sucursales y las direcciones que ya usó. Un generador con una sucursal publica hacia un destino ya usado sin escribir ninguna dirección, y repite una carga anterior cambiando solo la fecha.

## Entradas

- Las sucursales activas de la empresa (`GET /sucursales`).
- Las cargas que la empresa ya publicó: dirección, región, comuna y coordenadas de su origen y de su destino.
- La carga que se repite: sus datos, con las coordenadas de origen y destino.

## Salidas

1. **Lugares usados** (API, solo generador): `GET /trip-requests-v2/lugares-usados` responde `{ lugares: [...] }`. Cada lugar: `address_raw`, `region_code`, `comuna_code`, `latitude`, `longitude`, `retiros`, `entregas` y `ultimo_uso`. Salen de las últimas 200 cargas de la empresa activa, sin contar las canceladas ni los borradores. Dos cargas comparten lugar cuando coinciden la dirección (sin distinguir mayúsculas ni espacios de más) y la región. Las coordenadas y la comuna son las de la carga más reciente que las tenga. Orden: más usados primero y, a igual uso, el más reciente. Tope: 20.
2. **El detalle de la carga trae sus coordenadas** (`GET /trip-requests-v2/:id`): `origin_latitude`, `origin_longitude`, `destination_latitude` y `destination_longitude`, numéricas o nulas. Solo agrega campos.
3. **Publicar parte por los lugares** (`/app/cargas/nueva`): el formulario queda en tres pasos, «1 · Desde y hasta», «2 · Qué y cuándo» y «3 · Quién recibe».
   - En **Retiro** se ofrecen primero las sucursales y después los lugares donde ya se retiró. En **Entrega**, primero los lugares donde ya se entregó y después las sucursales. Cada opción muestra su nombre o dirección y cuántas veces se usó.
   - Elegir una opción llena dirección, región, comuna y coordenadas. No hay nada que escribir.
   - «Otra dirección» abre el selector de siempre (texto, sugerencias, punto en el mapa). Es la única manera visible de escribir un lugar: mientras hay lugares guardados y no se elige «Otra dirección», el campo de dirección no está en pantalla.
   - Sin sucursales ni lugares usados, el selector aparece directo, como hoy.
   - `?desde=<id de sucursal>` deja esa sucursal elegida como retiro.
4. **Antes de publicar**: un resumen sobre el botón con el recorrido (retiro → entrega), el retiro (día y horas), la carga (tipo y peso) y el precio. El total con IVA sigue saliendo de la sección comercial cuando el modelo de precios nuevo está encendido.
5. **Repetir una carga**: `/app/cargas/nueva?repetir=<id>` abre el formulario con todo lo de esa carga: origen y destino con sus coordenadas, tipo, peso, volumen, descripción, notas, precio, modalidad y destinatario. No copia la referencia (es el número de pedido de esa carga). La ventana de retiro se propone para mañana, a las mismas horas y con la misma duración, y un aviso lo dice. Publicar crea una carga nueva; la original no cambia.
   - Desde el detalle de una carga entregada: botón «Repetir esta carga».
   - Desde el Inicio del generador: bloque «Repetir una carga» con hasta tres recorridos entregados, los más repetidos primero, cada uno con su botón «Repetir». No aparece si no hay entregas ni para un rol que no puede publicar.
6. **Sucursales** (`/app/sucursales`): cada sucursal activa tiene «Publicar desde aquí», y bajo la lista se muestran los «Lugares de entrega frecuentes» con su número de entregas.

Publicar sigue usando `POST /trip-requests-v2` sin cambios: repetir no agrega una ruta de escritura.

## Criterios de éxito

1. `lugaresUsados` (función pura) agrupa por dirección y región, cuenta retiros y entregas por separado, toma coordenadas y comuna de la carga más reciente que las tenga, ordena por uso y respeta el tope. Con pruebas unitarias.
2. `GET /trip-requests-v2/lugares-usados` responde solo con lugares de la empresa activa y exige una empresa generadora.
3. Con una sucursal y un destino ya usado, se publica una carga eligiendo los dos de la lista: el campo de dirección no aparece en pantalla durante todo el flujo, y la carga creada queda con la dirección, la región y las coordenadas de la sucursal y del destino usado.
4. Desde una carga entregada, «Repetir esta carga» abre el formulario completo; cambiando solo la fecha del retiro se publica, y la carga nueva tiene el mismo origen, destino, tipo, peso y precio que la original, otro código y otra fecha.
5. Una prueba E2E (`apps/web/e2e-conductor/publicar-y-repetir.spec.ts`) comprueba 3 y 4 con una generadora sembrada: una sucursal y una carga entregada. Registra además todo lo que se teclea al publicar: solo el peso y las fechas.
6. El Inicio del generador muestra «Repetir una carga» cuando hay entregas, y el enlace lleva a `?repetir=` con la carga más reciente de ese recorrido.

## Fuera de alcance

- **Elegir transportista**: ADR-095 y su spec. El matching no se toca.
- **Mapa de la ruta y huella esperada antes de publicar**: hoy no existe una estimación previa a la carga (la distancia se calcula al crearla). El ahorro de la ruta ecoeficiente quedó fuera por decisión del PO del 2026-11-30 (Routes API no entrega consumo en Chile).
- **Carta de porte** al publicar: frente 8 de `.specs/comision-dentro-del-precio/`.
- **Mis cargas con «qué pasa ahora»** y la carga que espera una decisión: depende de la asignación de ADR-095; va con esa spec.
- **Lugares de entrega como dato editable** (nombre propio, quién recibe, «Agregar lugar»): los lugares frecuentes salen de las cargas, sin tabla nueva.
- **Borradores**, y **día y franja horaria** en vez de los dos campos de fecha y hora.
- **Enlace de seguimiento enviado automáticamente**: ya ocurre al asignar cuando la carga tiene destinatario (`.specs/seguimiento-enlace-destinatario/`, `.specs/seguimiento-por-correo/`). Ofrecerlo desde el Inicio queda pendiente.
