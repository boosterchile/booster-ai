# Release request — retornos vacíos del mes

**Fecha**: 2026-12-01 · America/Santiago  
**Motivo**: llevar a producción lo fusionado en `main` desde el último release (`399766f3`, run 46551881255), hasta la punta de `main` al fusionar esta solicitud.  
**Pedido**: del PO — liberar las tres entregas de `.specs/retornos-vacios/spec.md`.

## Este release corre una migración de contrato: lista de verificación y corrida en seco

`main` lleva la **migración 0100** (#1170), de contrato: quita el `UNIQUE` de `asignaciones.viaje_id` y agrega tres valores al enum `tipo_evento_viaje`. No es de este pedido, pero sale con él. El PO aprobó la decisión y dio su visto en #1170 el 2026-11-30. ADR-076 pide una lista de verificación y una corrida en seco con la salida registrada antes de ejecutarla en prod: son estas, hechas el 2026-12-01 a pedido del PO. La salida completa está en un comentario del PR de esta solicitud.

**Precondiciones leídas en prod** (solo lectura, `scripts/db/agent-query.sh`, 2026-12-01):

- [x] Prod tiene 100 migraciones aplicadas: está en la 0099, así que este release aplica la 0100 y la 0101.
- [x] Existe la restricción con el nombre que la migración quita, `asignaciones_viaje_id_key`.
- [x] Existe `uq_asignaciones_viaje_vigente` (índice único parcial de la 0099), que sigue dando la unicidad que importa.
- [x] 13 asignaciones, 13 viajes, ninguna sustituida y ningún viaje con más de una vigente.
- [x] Las nueve llaves foráneas hacia `asignaciones` apuntan a su `id`, no a `viaje_id`: no dependen de la restricción.
- [x] La tabla pesa 312 kB: el bloqueo del `ALTER TABLE` es instantáneo.
- [x] El código que hoy corre en prod (`399766f3`) no usa `ON CONFLICT` sobre `viaje_id` ni nombra la restricción: durante el canary, la revisión anterior funciona igual con el esquema nuevo.

**Corrida en seco** (Postgres 17 local; esquema armado hasta la 0099 con `migrate` de drizzle, la misma llamada del servicio; 49 asignaciones y 55 viajes de la siembra E2E):

- [x] La 0100 se aplica en 13 ms. Después no existe `asignaciones_viaje_id_key`, sigue `uq_asignaciones_viaje_vigente` y el enum tiene sus tres valores nuevos.
- [x] No toca filas: 49 asignaciones antes y después, con la misma huella de contenido.
- [x] Un viaje puede tener una asignación sustituida y una vigente; una segunda vigente falla por `uq_asignaciones_viaje_vigente`.
- [x] La 0101 se aplica en 14 ms: `ofertas.precio_propuesto_clp` admite NULL y ninguna de las 52 ofertas queda sin precio.
- [x] Volver a correr el migrador no hace nada.
- [x] La reversa de `drizzle/down/` repone la restricción mientras ningún viaje tenga dos asignaciones, y se niega si alguno las tiene.

**Lo que la corrida no cubre**: prod corre Postgres 16.13 y la corrida fue en Postgres 17.10, y no se ejercitó el flujo de desistir contra una base recién migrada (lo cubre el E2E `desistir.spec.ts` en el CI). Los valores agregados al enum no se pueden quitar.

**Si hay que volver atrás**: el rollback es de código (Camino A de `docs/runbooks/db-migration-rollback.md`); el esquema nuevo soporta la revisión anterior. La reversa de la restricción solo sirve mientras `SELECT viaje_id FROM asignaciones GROUP BY viaje_id HAVING count(*) > 1` no devuelva filas, es decir, antes del primer desistimiento con reemplazo.

## Qué entra

### Retornos vacíos del mes (frente 5)

- **El cálculo** (#1183): `resumirRetornos`, función pura. Cada viaje entregado con camión tiene un retorno, que queda con carga, vacío o por resolver según el viaje siguiente del mismo camión. Ventana de 48 horas y «con carga» desde la mitad del retorno (decisiones R1 y R2 del PO).
- **El API, solo lectura** (#1184): `GET /assignments/retornos-mes`, para la empresa transportista activa, con los permisos de `GET /assignments/huella-mes`.
- **Las pantallas** (#1186):
  - Sin Booster Spot, en Empresa y en el Inicio de Booster Fleet solo: «Según los viajes registrados en Booster, tus camiones volvieron vacíos N veces este mes: unos X km».
  - Con servicio completo, en Empresa y en el pie de Ofertas: cuántos viajes fueron retornos con carga, sus kilómetros y la parte que vino de Booster Spot.
  - Toda cifra de kilómetros lleva el sello «Estimado». Sin dato no se dibuja ninguna cifra.

Sin migración ni Terraform. No cambia `factor_matching_aplicado` ni el certificado.

### De otros frentes, ya en `main` y sin desplegar

Este release los lleva también. No son de este pedido; el resumen sale del handoff y de la descripción de cada PR.

- **Desistimiento del transportista** (ADR-095 §4): el API (#1170, con la migración 0100 de arriba) y sus pantallas (#1173). Un transportista asignado puede desistir antes del retiro y la carga vuelve a buscar transportista.
- **Forma «Directa»** (#1179): el generador invita a un transportista con el que ya tuvo un viaje entregado. Según su PR queda apagada al desplegar; se enciende con `directa` en `ASIGNACION_FORMAS_ACTIVAS`. Sin migración.
- **Forma «Pido ofertas»** (#1187): el transportista propone su precio. Según su PR queda apagada; necesita `pido_ofertas` en `ASIGNACION_FORMAS_ACTIVAS` y `PRICING_V3_ACTIVATED` encendido. Trae la **migración 0101**, de expansión: `ofertas.precio_propuesto_clp` admite NULL.
- Siembra de staging con un conductor de prueba (#1185), E2E (#1167, #1181) y documentación.

## Qué no cambia

- `PRICING_V3_ACTIVATED` sigue apagado y `ASIGNACION_FORMAS_ACTIVAS` sigue vacío: publicar una carga funciona como hoy. El desistimiento sí queda disponible para el transportista asignado.
- Los permisos del API.
- Sin cambios de Terraform por los retornos vacíos.

## Pendiente fuera de este release

- **`terraform apply` del Scheduler `cierre-plazos-asignacion`** (#1160; una alta, sin IAM). Sigue pendiente; lo corre el PO.

## Qué mirar tras el deploy

- En los registros del api, `Drizzle migrate() complete` con las migraciones 0100 y 0101, sin `runMigrations failed`. En la base, que `asignaciones` ya no tenga el `UNIQUE` de `viaje_id` y conserve `uq_asignaciones_viaje_vigente`.
- Los 8 servicios en la imagen nueva al 100 %, sin respuestas 5xx. La entrada ERROR del gateway SMS al arrancar es la conocida.
- `GET /assignments/retornos-mes` responde 200 a una transportista.
- **No se verán cifras de retornos todavía.** Un retorno cierra 48 horas después de la entrega y la pantalla muestra el mes en curso; las 12 entregas que existen son de noviembre. Lo esperable es que Empresa siga con la invitación sin cifra y que el Inicio de Booster Fleet y el pie de Ofertas no muestren nada nuevo. En ninguna pantalla debe aparecer «0 veces».
- Si la web se despliega antes que el api, la consulta de retornos falla durante esos minutos y las pantallas quedan como antes: sin cifra.

## Gate

Este archivo dispara `Release on request`. El Environment **production** sigue exigiendo aprobación humana (ADR-076). No usa la lane `release-deploy-main`.
