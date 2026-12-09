# La ficha del vehículo carga sin esperar la conversión de puntos

**Estado**: aceptada (PO, 2026-12-08: «Sí, impleméntalo») · **Fecha**: 2026-12-08 · **Pedido**: PO (Felipe Vicencio), en la sesión del 2026-12-08: «Mide por qué la ficha del vehículo tarda 8 s» y luego «Sí, perfílalo».

## 1. El problema

La ficha de un camión con equipo Teltonika tarda entre 8 y 40 s en mostrar su parte de flota. Medido en prod el 2026-12-08 a las 22:27 (hora de Santiago), con PLFL57, en los registros del propio API (`trayectos-teltonika: lectura por fases`):

| Pedido | Puntos leídos | Total | Base de datos | Conversión en memoria |
|---|---|---|---|---|
| Panel de la flota al día (9 camiones) | 169.330 | 40,9 s | 2,2 s | 38,2 s |
| Trayectos de PLFL57, 30 días | 40.000 (recortado) | 7,8 s | 0,4 s | 7,3 s |
| Trayectos de PLFL57, 7 días | 30.012 | 6,0 s | 0,6 s | 5,3 s |

La conversión de filas a puntos se lleva entre el 89 % y el 95 % del tiempo. Como el API corre con 1 CPU, mientras convierte no atiende nada más: pedidos de 0,3 s (la ubicación del vehículo, `/health`) tardaron 8 s en esa ventana.

### La causa, medida

`leerTrayectosDeLaFlota` (`apps/api/src/services/listar-trayectos-teltonika.ts`) arma cada punto llamando a `capacidadDesdeAnalisis` y a `fuenteDesdeAnalisis`. Las dos validan con Zod el análisis de combustible guardado del camión, entero, y lo hacen **por cada punto**: dos validaciones de un JSON de 1 a 30 KB, decenas de miles de veces por lectura. El resultado es el mismo para todos los puntos de un camión. Existe desde #1210 (2026-12-01), que pasó a leer la fuente desde el análisis guardado.

Banco de pruebas en local (Node 24, `--max-old-space-size=512`, 40.000 puntos, con el análisis real de PLFL57, de 10 KB):

| Variante | Conversión | Por punto |
|---|---|---|
| Como está en `main` | 1.645 ms | 0,041 ms |
| Validando el análisis una vez por camión | 71 ms | 0,002 ms |

Es 23 veces menos. En prod la misma conversión tomó 7,3 s: el contenedor tiene 1 CPU compartida con los demás pedidos. El análisis de otros camiones de la misma flota pesa hasta 30 KB (JWTH77), así que en ellos cada punto cuesta más.

No es la memoria: el heap quedó en 320 MB con el código actual y en 287 MB con el cambio.

### Lo que agrava la ficha (medido, sin arreglo propuesto todavía)

- Pide los trayectos del mismo camión tres veces (semana con dato, semana sin dato e historial de 30 días), y cada pedido lee y convierte de nuevo.
- Espera el panel de toda la flota al día (`GET /booster-fleet`), que en siete días tuvo una mediana de 10,7 s y un máximo de 93,6 s.

## 2. Entradas y salidas

- **Entradas**: las filas de `telemetria_puntos` de la ventana y el análisis guardado de cada vehículo.
- **Salidas**: los mismos trayectos y resúmenes de combustible que hoy. No cambia ningún contrato de API ni de pantalla.

## 3. Criterios de éxito

- **SC1**. La lectura valida el análisis guardado una vez por vehículo, no por punto. Prueba: con N puntos de un vehículo, la validación corre un número de veces que no depende de N.
- **SC2**. La salida no cambia: para los mismos puntos y el mismo análisis, `leerTrayectosDeLaFlota` devuelve lo mismo que antes del cambio. Las pruebas existentes de `listar-trayectos-teltonika` y de `booster-fleet` pasan sin tocarlas.
- **SC3**. En el banco de pruebas, con 40.000 puntos y 512 MB de heap, la conversión baja de más de 1.000 ms a menos de 200 ms. La cifra va en la Evidencia del PR.
- **SC4**. Después del deploy, `conversionMs` en los registros de prod queda bajo 1 s para lecturas de 40.000 puntos. Se revisa en los registros; si no se cumple, se reabre.

## 4. Fuera de alcance, para decidir después de medir SC4

- Que la ficha lea los trayectos una vez en vez de tres.
- Que la ficha de un camión no dependa del panel de toda la flota.
- Sacar la conversión del hilo que atiende los pedidos, o subir la CPU del servicio (decisión del PO: es infraestructura).

Con SC4 medido se sabe si alguno de estos sigue haciendo falta.

## 5. Riesgos

- Dominio de combustible: el cambio no toca qué se calcula, solo cuántas veces. SC2 es el resguardo.
- El camino legado (`analisis` sin seleccionar, `undefined`) se conserva tal cual.
