# Spec — Indicador de motor en la vista en vivo del camión

**Estado**: aceptada por el PO el 2026-12-01, con D1 a D4 tal como están en §5.
**Pedido**: el PO, el 2026-12-01, al ver VFZH68 (Transportes Van Oosterwyk) en `/app/vehiculos/:id/live`
con el motor encendido, sin CAN y sin nada en verde.

## 1. Problema

La vista en vivo no dice si el motor está en marcha. Lo único que se pone verde es la velocidad, y solo
cuando es mayor que 0 km/h. Un camión detenido con el motor en marcha se ve igual que uno apagado.

Las cifras del CAN (RPM, velocidad CAN, combustible) no sirven para eso: varios camiones no las mandan
(VFZH68, KZBB26 y KWYB30 no tienen RPM), y otros mandan RPM en 0 aunque el motor esté girando. En 7 días,
VFZH68 mandó tres puntos con RPM 0 y más de 27,0 V, es decir, con el alternador cargando.

## 2. Qué dice el dato (prod, solo lectura, 2026-12-01)

El equipo Teltonika manda en cada punto la ignición (IO 239), el voltaje de la batería (IO 66, en mV) y,
si tiene CAN, las RPM (IO 85).

**Voltaje** (mediana de 3 días, por camión). Con el motor en marcha, el alternador sube el voltaje.

| Sistema | Motor en marcha (RPM > 0 o > 5 km/h) | Apagado (ignición 0, detenido) |
|---|---|---|
| 24 V (Scania, Volvo) | 27,8 a 28,8 V | 25,1 a 26,4 V |
| 12 V (FHJS10, JWTH77, KFKW23, RCPC20) | 13,4 a 13,8 V | 11,6 a 12,9 V |

Justo después de apagar, el voltaje tarda en bajar: KZBB26 tiene puntos apagados de hasta 28,4 V. Por
eso la ignición en 0 se lee antes que el voltaje (§3).

**Voltaje contra RPM** (7 días; puntos con ignición 1, detenidos, de camiones que mandan RPM):

- 24 V, umbral 27,0 V: de los puntos sobre el umbral, el motor giraba en el 99,9 % en LFGR63 (2.976 de
  2.977) y en el 79 % en PLFL57 (256 de 326). Los otros 70 de PLFL57 traen RPM 0 sobre el umbral; no se
  comprobó por qué.
- 12 V, umbral 13,5 V: JWTH77, ningún falso «en marcha» (0 de 163 apagados) y 91 % de detección; KFKW23
  detecta solo el 37 % porque su alternador carga más bajo (13,4 V). KFKW23 manda RPM, así que en él
  manda la RPM.

**Cada cuánto reporta el equipo** (3 días, toda la flota): con ignición 1 y detenido, cada 30 s (p99:
156 s); andando, cada 5 s; con ignición 0, hasta una vez por hora (p99: 3.600 s).

## 3. Regla (función pura)

`resolverEstadoMotor({ io, velocidadKmh, timestampDevice, ahora })` en
`packages/shared-schemas/src/avl-ids/estado-motor.ts`. Se lee solo el último punto del camión, en este
orden; manda la primera que se cumple:

1. RPM (85) mayor que 0 → `en_marcha`, fuente `rpm`.
2. Velocidad GPS mayor que 5 km/h → `en_marcha`, fuente `movimiento`.
3. Ignición (239) en 0 → `apagado`, fuente `ignicion`.
4. Voltaje (66) de alternador cargando → `en_marcha`, fuente `voltaje`. Cargando es ≥ 27,0 V si el
   voltaje está entre 18 y 32 V (sistema de 24 V), y ≥ 13,5 V si está entre 9 y 18 V (sistema de 12 V).
   Fuera de esos rangos el voltaje no cuenta.
5. Ignición (239) en 1 → `contacto_puesto`, fuente `ignicion`.
6. Ninguna de las anteriores → `sin_dato`.

RPM en 0 no prueba que el motor esté detenido (VFZH68, FHJS10): no se usa como evidencia.

