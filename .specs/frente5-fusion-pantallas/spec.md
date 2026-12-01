# Frente 5 — Fusión de pantallas: Flota, Viajes y Empresa

**Estado**: aceptada (pedida por el PO el 2026-11-30; el mismo día aceptó las cinco recomendaciones, D1 a D5). Cambia contrato de interfaz: qué pantallas existen y en qué dirección.
**Completa**: el frente 5 de `docs/design/rediseno-2026-11-25/FRENTES.md`, viñeta «Cumplimiento, Seguimiento de flota y Trayectos pasan a vivir dentro de Flota y del detalle de vehículo. Zonas pasa a Empresa. Pagos y Cobra hoy son pestañas de Viajes».
**Se apoya en**: `.specs/frente5-dos-servicios/` (menú por servicio, en prod), `.specs/frente8-menu-superior/` (menú por grupos), `.specs/booster-fleet-rediseno/` (panel por severidad y detalle sobre eje de tiempo) y `.specs/una-sola-verdad-por-dato/` (una cifra, un cálculo).
**Maquetas**: `capturas/TransportistaFlota.jpg`, `TransportistaVehiculo.jpg`, `TransportistaViajes.jpg`, `TransportistaPagos.jpg`, `TransportistaEmpresa.jpg`.

## Problema

El menú superior ya tiene cinco entradas, pero cada entrada abre una fila de pestañas que son las pantallas de antes, sin cambios:

| Entrada | Pantallas de hoy (cada una con su dirección) |
|---|---|
| Flota | Booster Fleet, Seguimiento de flota, Trayectos, Vehículos, Conductores, Cumplimiento, Dispositivos |
| Viajes | Servicios, Rutas, Cobra hoy, Liquidaciones |
| Empresa | Empresa, Equipo, Zonas de matching |

Son catorce pantallas detrás de tres entradas. El mismo camión tiene dos fichas (`/app/booster-fleet/vehiculos/$id` y `/app/vehiculos/$id`, con `/live` e `/historial`), y los documentos pendientes se resuelven en una pantalla distinta de donde se ven.

## Objetivo

Que cada entrada del menú abra **una** pantalla con vistas internas, como en las maquetas, y que cada camión tenga una sola ficha. Las direcciones antiguas siguen funcionando y llevan a la vista que las reemplaza.

## Entradas

- `me` (rol, banderas de `flagsDe`, `productoDe`) y la bandera `rutas_api_activada`.
- Los mismos endpoints de hoy, con una ampliación de solo lectura aceptada por el PO el 2026-11-30: `GET /assignments` admite `?estado=entregados` (los 50 más recientes) y cada viaje trae `trip.origen_alta`, `delivered_at` y `huella` con su presentación. Sin `estado` responde lo mismo que antes más esos campos. La vista Entregados y el origen del viaje no se podían construir solo en la web: el listado entregaba únicamente viajes en curso. No cambia esquema ni permisos.

## Salidas

### 1. Flota: una pantalla, cuatro vistas (`/app/flota`)

La pantalla es el panel de Booster Fleet de hoy (frase de estado, barra de severidad, cuatro cifras) con un selector de vista debajo de las cifras. La vista vive en la dirección como `?vista=`:

| Vista | Contenido | Viene de |
|---|---|---|
| `combustible` (por defecto) | Camiones agrupados por gravedad, lo que está en orden colapsado; a la derecha «Flota ahora» (mini mapa), Documentos y Mantenciones | `booster-fleet.tsx` |
| `documentos` | Documentos pendientes de camiones y conductores, con «Subir» en cada fila | `cumplimiento.tsx` |
| `mantenciones` | Vencidas, próximas y programadas, con «Programar mantención» | `components/booster-fleet/mantenciones-flota.tsx` |
| `mapa` | Mapa en vivo a pantalla completa con la lista de camiones | `flota.tsx` |

- **Vehículos y Conductores** dejan de ser pestañas. Son listas que se abren desde la pantalla: «Ver los N camiones» y «Ver los N conductores» en la cabecera de la vista, y cada fila abre su ficha. Conservan sus direcciones (`/app/vehiculos`, `/app/conductores`) y el alta (`/nuevo`).
- **Trayectos** deja de ser pantalla de flota: los trayectos de un camión están en su ficha (§2). «Analizar trayecto» y «Comparar trayectos» llevan a la ficha con el trayecto marcado.
- **Dispositivos** (`/app/admin/dispositivos`) sale del menú: es una tarea de instalación, no diaria. Queda enlazada desde la ficha del camión («Equipo») y desde Empresa.
- **Roles**: el panel por severidad lo ven hoy el dueño y el admin (`puedeVerBoosterFleet`); el despachador y el visualizador ven el mapa. Se mantiene: quien no puede ver el panel entra a `/app/flota` en la vista `mapa` y su selector solo ofrece las vistas que su rol ya tenía (mapa y documentos).

