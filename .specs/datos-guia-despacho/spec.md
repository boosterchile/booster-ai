# Spec: datos-guia-despacho

- **Autor**: agente, por pedido del PO del 2026-11-30 («haz el panel de la guía de despacho aparte»).
- **Estado**: aceptada por el pedido del PO.
- **Vinculada a**: `.specs/comision-dentro-del-precio/spec.md` frente 8 (carta de porte por viaje), maqueta `GeneradorGuiaDespacho`, `docs/design/rediseno-2026-11-25/FRENTES.md` §3.

## 1. Objetivo

Quien genera la carga ve, apenas el viaje tiene transportista, los datos de transporte que debe llevar su guía de despacho o factura (Resolución Exenta SII N.º 144 de 2026), listos para copiar.

## 2. Decisión del PO (2026-11-30)

La spec de la comisión ata esta entrega de datos a la emisión de la carta de porte, que todavía no existe. El PO pidió adelantar el panel por separado. Con eso el generador recibe la cédula de quien conduce su carga sin esperar la carta de porte.

## 3. Datos

`GET /trip-requests-v2/:id` suma `datos_guia` cuando la carga tiene asignación y el viaje está asignado, en camino o entregado; `null` en cualquier otro caso (sin asignar, cancelado).

| Campo | Origen |
|---|---|
| RUT y razón social del transportista | `empresas` de la asignación |
| Nombre completo y cédula de quien conduce | `usuarios` del conductor asignado; `null` mientras no haya conductor |
| Patente del camión | vehículo de la asignación; `null` mientras no haya |
| Origen y destino, con comuna | dirección de la carga y su comuna |
| Fecha de salida | inicio de la ventana de retiro |

Un RUT de conductor provisorio (`pending-rut:…`, cuenta sin activar) no se entrega: va `null`.

## 4. Pantalla

En el detalle de la carga (`/app/cargas/$id`), la tarjeta «Datos para tu guía de despacho»: cada dato con su botón «Copiar» y «Copiar todos los datos». Lo que falta dice qué falta («El transportista todavía no asigna conductor»). Lleva la referencia «Resolución Exenta SII N.º 144 de 2026».

## 5. Fuera de alcance

- La carta de porte y su panel (frente 8 de la comisión; depende del frente 3 de esa spec y del texto legal).
- Comparar la guía subida con el viaje, y el aviso cuando cambia el camión o el conductor.
- La patente del carro: la asignación no la guarda.
- La misma entrega para el viaje propio de Booster Fleet.
- Descargar los datos como archivo.

## 6. Criterios de éxito

1. Con transportista, conductor y camión asignados, `datos_guia` trae los siete datos; sin conductor o sin camión, esos campos van `null` y el resto está (test).
2. Sin asignación o con el viaje cancelado, `datos_guia` es `null` (test).
3. Un RUT provisorio no sale (test).
4. La tarjeta muestra cada dato, copia uno o todos al portapapeles y dice qué falta (test de componente).
5. Un transportista o un conductor no reciben `datos_guia`: el endpoint es el del generador dueño de la carga.
6. `pnpm run ci` en verde.