**Vigencia.** Si el último punto tiene más de 5 minutos y el estado es `en_marcha` o `contacto_puesto`,
el resultado es `sin_dato`, con la razón `sin_reporte_reciente`: con el contacto puesto, el equipo
reporta cada 30 s, así que 5 minutos de silencio quiere decir que no sabemos. `apagado` vale hasta
65 minutos, porque apagado el equipo reporta una vez por hora. La fuente `browser_gps` (teléfono del
conductor, sin IO) siempre da `sin_dato`.

Caso de VFZH68 el 2026-12-01 a las 11:19 (Santiago): RPM 0 (no cuenta), 0 km/h, ignición 1, 24,9 V
→ `contacto_puesto`. Visto a las 11:38, con 19 minutos de silencio → `sin_dato` (sin reporte reciente).

## 4. Entradas y salidas

**API** — `GET /vehiculos/:id/ubicacion` agrega a `ubicacion` (campo nuevo, no cambia ninguno existente):

```ts
motor: {
  estado: 'en_marcha' | 'contacto_puesto' | 'apagado' | 'sin_dato';
  fuente: 'rpm' | 'movimiento' | 'voltaje' | 'ignicion' | null;
  razon: 'sin_reporte_reciente' | null; // solo con estado sin_dato por vigencia
}
```

El `io_data` pasa por el mismo schema Zod que usa `extractCan`. Sin migración, sin Terraform, sin
variables nuevas. Métrica de negocio: contador `vehiculo_estado_motor_total` con la etiqueta `estado`
(dentro del span que la ruta ya tiene).

**Web** — `vehiculo-live.tsx`, primera cifra de la fila de abajo, antes de «Temp. carga»:

| Estado | Texto | Color |
|---|---|---|
| `en_marcha` | Motor · En marcha | verde, con un punto verde |
| `contacto_puesto` | Motor · Contacto puesto | ámbar |
| `apagado` | Motor · Apagado | gris |
| `sin_dato` | Motor · Sin dato | gris; con la razón, «Sin dato reciente» |

Debajo del texto, en letra chica, de dónde sale: «según las RPM», «según la velocidad», «según el
voltaje» o «según la llave». La velocidad sigue en verde cuando es mayor que 0, como hoy.

## 5. Decisiones del PO (aceptadas el 2026-12-01)

- **D1 — La señal.** Se infiere de RPM, velocidad, ignición y voltaje, en el orden de §3. Alternativa:
  solo la ignición (IO 239), más simple pero sin distinguir «contacto puesto» de «motor en marcha».
- **D2 — Umbrales.** 27,0 V (24 V) y 13,5 V (12 V), fijos para toda la flota. Alternativa: un umbral por
  camión, que pide un campo nuevo y su pantalla.
- **D3 — Vigencia.** 5 minutos con el contacto puesto, 65 minutos apagado.
- **D4 — Mostrar la fuente.** La línea chica «según…» se muestra. Alternativa: solo el estado.

## 6. Criterios de éxito

- Tests de `resolverEstadoMotor` con cada regla de §3 y su orden, incluidos: RPM 0 con 27,8 V →
  `en_marcha` (voltaje); ignición 0 con 28,4 V → `apagado`; ignición 1 con 24,9 V → `contacto_puesto`;
  13,6 V → `en_marcha`; 13,4 V con ignición 1 → `contacto_puesto`; `contacto_puesto` con 6 minutos →
  `sin_dato` + `sin_reporte_reciente`; `apagado` con 60 minutos → `apagado`; con 70 → `sin_dato`; sin IO → `sin_dato`.
- Test de la ruta: `motor` presente en la respuesta y `sin_dato` para `browser_gps`.
- Test de la vista: los cuatro estados con su texto y la razón «Sin dato reciente».
- `pnpm run ci` en verde, con la cobertura ≥ 80 % en el código nuevo.
- Después del deploy, VFZH68, PLFL57 y KZBB26 en la vista en vivo con sesión real (lo mira el PO).

## 7. Fuera de alcance

- El indicador en la lista de Flota, en el mapa de la flota, en la ficha del camión y en el panel de la
  plataforma.
- Arreglar el CAN de VFZH68: es la configuración del equipo (FOTA WEB, `lvcancheck`), no la app.
- Unificar esta regla con `leerIgnicion` de `segmentar-trayectos-teltonika.ts` (los trayectos), que no
  usa el voltaje. Queda como limpieza aparte si el PO acepta esta regla.
- Alertas o avisos por motor en marcha detenido (ralentí).