### 2. Una sola ficha de camión (`/app/vehiculos/$id`)

La ficha une las dos de antes en una página: el resumen del camión (patente, equipo, último trayecto, consumo, alertas y última posición), la parte de Booster Fleet para quien ve el panel de flota (la semana sobre el eje de tiempo, trayectos de la semana, combustible, documentos y mantención) y la configuración (equipo, datos y documentos).

- «Editar datos» es la configuración de la misma ficha (`#configuracion`), que ya existía; no hay una dirección `/editar`. «Subir o renovar documentos» la abre.
- **Decisión del PO del 2026-11-30**: la posición en vivo, el recorrido y los trayectos quedan como subpáginas del camión, enlazadas desde la ficha (`/app/vehiculos/$id/live`, `/historial` y `/trayectos`). El vivo y el recorrido son mapas a pantalla completa y los trayectos traen paginación, pestañas y detalle; como secciones de una página perdían eso.
- La lista de trayectos de toda la flota (`/app/trayectos`) se retira (D5): los trayectos se ven por camión.

### 3. Viajes: una lista, cuatro vistas (`/app/viajes`)

| Vista (`?vista=`) | Contenido | Viene de |
|---|---|---|
| `hoy` (por defecto) | Viajes de hoy, propios y de Booster Spot, en una sola lista con origen, camión y conductor, estado y «Qué pasa ahora» | `servicios.tsx` |
| `proximos` | Los que vienen | `servicios.tsx` |
| `entregados` | Entregados, con su huella y sello | `GET /assignments?estado=entregados` |
| `pagos` | Liquidaciones | `liquidaciones.tsx` |

- La vista `pagos` existe solo con `verFinanzas` y con Booster Spot contratado, igual que hoy la pestaña.
- **Rutas** (con la bandera) es una acción de la lista —«Juntar en una ruta»— y conserva su pantalla `/app/rutas`; deja de ser pestaña.
- **Cobra hoy** no se construye (decisión del PO). Su pantalla actual queda enlazada desde la vista `pagos` tal como está, sin pestaña propia (D3).
- «Nuevo viaje propio» es el botón principal de la pantalla.

### 4. Empresa: una pantalla (`/app/empresa`)

Una página con tarjetas: Servicios (ya en prod), Huella, Zonas donde recibes ofertas, Datos de la empresa, Equipo y Avisos de combustible.

- **Zonas** (aprobado por el PO el 2026-11-25): la tarjeta lista las zonas activas y «Cambiar zonas» abre el editor de hoy en un diálogo. Solo con Booster Spot contratado y para quien administra.
- **Equipo** (D1): una sección de la página lista a las personas con su rol y estado; «Agregar persona» abre el formulario de hoy en la misma sección, que no era un diálogo y no pasa a serlo.
- Quien no administra ve las tarjetas en solo lectura, como hoy ve Equipo.

### 5. Direcciones antiguas

Ninguna dirección de hoy deja de responder. Redirigen, conservando parámetros:

| Antes | Ahora |
|---|---|
| `/app/booster-fleet` | `/app/flota` |
| `/app/cumplimiento` | `/app/flota?vista=documentos` |
| `/app/trayectos` | con `?vehiculo=`, `/app/vehiculos/$id/trayectos`; sin él, `/app/vehiculos` (se elige un camión) |
| `/app/booster-fleet/vehiculos/$id` | `/app/vehiculos/$id` |
| `/app/vehiculos/$id/live`, `/historial` | no cambian: son subpáginas de la ficha |
| `/app/servicios` | `/app/viajes` |
| `/app/liquidaciones` | `/app/viajes?vista=pagos` |
| `/app/zonas`, `/app/equipo` | `/app/empresa` en la tarjeta correspondiente |

El aviso de seguridad que hoy enlaza a `/app/flota` (`dispatch-safety-notification.ts`) sigue llegando a la misma dirección; se comprueba que abra la vista `mapa`.

### 6. Menú

`navGroupsForMe` queda con una pantalla por grupo para el transportista, así que la fila de pestañas desaparece en Flota, Viajes y Empresa. El Inicio de Booster Fleet solo sigue siendo el panel de flota, ahora en `/app/flota`. Las entradas del menú no cambian: las cinco y las cuatro de `.specs/frente5-dos-servicios/`.

## Criterios de éxito

