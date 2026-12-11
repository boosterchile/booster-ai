# Frentes vivos y criterios de término

> **Archivado el 2026-12-11.** El estado de cada frente está en `.specs/<frente>/estado.md` y el índice en [`docs/handoff/CURRENT.md`](../handoff/CURRENT.md). Este archivo queda como registro de los criterios de término, los slots y los congelados hasta esa fecha; no se actualiza.

**Ubicación sugerida en el repo:** `docs/frentes-vivos.md`
**Estado verificado contra:** `main` @ `623ee2b` (2026-08-16)
**Autor de la verificación:** revisión sobre clon de `main`; los estados marcados ✅/❌ salen de existencia de archivo o de símbolo, no de inferencia.
**Actualización 2026-09-13** (`main` @ `7e99dc0`): Slot 3 cerrado y reemplazado por «Conductor operativo» (decisión D2 del PO); Slot 1 con F1 cerrado. El conteo del Slot 2 no se re-verificó en esta pasada.
**Actualización 2026-09-23** (`main` @ `550b742`): por pedido del PO entra, fuera de slot, «Alta de empresas desde el panel de administración». Los tres slots no cambian.
**Actualización 2026-10-07** (`main` @ `0008fa6`): el objetivo vuelve a ser TRL 10 ([ADR-082](../adr/082-objetivo-trl10-supersede-precomercial.md)). Este documento pasa a ordenar el programa por fases; los tres slots son los frentes de la fase A.
**Actualización 2026-10-29** (`main` @ `1b10cfa3`, prod en `18ce8e22`): se re-verificó el estado de cada slot contra prod. Las cifras y sus fuentes están en `docs/handoff/CURRENT.md`. T10-06 se cumple. Ningún slot se declara cerrado y no se registra ninguna excepción: el trabajo mergeado sin registro se lista como pendiente de decisión del PO (ver «Código en main después del 2026-10-10»).
**Actualización 2026-11-20** (`main` @ `e7ad3c6c`, prod en `93f084f1`): se re-verificaron los 30 criterios contra el repo, GitHub Actions y GCP en solo lectura; las líneas «Hoy» están en `.specs/trl10/spec.md` y el plan de trabajo en [`docs/handoff/2026-11-20-plan-trl10.md`](../handoff/2026-11-20-plan-trl10.md). #748 (Slot 2) se mergeó y espera release y `terraform apply`. Por decisión del PO del 2026-11-20 se marcan T10-07, 08, 09, 10, 13, 15, 17 y 18; con T10-06 son 9 de 30. Ningún slot se declara cerrado. Los estados de slot fechados 2026-10-29 de más abajo no se reescribieron.
**Actualización 2026-11-23, servicios por empresa**: por pedido del PO entra, fuera de slot, «Servicios por empresa» (una empresa transportista sin ofertas de carga). Los slots no cambian.
**Actualización 2026-11-23** (`main` @ `f6705924`, prod en `52da4c1b`): el PO cierra el Slot 2 («Limpieza de la superficie demo») con T10-03 marcado; pasa a «Cerrados» y el slot queda libre. Marcados 11 de 30 criterios.
**Actualización 2026-11-30** (`main` @ `ff5f7e92`): staging existe y está en servicio desde el 2026-11-24 ([ADR-083](../adr/083-staging-gemelo-y-extraccion-con-shadow.md)); el paso 6 del plan de trabajo queda cumplido. El 2026-11-30 «Deploy staging» terminó en verde completo, el E2E con sesión pasó contra staging y el correo de staging envía. Con eso T10-19, T10-20 y los microservicios en sombra ya tienen entorno; ninguno tiene corrida todavía. Detalle en `docs/handoff/CURRENT.md`, sección «Staging».

**Actualización 2026-11-25, rediseño**: por pedido del PO entra, fuera de slot, «Rediseño de la aplicación» (56 maquetas). Traspaso, mapa y tandas en [`docs/design/rediseno-2026-11-25/`](../design/rediseno-2026-11-25/README.md). Los slots no cambian.
---

## Programa TRL 10

**Definición de término:** [`.specs/trl10/spec.md`](../../.specs/trl10/spec.md). TRL 10 se declara cuando sus criterios `T10-01` a `T10-30` están marcados con evidencia. No hay otra definición.

