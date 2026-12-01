# Frente 7 — Flota como herramienta diaria

**Estado**: aceptada (goal del PO del 2026-12-01; frente 7 de `docs/design/rediseno-2026-11-25/FRENTES.md`).
**Se apoya en**: la pantalla Flota (`.specs/frente5-fusion-pantallas/` §1), el cálculo único de documentos (`.specs/una-sola-verdad-por-dato/`, `calcularDocumental`), el viaje propio (`.specs/viaje-propio-transportista/`) y su certificado (`.specs/frente2-cierre/` §3.3, D2). Ninguna spec se reemplaza.
**No toca**: el cálculo de documentos pendientes, el matching, la emisión del certificado ni el esquema de la base.

## Objetivo

Que el dueño cierre desde Flota lo que Flota le muestra pendiente. Un documento pendiente se resuelve en tres pasos y deja de contar en todas las pantallas; un viaje propio entregado produce su certificado, también cuando el cliente no está en Booster; y el equipo Teltonika de un camión se gestiona en la ficha de ese camión.

## Entradas

- Los documentos pendientes de la empresa (`GET /cumplimiento`): por camión o conductor, tipo, estado y fecha de vencimiento.
- El documento que se sube: a quién pertenece (camión o conductor), tipo, fecha de vencimiento y, si la empresa lo tiene, un enlace al archivo.
- El viaje propio: origen, destino, carga, fecha y cliente (registrado en Booster o externo), con su camión y su conductor.
- El IMEI del equipo Teltonika impreso en el equipo.

## Salidas

1. **Subir un documento** (`/app/flota/documentos/subir?de=<vehiculo|conductor>&id=<id>&tipo=<tipo>`): pantalla con un solo formulario.
   - El título nombra el documento y a quién pertenece («Sube el permiso de circulación de BKTR42.»). El tipo llega elegido y se puede cambiar.
   - Pide la fecha de vencimiento, que es obligatoria: sin fecha el documento sigue contando como pendiente. El enlace al archivo es opcional, como hoy.
   - Al lado, los demás documentos pendientes de ese camión o conductor y cuántos quedan en la flota después de este.
   - «Guardar documento» registra el documento (`POST /documentos/vehiculo/:id` o `/documentos/conductor/:id`, sin cambios de contrato) y vuelve a la vista Documentos de Flota, que ya muestra la cifra nueva.
   - Solo para quien puede escribir documentos (dueño, administrador y despachador). Los demás roles no ven el enlace y la pantalla les dice que no tienen permiso.
2. **Cada documento pendiente lleva a subirlo**: en la tarjeta Documentos de Flota y en la vista Documentos, cada fila tiene «Subir documento», que abre la pantalla con el camión o conductor y el tipo ya puestos. La patente o el nombre siguen llevando a la ficha.
3. **Los tres pasos**: (1) en Flota, «Subir documento» en la fila del pendiente; (2) poner la fecha de vencimiento; (3) «Guardar documento».
4. **La licencia del conductor queda con una sola fecha**: al registrar una licencia de conducir con vencimiento posterior al de la ficha del conductor, el API actualiza la fecha de la ficha en la misma operación. Sin esto la licencia renovada seguiría contando como vencida, porque el cálculo toma la peor entre la ficha y el documento.
5. **Equipo Teltonika en la ficha del camión**: la sección «Equipo Teltonika» de `/app/vehiculos/$id` es el único lugar donde la empresa asocia, cambia o quita el equipo. La entrada «Dispositivos» sale del menú y de los accesos, y `/app/admin/dispositivos` lleva a la lista de camiones. El API no cambia (`PATCH /vehiculos/:id/dispositivo`; `/admin/dispositivos-pendientes` sigue existiendo para el panel de plataforma).
6. **Viaje propio hasta el certificado**: sin cambios de comportamiento previstos. La prueba E2E recorre el flujo por la interfaz; lo que falle en ese recorrido se corrige en este frente y se anota en `plan.md`.

## Criterios de éxito

1. Con la empresa sembrada de `seed:una-verdad-e2e`, un documento pendiente de un camión se resuelve en tres pasos desde Flota y la cifra «documentos pendientes» baja exactamente en uno en Flota, el Inicio con servicio completo, la vista Documentos y el Inicio del panel de administración. Lo comprueba `apps/web/e2e-conductor/subir-documento.spec.ts`, que cuenta las acciones del usuario entre Flota y la cifra nueva.
2. Con la misma empresa, renovar la licencia vencida de un conductor desde Flota baja la cifra en uno y deja la ficha del conductor con la fecha nueva. Con prueba de integración del API y dentro del mismo E2E.
3. Un rol sin permiso de escritura no ve «Subir documento» y la pantalla no le muestra el formulario. Con prueba de componente.
4. Un viaje propio con cliente externo, creado por la interfaz, con camión y conductor, y entregado por el conductor, queda con su certificado emitido a nombre de la transportista, con el cliente externo nombrado, y la firma verifica en `/certificates/:tracking/verify`. Lo mismo con un cliente registrado en Booster: el certificado queda a nombre del generador. Lo comprueba `apps/web/e2e-conductor/viaje-propio-certificado.spec.ts`.
5. El menú y los accesos no ofrecen «Dispositivos»; `/app/admin/dispositivos` lleva a `/app/vehiculos`; la ficha del camión asocia un IMEI. Con pruebas de componente del menú, de la redirección y de la sección.
6. `pnpm run ci` en verde y el E2E del PR en verde.

## Fuera de alcance

- **Subir el archivo a Booster** (la maqueta dibuja «Elegir archivo» y «Tomar una foto»). Hoy el documento se registra con tipo, fechas y un enlace externo opcional (`archivo_url`). Guardar licencias y permisos exige decidir bucket, retención y acceso de datos personales (Ley 21.719), que decide el PO; se propone como frente aparte.
- **Programar una mantención**: ya existe en Flota (`.specs/booster-fleet/`, formulario en un diálogo). No se rehace.
- **Frase de estado, barra de severidad, combustible por gravedad y la semana del camión**: ya están en prod (`.specs/booster-fleet-rediseno/`, `.specs/frente5-fusion-pantallas/`).
- **Camión y conductor dentro del formulario de viaje propio**: hoy se asignan en el detalle del servicio, después de crearlo (`.specs/asignacion-camion-conductor/`). Pedirlos en el formulario cambia el contrato de `POST /viajes-propios`; queda propuesto.
- **Toda la fila de una tabla abre su ficha**: no se revisó tabla por tabla en este frente.
- **Ahorro de la ruta al crear un viaje propio**: fuera por decisión del PO del 2026-11-30 (Routes API no entrega consumo en Chile).
