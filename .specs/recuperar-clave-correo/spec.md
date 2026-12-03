# Spec — recuperar la clave por correo, sin intervención de Booster

**Slug**: `recuperar-clave-correo` · **Fecha**: 2026-12-03

Pedido del PO (2026-12-03): «debe poder recuperar su clave sola». Canal y
condiciones fijados en [ADR-097](../../docs/adr/097-recuperacion-de-clave-por-correo.md).
Se apoya en `restablecer-clave-panel`, que construyó el uso del código y la
pantalla `/restablecer-clave`.

## Problema

Con `restablecer-clave-panel`, quien olvida su clave depende de que alguien
de Booster le emita un código. La persona no puede resolverlo sola.

## Entradas

- `POST /auth/restablecer-clave/codigo` con `{ rut }`. Pública. `rut` pasa
  por `rutSchema`.
- Pantalla `/restablecer-clave`.

## Salidas

1. El pedido responde siempre 202 `{ ok: true }`: RUT inexistente, cuenta sin
   clave, cuenta que no está `activo`, cuenta del personal de Booster, cuenta
   sin correo real y cuenta que sí recibe código. Las únicas otras respuestas
   no dependen de la cuenta: 400 (cuerpo inválido), 429 (límite) y 503 (no se
   pudo leer o escribir).
2. Solo una cuenta con clave, `activo`, con correo real y que no es del
   personal de Booster recibe código: se guarda su hash en
   `recovery_otp_hash`, su vencimiento (30 minutos) en
   `recovery_otp_expires_at` y sale un correo al correo de la cuenta con el
   código, el RUT y la dirección `/restablecer-clave`. Reemplaza cualquier
   código anterior, también uno emitido desde el panel.
3. El pedido no toca `clave_numerica_hash`.
4. Sin diferencia observable entre ramas: el mismo scrypt se calcula en todas
   y la respuesta espera un piso fijo de 1,5 s que cubre la escritura y el
   envío.
5. Si el correo no sale, la respuesta es la misma y el fallo queda
   registrado sin el código.
6. Límites del pedido: 3 por RUT y 10 por IP por hora, cubos propios,
   fail-closed. El 202 no reinicia el contador del RUT.
7. El código se usa en `POST /auth/restablecer-clave`, sin cambios.
8. Observabilidad: span de negocio y contador con el resultado; el código
   nunca entra a un log.
9. Pantalla `/restablecer-clave`:
   - Parte en «Recupera tu clave»: pide el RUT y el botón «Enviarme un
     código». Al responder 202 pasa al formulario del código y muestra
     siempre «Si tu RUT tiene una cuenta con correo, te enviamos un código.
     Vence en 30 minutos.»
   - «Ya tengo un código» lleva al formulario sin pedir uno.
   - En el formulario, «Pedir otro código» vuelve al primer paso, y un texto
     explica que si no llega el correo Booster puede emitir un código.
   - 429 del pedido: «Ya pediste varios códigos. Espera una hora e intenta de
     nuevo.»
10. `/login`: el enlace pasa a decir «¿Olvidaste tu clave? Recupérala con un
    código en tu correo».

## Fuera de alcance

- WhatsApp (ADR-097 §4).
- Aviso por correo de que la clave cambió.
- Personal de Booster y stakeholders: entran con correo y contraseña
  (ADR-093).

## Criterios de éxito

- Tests de API en rojo antes de implementar, exhibidos en el PR.
- Tests de API: la misma respuesta en todas las ramas de la salida 1; solo la
  cuenta de la salida 2 escribe y recibe correo; el pedido no toca la clave;
  el correo no trae la clave y el log no trae el código; fallo del correo;
  503; el límite corre antes de leer la base.
- Test de integración contra Postgres: pedir → leer el código del correo →
  cambiar la clave → entrar con la nueva.
- Tests de web: los dos pasos, el mensaje único, «Ya tengo un código», 429.
- `check-route-default-deny` registra la ruta nueva.
- Sin migraciones. Archivo protegido tocado: el ADR nuevo, con permiso del PO
  en el chat del 2026-12-03.