| Fase | Termina cuando | Estado |
|---|---|---|
| **Fase A — Producto real en operación** | T10-01 a T10-07 marcados | **Activa.** Al 2026-11-20: T10-03, T10-06 y T10-07 marcados; T10-01, 02, 04 y 05 no se cumplen: dependen de operación real con terceros y de configurar vehículos |
| Fase B — Calidad verificable | T10-08 a T10-14 marcados | En espera de la fase A. Al 2026-11-23 están marcados T10-08, 09, 10, 12 y 13 (adelantos declarados por el PO); no se cumplen T10-11 (falta la escucha con lector de pantalla) y T10-14 (p95 10,8 min el 11-20; el job de tests se partió en tres el 11-23 y falta volver a medir) |
| Fase C — Operación endurecida | T10-15 a T10-20 marcados | En espera de la fase B. Al 2026-11-20 están marcados T10-15, 17 y 18 (adelantos declarados por el PO); T10-16 está montado y falta ver un error real agrupado; T10-19 y T10-20 no tienen corrida, y el load test ya tiene entorno (staging, en servicio desde el 2026-11-24) |
| Fase D — Funcionalidades comprometidas | T10-21 a T10-25 marcados | En espera de la fase C. Al 2026-11-20 el código está en prod con los flags apagados (microservicios, wake-word, eco-routing, mandato); falta el acta del municipio |
| Fase E — Certificación y comercial | T10-26 a T10-30 marcados | **Gestiones con terceros activas desde la fase A**, en paralelo. Al 2026-11-20 el repo no registra RFP enviados, los cinco legales siguen con `lawyer_review: pendiente` (la Ley 21.719 rige el 2026-12-01) y no hay cliente con contrato |

**Frentes de la fase A:** Slot 1 (T10-01 y T10-05) y Slot 3 (T10-02 y T10-04). El Slot 2 (T10-03) se cerró el 2026-11-23 y está libre. T10-06 y T10-07 son higiene de CI y se atienden como excepción, sin ocupar slot. T10-06 se cumple: el Drift Check lleva 7 corridas programadas seguidas en verde, del 2026-10-23 al 10-29. T10-07 tuvo dos semanas seguidas en verde (10-12 y 10-19) y después un rojo el 10-26, por una advisory de `zod`. Si eso lo cumple lo decide el PO. #837 (mergeado el 10-29) migra a zod 4; si alcanza se verá en la semanal del 2026-11-02.

**Gestiones de la fase E que arrancan ya** (acción del PO, no ocupan slot): enviar los RFP de `docs/compliance/glec-rfp.md` y `docs/audits/security-rfp.md`, contratar la revisión legal (la Ley 21.719 rige desde 2026-12-01) y buscar el primer cliente con contrato.

Una fase posterior puede adelantar un criterio solo si libera algo de la fase activa; se declara aquí con la razón.

---

## Regla de operación

Las excepciones que no ocupan slot están en `CLAUDE.md`: incidente en producción, seguridad, el contrato del agente, y lo que el PO pida en el mensaje. Un frente de producto fuera de la fase activa se declara y se detiene.

1. **Máximo tres frentes vivos, todos de la fase activa del programa TRL 10.** Lo de fases posteriores está en espera por escrito, no de facto.
2. **Ningún frente entra sin criterio de término escrito.** Si el criterio no se puede formular en términos observables y verificables por un tercero, el trabajo está en exploración y la exploración no ocupa slot.
3. **Un frente sale de la lista solo cumpliendo su criterio**, no por pérdida de interés ni por aparición de otro más urgente.
4. **Se cierra lo que más libera**, no lo más avanzado.
5. **Vocabulario de término, no de progresión.** Prohibido nombrar trabajo nuevo como `Ola N`, `Capa N`, `Fase N`, `WN` o `paso N` sin que exista, en el mismo documento, la condición que declara terminada esa serie.

---

## Slot 1 — Huella de carbono punta a punta

**Por qué es el primero:** es el corazón del producto y su atributo comercial. Todo el trabajo de telemetría existe para alimentarlo.

**Terminado cuando:** dos viajes reales en producción —uno con vehículo FMC150 y otro sin él— cierran con `carbonEmissionsKgco2eActual` poblado, o con degradación explícita registrada (`*Actual = null` + métrica data-quality + certificación degradada). Nunca `0`, nunca fallo silencioso.

