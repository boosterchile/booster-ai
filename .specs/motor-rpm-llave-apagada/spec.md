# Spec — Las RPM no prueban motor en marcha con la llave en 0 y sin carga

**Estado**: aceptada por el PO el 2026-12-01, con D1 «solo si carga».
**Pedido**: el PO, el 2026-12-01, tras ver FHJS10 en la vista en vivo.
**Cambia**: la regla 1 de `.specs/indicador-motor-en-vivo/spec.md` §3 (aceptada el 2026-12-01). El
resto de esa spec sigue igual.

## 1. Problema

La regla vigente lee primero las RPM: RPM mayor que 0 → `en_marcha`, aunque la llave (IO 239) diga 0.
Se puso así porque KZXB64 manda la llave siempre en 0 con el motor girando.

FHJS10 muestra que las RPM pueden quedar pegadas: su último punto del 2026-12-01 (14:52:51 en
Santiago) trae RPM 703 con la llave en 0 y el voltaje externo (IO 66) en 0 V. Con un punto así de
reciente, la pantalla diría «En marcha» durante los 5 minutos de vigencia, con el motor apagado.

## 2. Qué dice el dato (prod, solo lectura, 7 días al 2026-12-01)

Puntos con RPM mayor que 0 **y la llave en 0**, separados por el voltaje externo («cargando» es el
umbral de la spec vigente: ≥ 27,0 V en 24 V, ≥ 13,5 V en 12 V):

| Camión | Puntos | Cargando | Sin carga | Bajo 9 V | Notas |
|---|---|---|---|---|---|
| KZXB64 | 27.750 | 27.714 | 36 | 0 | llave sin conectar; 26.811 andando |
| LFGR63 | 178 | 173 | 5 | 0 | |
| PLFL57 | 22 | 22 | 0 | 0 | |
| VFZH68 | 1 | 1 | 0 | 0 | |
| KFKW23 | 69 | 39 | 30 | 0 | |
| JLKT54 | 58 | 28 | 30 | 0 | |
| JWTH77 | 209 | 20 | 189 | 0 | |
| FHJS10 | 38 | 5 | 31 | 2 | |

En los puntos **sin carga**, cuánto pasó desde el último punto con la llave en 1 (mediana / p90):
JWTH77 10 s / 23 s, JLKT54 10 s / 29 s, KFKW23 12 s / 27 s. Son los segundos en que el motor se
detiene tras girar la llave. En FHJS10 la mediana es 175 s y el p90 710 s, y 25 de sus 33 valores
repiten el anterior: el CAN deja la última RPM pegada.

Cuando el motor gira de verdad con la llave en 0 (KZXB64), el alternador carga en el 99,9 % de los
puntos.

## 3. Regla nueva (solo cambia la regla 1)

1. RPM (85) mayor que 0 → `en_marcha`, fuente `rpm`, **salvo que la llave (239) esté en 0 y el
   voltaje (66) no esté cargando**. «No cargando» incluye un voltaje bajo el umbral, fuera de rango
   (0 V, por ejemplo) o ausente. En ese caso las RPM no cuentan y se sigue con la regla 2.

Las reglas 2 a 6 y la vigencia no cambian. Con la llave en 0 y las RPM descartadas, la regla 3 da
`apagado`, salvo que la velocidad GPS supere 5 km/h (regla 2, `en_marcha`).

Casos:

- FHJS10 a las 14:52:51: RPM 703, llave 0, 0 V → `apagado` (antes, `en_marcha`).
- KZXB64: RPM 1.200, llave 0, 28,6 V → `en_marcha`, fuente `rpm` (igual que antes).
- JWTH77 10 s después de apagar: RPM 650, llave 0, 12,9 V → `apagado` (antes, `en_marcha`).
- Llave 1 con RPM 703 → `en_marcha`, fuente `rpm` (igual que antes; con la llave en 1 no se
  distingue una RPM pegada).

## 4. Decisión del PO (aceptada el 2026-12-01: «solo si carga»)

- **D1 — Con la llave en 0, las RPM cuentan solo si el alternador carga.** Alternativa: descartar
  las RPM solo cuando el voltaje externo cae bajo 9 V (el caso de FHJS10, sin tocar los segundos
  de apagado de JWTH77, JLKT54 y KFKW23).

## 5. Entradas y salidas

Las de `.specs/indicador-motor-en-vivo/spec.md` §4, sin cambios: mismo campo `ubicacion.motor`,
mismos estados y fuentes. Solo cambia `resolverEstadoMotor` en
`packages/shared-schemas/src/avl-ids/estado-motor.ts`. Sin migración, sin Terraform, sin cambios en
la web.

## 6. Criterios de éxito

- Tests nuevos de `resolverEstadoMotor` con los cuatro casos de §3, en rojo antes del cambio.
- Los tests vigentes siguen en verde, salvo el de «RPM > 0 → en marcha por las RPM, aunque la llave
  diga 0» con 24,9 V, que pasa a esperar `apagado` (ese caso es justo el que se corrige).
- `pnpm run ci` en verde con Node 24.

## 7. Fuera de alcance

- Una RPM pegada con la llave en 1: no se distingue de un motor en ralentí.
- Avisar que el equipo perdió la alimentación externa (IO 66 en 0 V con la batería interna, IO 67).
- La regla de ignición de los trayectos (`segmentar-trayectos-teltonika.ts`).