1. Con sesión de dueño de una transportista con servicio completo, Flota, Viajes y Empresa no muestran fila de pestañas de navegación; cada una muestra su selector de vistas o sus tarjetas.
2. Cada vista de Flota y de Viajes tiene dirección propia: recargar la página o compartir el enlace abre la misma vista.
3. Cada dirección de la tabla §5 redirige a su destino y la pantalla que abre no muestra «Sin permisos» para un rol que antes podía verla.
4. Un despachador entra a `/app/flota`, ve el mapa y no ve el panel por severidad ni la vista de combustible. Ningún rol gana ni pierde acceso respecto de hoy: una prueba recorre los cinco roles contra la lista de pantallas de antes.
5. Existe una sola ficha de camión: ningún enlace de la aplicación apunta a `/app/booster-fleet/vehiculos/`, y desde la ficha se llega a editar datos, documentos, mantención, trayectos y equipo.
6. La cifra de documentos pendientes es la misma en la cabecera de Flota, en la vista `documentos` y en el Inicio (`una-sola-verdad.spec.ts` sigue en verde con las direcciones nuevas).
7. Las referencias de regresión visual de Flota se regeneran una vez y el PO las aprueba; las de los Inicios y Certificados no cambian.
8. `dos-servicios.spec.ts` sigue en verde: Booster Fleet solo no llega a la vista `pagos` ni a la tarjeta de Zonas.

## Entregas

Cada una es un PR que se puede liberar solo, en este orden:

1. **Empresa** (Zonas y Equipo como tarjetas, redirecciones). La más chica; no toca la regresión visual. **Hecha** (2026-11-30): la entrada Empresa del menú la ve todo operador, porque Equipo, que todos veían, ahora vive ahí; el enlace a Dispositivos desde Empresa (D2) llega con la entrega de Flota, cuando Dispositivos salga del menú.
2. **Viajes** (`/app/viajes` con sus vistas, Pagos dentro, Rutas como acción). **Hecha** (2026-11-30), con la ampliación del API de «Entradas». «Hoy» es lo que pide atención ahora (retiro de hoy o atrasado, lo ya retirado y lo cancelado hace poco); «Próximos», lo que se retira después de hoy en hora de Santiago. Servicios, Rutas, Cobra hoy y Liquidaciones siguen en `navSectionsForMe` como accesos del Inicio; el menú los deja dentro de Viajes.
3. **Flota** (vistas, Vehículos y Conductores como listas, Dispositivos fuera del menú; regenera las referencias visuales). **Hecha** (2026-11-30). `/app/booster-fleet` no redirige para el dueño y el admin de una empresa con Booster Fleet solo: es su Inicio y muestra la misma pantalla en esa dirección, para que el menú distinga Inicio de Flota; para los demás redirige a `/app/flota`. Trayectos queda enlazado desde la pantalla hasta la entrega 4, que lo lleva a la ficha. Dispositivos se abre desde Empresa (D2).
4. **Ficha única de camión** (fusiona las dos fichas y retira `/app/trayectos`). **Hecha** (2026-11-30), con vivo, recorrido y trayectos como subpáginas (§2). Los accesos «Trayectos» del Inicio siguen y llevan a la lista de camiones.

## Decisiones del PO del 2026-11-30

- **D1 · Equipo dentro de Empresa.** Se fusiona como tarjeta.
- **D2 · Dispositivos.** Sale del menú; queda enlazado desde la ficha del camión y desde Empresa.
- **D3 · Cobra hoy.** Pierde su pestaña; queda un enlace desde Pagos, visible con la misma condición de hoy, hasta que se decida si el módulo se activa.
- **D4 · Dirección de Viajes.** `/app/viajes`; `/app/servicios` redirige.
- **D5 · Lista de trayectos de toda la flota.** Se retira; los trayectos quedan en la ficha de cada camión. Se pierde la comparación entre camiones en una sola tabla, y el PO lo aceptó.

## Fuera de alcance

- Contenido nuevo de las maquetas que no es fusión: la tabla «Qué pasa ahora» con datos que hoy no existen, «Datos de la empresa» editables (hoy no hay formulario de razón social ni base), el umbral de avisos de combustible (se reemplazó por la explicación del método en `.specs/desviacion-combustible-confiable/`) y «Marcar como revisado».
- El frente 7 («Flota como herramienta diaria»): subir un documento en tres pasos y que toda la fila abra la ficha. Esta spec deja los lugares; el frente 7 llena los flujos.
- Las pantallas del generador (Mis cargas, Sucursales, Huella y certificados): frente 6.
- El dato de retornos vacíos y kilómetros vacíos evitados: necesita definición aparte.
- Esquema, permisos y Terraform. Del API, solo la ampliación de lectura de «Entradas».