**Verificación:**

```sql
SELECT t.codigo_seguimiento, a.recogido_en, a.entregado_en,
       m.distancia_km_real, m.emisiones_kgco2e_reales, m.fuente_dato_ruta,
       m.cobertura_pct, m.nivel_certificacion, m.certificado_emitido_en
FROM asignaciones a
JOIN viajes t ON t.id = a.viaje_id
LEFT JOIN metricas_viaje m ON m.viaje_id = t.id
WHERE a.recogido_en IS NOT NULL AND a.entregado_en IS NOT NULL
ORDER BY a.entregado_en DESC LIMIT 10;
```

Un viaje con Teltonika y uno sin él, ambos con valor o con degradación registrada.

**Fuera de alcance (no se hace bajo este frente):** F3 (ETA bifásico), F4 (hitos consignee), alertas sobre señales, dashboards de huella, exportación a stakeholders ESG. Cualquiera de esos entra como frente nuevo y compite por slot.

**Estado de F1+F2:** la fuente es `.specs/medicion-huella-segmento/plan.md` (checkboxes). No se duplica aquí.

**Código:** el plan de F1+F2 está completo: 50 tareas `[x]` y ninguna pendiente en `.specs/medicion-huella-segmento/plan.md`. A eso se suman en `main` la métrica data-quality del cierre (#747) y la lectura del combustible por CAN (#749).

**Estado 2026-10-29 (prod, solo lectura):** el criterio no se cumple.

- **Viaje con FMC150.** BKAXIK (09-14) tiene emisiones reales y certificado, y es el único viaje entregado de un generador que no es de prueba. KY7G69 (10-20) también, pero su generador es de prueba.
- **Viaje sin FMC150.** Solo están los 4 del 09-21 (KXSV65). Tienen `*Actual = null`, pero son anteriores a la métrica data-quality y de un generador de prueba.
- **HC7DJX (10-20).** Tiene Teltonika, pero cayó a `maps_directions` con cobertura 0. La regla de igualdad exacta del hueco detenido la desvía a Routes (`calcular-distancia-real.ts:167-169`).
- **T10-05.** Los 7 certificados son `secundario_modeled`. Ningún vehículo tiene `fuente_combustible_can='83'`, que es la única configuración con la que la huella lee el CAN.
- **Para decidir (PO):** si cuentan los viajes de un generador de prueba, y la enmienda de la regla del hueco detenido en `.specs/distancia-real-hibrida/spec.md`, que #836 (abierto el 10-29) propone con una tolerancia de 25 m.

**Decisión de certificación por fuente:** resuelta en ADR-077. `movil_gps` es fuente de ruta de primera clase; solo CAN + Teltonika ≥95% da `primario_verificable`; la posición del móvil nunca da primario. La migración expand-only del enum `fuente_dato_ruta` (0055) está en `main` y en prod.

---

## Slot 2 — libre

Lo ocupó «Limpieza de la superficie demo» hasta el 2026-11-23 (ver «Cerrados»). Queda libre: qué frente de la fase A entra lo decide el PO, con su criterio de término escrito (regla 2).

---

## Slot 3 — Conductor operativo de punta a punta

**Por qué:** el Slot 1 mide la huella sobre lo que el conductor hace en ruta, y hoy ningún viaje real puede cerrarse sin que el PO intervenga: el cierre de entrega exigía un documento que ninguna pantalla sube (D1a lo destraba mientras no exista fecha de corte), el reporte GPS del móvil no sobrevive a la pérdida de señal y el conductor no ve ni mapa ni resultado. Entró el 2026-09-13 al cerrarse el slot anterior (decisión D2 del PO; antes figuraba en Congelados como «Despacho / conductor»).

**Terminado cuando:** un viaje pasa de creado a cerrado en producción sin intervención manual del PO: un conductor activado por su empresa recibe la asignación, confirma la recogida, reporta posición durante el trayecto, confirma la entrega y el certificado se emite. Y el flujo activar → recogida → posición → entrega → certificado tiene E2E Playwright verde en CI contra el API local.

**Verificación:**

```sql
SELECT v.id, a.recogido_en, a.entregado_en, m.certificado_emitido_en
FROM viajes v
JOIN asignaciones a ON a.viaje_id = v.id
LEFT JOIN metricas_viaje m ON m.viaje_id = v.id
WHERE a.conductor_id IS NOT NULL AND a.entregado_en IS NOT NULL
ORDER BY a.entregado_en DESC LIMIT 5;
```

Al menos una fila con las tres marcas de tiempo pobladas, de un viaje que el PO no tocó a mano.

**Orden de ejecución.** El código de los seis pasos está en `main` y en prod (`18ce8e22`). Sigue abierto el criterio de término: un viaje real cerrado sin el PO.

1. **D1a**: en `main` (#674). El gate documental no aplica sin fecha de corte.
2. **Subida del documento de transporte**: el panel está en la asignación (`TransportDocumentsPanel`, `POST /transport-orders/:id/documents`). Al 2026-10-29, `REQUIRE_DOCUMENT_TO_CLOSE_SINCE` no está en el env del api y `documentos_transporte` tiene 0 filas.
3. **GPS del móvil**: en `main` (#686), con arreglos posteriores de cola y Wake Lock (#696, #701, #703).
4. **Lo que el conductor ve**: ruta sugerida y resultado al terminar, en `main` (#687).
5. **Higiene**: gate por rol, confirmación inline y sin voz, en `main` (#688).
6. **E2E**: `apps/web/e2e-conductor/flujo-conductor.spec.ts` (#744) recorre activar → recogida → posición → entrega → certificado → login con su clave. Corre en cada PR que toca `apps/web/**` o `apps/api/src/**`. La última corrida verde de Playwright en un PR es `39449311411` (2026-10-20); en #826 está en rojo (`39683047395`). El E2E nocturno contra prod está verde del 10-26 al 10-29.

**Estado 2026-10-29 (prod, solo lectura):** el criterio no se cumple.

- **T10-02.** Los 7 viajes entregados desde el 09-21 son de un generador de prueba, y desde el 2026-10-20 13:13Z no se creó ningún viaje.
- **T10-04.** El api monta `CONTENT_SID_ACTIVACION_CONDUCTOR` y `RESEND_API_KEY`. Hubo 4 envíos de activación por WhatsApp (10-19 y 10-20) y 2 por correo (10-20; los 2 del 10-19 no salieron porque faltaba la clave). Aun así, ningún conductor nuevo se activó: el alta de octubre sigue pendiente y los 2 conductores activados son de antes de octubre.
- **Para decidir (PO):** si cuentan los viajes de un generador de prueba, y cómo conseguir un viaje con cuentas que no opere el PO.

**Fuera de alcance (no se hace bajo este frente):** la capa en tiempo real del eco-routing (ADR-012). El eco-routing de la asignación —ruta sugerida, polyline y mapa— es característica esencial y ya está en el producto. También quedan fuera los certificados PDF más allá de la línea de método que exige ADR-077, y el onboarding de empresas.

---

## Fuera de slot — Alta de empresas desde el panel de administración

**Por qué:** pedido explícito del PO el 2026-09-23. Hoy una empresa solo nace si el cliente llena el formulario de alta por enlace; el admin no puede crearla aunque tenga todos sus datos.

**Cómo entra:** no ocupa ninguno de los tres slots. Es un pedido del PO en el mensaje, una excepción que el contrato recoge desde #720 (en `main` desde el 2026-09-27; `CLAUDE.md`, «lo que el PO pida en el mensaje»). Como cualquier frente, sale de esta lista solo cumpliendo su criterio (regla 3).

**Terminado cuando:** se cumplen las dos condiciones:

1. En producción, el admin crea desde `/app/platform-admin` la empresa de un cliente (generadora de carga, transportista o ambas) sin que el cliente llene el formulario de alta. Su dueño activa en `/activar` con su RUT y el código, elige su clave y después entra con RUT y esa clave por el login normal. Sin SQL ni intervención fuera del panel.
2. La cadena crear → activar → `login-rut` tiene test de integración verde en CI. **Cumplida el 2026-10-06**: `apps/api/test/integration/alta-admin-cadena.integration.test.ts` (rama `cursor/aislamiento-multi-tenant-4567`).

**Verificación:**

```sql
SELECT e.razon_social, e.creado_en, m.estado AS membresia_dueno,
       u.clave_numerica_hash IS NOT NULL AS dueno_con_clave,
       m.unido_en, u.ultimo_login_en
FROM empresas e
JOIN membresias m ON m.empresa_id = e.id AND m.rol = 'dueno'
JOIN usuarios u ON u.id = m.usuario_id
WHERE m.invitado_por_id IS NOT NULL
ORDER BY e.creado_en DESC LIMIT 5;
```

Se cumple con al menos una fila con `membresia_dueno = 'activa'`, `dueno_con_clave = true` y `ultimo_login_en` posterior a `unido_en`. **Verificado 2026-10-06 (prod, solo lectura): 1 fila, `Sociedad de Transportes TransJavier Limitada` (2026-09-27), dueño `pendiente_invitacion`, sin clave y sin login → la condición 1 todavía no se cumple.** `/auth/activar` no escribe `ultimo_login_en`; `login-rut` sí, así que esa columna prueba que el dueño volvió a entrar con su clave. El alta por enlace deja `invitado_por_id` nulo y no aparece. Línea base al 2026-09-23: 0 filas. **Re-verificado 2026-10-29: 1 empresa creada por el admin y 0 filas que cumplan. La condición 1 sigue sin cumplirse.**

**Orden de ejecución.** Los tres pasos están en `main`:

1. **Ajuste previo del flujo de activación de cuentas**: en `main` desde #739 (2026-10-06).
2. **API**: `POST /admin/empresas` y la re-emisión del código del dueño, en `154c1a3` (#724) y #737.
3. **Web**: sección «Crear empresa» en el panel y «Generar código nuevo» en «Activar empresa», en #724 y #737.

Falta el criterio de término en prod: un dueño creado por el admin que active su cuenta y vuelva a entrar con su clave.

**Spec:** `.specs/alta-desde-panel-admin/spec.md`. Enmienda §8 (alternativa C) de `.specs/onboarding-flow-redesign/`.

**Fuera de alcance (no se hace bajo este frente):**

- Stakeholders: crear la organización ya funciona; el ingreso de sus miembros tiene cuatro bloqueos, listados en la spec (§5).
- Envío del código por correo (Fase 2 del programa de onboarding).
- Empresas de prueba.
- Corregir datos legales de una empresa ya creada.

## Fuera de slot — Booster multi-tenant

**Por qué:** pedido explícito del PO el 2026-10-05 («necesito urgente que Booster sea multi-tenant»). El censo del 2026-07-14 dejó el aislamiento como estático (`lint:rls`) y por anotación; faltaba poder afirmarlo con prueba en runtime.

**Cómo entra:** pedido del PO en el mensaje, excepción a la regla 1. Plan con criterio de término en `.specs/aislamiento-hallazgos-tenant/plan.md` (v2); revisión en `review.md`; auditoría en `verify.md`.

**Terminado cuando:** las cinco condiciones de `plan.md` §1:

1. Aislamiento probado en runtime: test de integración con dos empresas sobre las rutas de negocio, verde en CI.
2. Identidad única: `uq_usuarios_rut` en prod, 0 RUTs duplicados, cadena alta → activar → `login-rut` con test de integración.
3. Cliente sin mezcla: claves de React Query con `empresaId` y fábrica con test.
4. Sin fugas conocidas: cursor de chat cerrado; 103 `rls-allowlist` revisados uno a uno.
5. Estado legible: specs `Draft` con evidencia por criterio y este frente registrado.

**Cerrado el 2026-10-06.** Las cinco condiciones se cumplen. #739 en `main` (`4d28c8d`), desplegado (release run 37444860263); verificado en prod con `scripts/sql/diag-tenant-rut-0058.sql`: `uq_usuarios_rut` presente, 59 migraciones, 0 RUTs duplicados.

**Fuera de alcance:** RLS en Postgres (decidido en `.specs/censo-multi-tenant-2026-07-14/rls-viabilidad.md`), columna de sector, `teltonika_imei_espejo` (Slot 2), miembros de organizaciones stakeholder.

## Fuera de slot — Booster Fleet

**Por qué:** pedido del PO el 2026-11-17. La gestión de flota existía como tarifa (ADR-079) y no como control para el dueño del transportista.

**Cómo entra:** pedido del PO en el mensaje, excepción a la regla 1. Los tres slots de la fase A siguen como estaban. Spec en `.specs/booster-fleet/spec.md`.

**Terminado cuando:** el dueño de un transportista abre Booster Fleet y ve, de su empresa, el combustible de 7 días, el estado documental de cada vehículo y cada conductor, y puede programar y cerrar una mantención. Los criterios de la spec §5 están cubiertos por tests. El cobro sigue en la bandera que prende el platform-admin.

**Estado al 2026-11-17:** desplegado en prod (`b9f512d0`, api `00486-brt` / web `00428-f8j` al 100 %). Ruta API `/booster-fleet` responde 401 sin sesión; pantalla `/app/booster-fleet` sirve 200. Migración **0086** aplicada al startup (`Drizzle migrate() complete`). Queda el smoke con sesión del dueño para cerrar el criterio de término.

**Fuera de alcance:** predicción de mantenciones, edición del archivo en esta pantalla, y cambiar la tarifa o el segmentador de combustible.

**Rediseño de la pantalla (pedido del PO, 2026-11-17):** spec aceptada el 2026-11-17 en `.specs/booster-fleet-rediseno/spec.md`, con las ampliaciones de contrato C1 y C2; C3 no entra. Terminado cuando sus criterios §5 están cubiertos por tests y la pantalla nueva está en `main`. Al 2026-11-17 el criterio se cumple: el contrato (#1011), el overview (#1012) y el detalle del vehículo (#1013) están en `main`, con los criterios de la spec cubiertos por tests. Se vio en local con una desviación sembrada y #1015 corrigió lo que apareció. En prod desde el 2026-11-18 (`cbe37242`). Falta verlo con sesión y telemetría de producción.

**Ventana completa (pedido del PO, 2026-11-17):** el panel decía «7 días» y leía como máximo 20.000 puntos; en la flota más grande eso cubría unas seis horas. Spec aceptada en `.specs/booster-fleet-ventana-completa/spec.md`. Al 2026-11-17 el criterio de término se cumple: la lectura por vehículo (#1018), la caché (#1019) y el aviso (#1020) están en `main`, con los criterios de la spec cubiertos por tests y los tiempos medidos en local. En prod desde el 2026-11-18 (`cbe37242`). El PO decidió el 2026-11-18 dejar `cobertura_desde` como está. El primer despliegue agotaba la memoria del API con la flota más grande; #1023 lo corrigió y está en prod desde el 2026-11-18 (`5eaf4d38`). Primeras dos respuestas del panel en prod: 4,6 s y 3,5 s. Falta ver el panel con sesión y el histograma de lectura.

**Lectura sin espera (pedido del PO, 2026-11-18):** la lectura completa toma 8 a 10 s en prod y no hay una fase culpable. Spec aceptada en `.specs/booster-fleet-lectura-sin-espera/spec.md`: el panel responde con la última lectura guardada y la pantalla pide la nueva. Al 2026-11-18 el criterio de término se cumple: el API (#1027) y la pantalla (#1028) están en `main` y en prod (`21532312`), con los criterios cubiertos por tests y el criterio 9 medido en prod (0,75 s con una lectura guardada). Falta verlo con sesión y la decisión del PO sobre la primera apertura del día.

## Fuera de slot — Servicios por empresa

**Por qué:** pedido del PO el 2026-11-23. El primer cliente que entra a operar solo usa Booster Fleet; por sus servicios no necesita el matching. Hasta hoy toda empresa transportista recibía los dos servicios.

**Cómo entra:** pedido del PO en el mensaje, excepción a la regla 1. Los slots de la fase A siguen como están. Spec en `.specs/servicios-por-empresa/spec.md`.

**Terminado cuando:** se cumplen los criterios de la spec §5 y, en producción, el platform-admin deshabilita las ofertas de carga de una empresa transportista desde el panel y su dueño entra y ve su flota y sus viajes propios, sin Ofertas, Cobra hoy, Liquidaciones ni Zonas de matching.

**Estado al 2026-11-23:** #1047 en prod (`fdc43f11`, migración 0089). El PO aclaró los dos planes: **Booster Fleet** es solo gestión de flota y **Booster** incluye los dos servicios. La interfaz propia de Booster Fleet para la empresa solo de flota (marca, Inicio y menú; spec `.specs/booster-fleet-interfaz/spec.md`) está en prod desde el 2026-11-23 (#1049, `adb83021`). Falta deshabilitar las ofertas de carga de la empresa del cliente y verla operar.

**Fuera de alcance:** apagar Booster Fleet por empresa, que el dueño active servicios por su cuenta, elegir los servicios al crear la empresa y el cobro (spec §6).

## Fuera de slot — Ruta, parada y servicio (etapa 2)

**Por qué:** pedido explícito del PO. El 2026-11-10 aceptó las doce decisiones de ADR-088, ADR-089 y ADR-090 y las de la spec, y el mismo día decidió que este frente entra fuera de slot. El modelo actual, un viaje igual a un camión, no representa un camión con cargas de varios generadores.

**Cómo entra:** pedido del PO en el mensaje, excepción a la regla 1. Los tres slots de la fase A siguen como están. Spec en `.specs/ruta-parada-servicio/spec.md`.

**Terminado cuando:** se cumplen los criterios de `.specs/ruta-parada-servicio/spec.md` §10 y sus ocho partes (§7) están en producción. Las partes 5 a 7 salen en el mismo release que el reparto de huella de ADR-089.

**Estado al 2026-11-11:** las tres specs están aceptadas (`ruta-parada-servicio`, `matching-desde-la-carga`, `huella-consolidada`). Sin código.

**Fuera de alcance:** transbordo, optimización automática del orden de paradas, rutas con más de una empresa transportista, más de una unidad de arrastre y sugerencia de agrupaciones (spec §8).

## Código en main después del 2026-09-13

Verificado por los mensajes de commit hasta `4c72aec` (#719, 2026-09-23). No re-ejecuta los criterios de término y no cierra ningún slot.

- **Slot 1.** Huella del segmento (#675–#677) y opt-in (#695). Los dos viajes reales en producción no se comprobaron.
- **Slot 2.** #698 retiró el enforcement `es_demo` del request path. El conteo a cero archivos no se rehizo.
- **Slot 3.** Gate documental sin fecha de corte (#674), GPS resiliente (#686), ruta y resultado (#687), higiene (#688), E2E con emulador de Auth (`3a02622`) y gestor documental (`34f000a`). El viaje cerrado en producción sin el PO no se comprobó.
- **Fuera de esos criterios:** hub de vehículos (#714–#719) e historial de trayectos con combustible (#705–#713).

## Código en main después del 2026-10-10 (sin registro; pendiente de decisión del PO)

Desde el 2026-10-07 se mergearon 77 PRs (`gh pr list --state merged --search "merged:>=2026-10-07"`, 2026-10-29). Este documento no registra la mayoría. Aquí se listan para que el PO decida cuáles se declaran como adelanto o excepción. **No se registra ninguno por cuenta propia.**

- **Merge TRL 10 del 2026-10-10: 38 PRs** (#742–#780, menos #748).
  - Fase A: #743, #744, #745, #746, #747 y #749.
  - Programa y CI: #742 (ADR-082) y #776.
  - **Los otros 30 adelantan criterios de las fases B–E** y no se declararon aquí, como exige la regla del programa: #750–#775 y #777–#780.
- **Después del 10-10, o fuera del merge: 39 PRs.**

  | Tema | PRs |
  |---|---|
  | Gobierno y handoff | #781, #783, #827, #831, #832, #834 y #835 |
  | Inicio del transportista | #792 |
  | Conductores | #793, #806, #807, #808 y #810 |
  | Cargas y asignaciones | #794 y #811 |
  | Web | #812, #813 y #814 |
  | Trayectos | #727 y #796 |
  | Vehículos | #782 |
  | Deploy y canary | #785, #786, #789, #798, #805, #809 y #815 |
  | Infra y costos | #790, #791, #797, #821, #822, #830 y #833 |
  | document-service push (ADR-085) | #823 y #829 |
  | CI | #824 |
  | Servicios | #788 |

- **Abiertos fuera de slot**: 12 PRs de `fueradelabox`, entre ellos inicio por rol (#800–#804) y capacidades (#816–#819).
- **PRs propios abiertos**: `boosterchile` tiene 6 (#836, #828, #826, #820, #748 y #726) más este, y el tope es 3.

## Congelados

No se trabaja en ellos hasta que un slot se libere. Cada uno tiene condición explícita de descongelamiento.

**Sistema de diseño D1/D2.** Las primitivas existentes se usan donde ya están; no se agregan primitivas, tokens, acentos ni olas nuevas. Descongela cuando el Slot 1 cierre, y entra con criterio de cobertura sobre una lista cerrada de pantallas —nunca sobre número de primitivas—.

**Onboarding / alta de empresas.** Congelado como frente de construcción. La necesidad operativa (probar con empresas ficticias) se cubre hoy con impersonación sobre `es_usuario_prueba`. Descongela solo si esa vía resulta insuficiente en uso real, y en ese caso el criterio es: una empresa de prueba se crea por el flujo estándar, opera de punta a punta y no aparece en ningún reporte ni cobro. El alta de empresas de clientes desde el panel de administración salió de aquí el 2026-09-23, como frente fuera de slot (ver arriba). Lo demás sigue congelado.

**Certificados PDF.** Criterio a escribir cuando descongele, con esta forma: el PDF de \<tipo\> con \<campos\> se genera y valida contra el formato exigido por \<quién lo recibe\>.

**Infraestructura y observabilidad.** Desde 2026-10-07 su criterio es la fase C del programa TRL 10 (T10-15 a T10-20). Espera a que cierre la fase B. El código de varios de esos criterios ya está en `main` desde el 10-10 (#754–#758 y #779), sin declararse como adelanto (ver «Código en main después del 2026-10-10»).

**Carta de Porte electrónica (Ley 18.290).** Booster no la emite: desde ADR-070 solo recibe y archiva los documentos de transporte de terceros. El stub `packages/carta-porte-generator` se eliminó en #750 (decisión del PO del 2026-10-07, merge el 2026-10-10, T10-09) para no dejar código que aparente una capacidad inexistente. Descongela con un ADR que defina quién la emite y una spec con este criterio: la Carta de Porte de un viaje se genera con \<campos legales\>, firmada, y se valida contra \<quien la fiscaliza\>.

**Despacho / conductor.** Descongelado el 2026-09-13: es el Slot 3 («Conductor operativo de punta a punta»), con ese mismo criterio.

---

## Cerrados

**Limpieza de la superficie demo** — ocupó el Slot 2 hasta el 2026-11-23; lo cerró el PO ese día, junto con T10-03. Criterio cumplido:

- El grep `es_demo|isDemo|DEMO_|demo\.boosterchile` sobre `apps/`, `packages/` e `infrastructure/` da 0 archivos fuera de las migraciones históricas de `apps/api/drizzle/` (0024, 0038, 0050 y 0088), que no se reescriben.
- `demo.boosterchile.com` no tiene registro en Cloud DNS ni recurso en Terraform; el proxy HTTPS sirve solo el certificado sin demo (`gcloud`, 2026-11-23).

Entró en dos partes: #745 (retiro del api, la web, CI y Terraform, 2026-10-10) y #748 (migración contract 0088 y retiro del certificado y del DNS, desplegada y aplicada el 2026-11-23), más #1042 (borra `removed-demo.tf`). Queda fuera de alcance, como estaba escrito, cualquier reintroducción de un modo demo: operar como empresa de prueba se hace con impersonación sobre `empresas.es_usuario_prueba`.

**Cierre documental de SEC-001** — ocupó el Slot 3 hasta el 2026-09-13. Criterio cumplido: los documentos listados en su definición declaran estado terminal en el encabezado (`.specs/sec-001-h1-2-google-blocking/`, `-a/`, `-b/`, `.specs/sec-001-cierre/plan-sprint-2a.md` y `plan-sprint-2b.md`); `-c/` ya estaba `SUPERSEDED`; ADR-054 ya declaraba `Superseded by ADR-057` desde 2026-06-04 y no requirió enmienda. El modo destructivo del reaper sigue fuera de slot, como estaba escrito.

---

## Deuda de documentación (no es frente; se corrige al pasar)

`README.md` se alineó el 2026-09-23 con el árbol real: FMC150, sin emisión de DTE, sin `dte-provider` ni `ai-provider`, ADR hasta 080, y sin plugins. Al 2026-10-29 vuelve a estar atrasado: dice «del 001 al 080» (líneas 33 y 86) y en `docs/adr/` ya están 081–083, 085 y 086. Los ADR históricos no se reescriben; una etiqueta `Accepted` o `Proposed` no certifica vigencia (ADR-076).
