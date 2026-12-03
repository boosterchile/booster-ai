# ADR-097 — Recuperación de la clave numérica por correo

**Estado**: Vigente. Decisión del PO en el chat del 2026-12-03.
**Fecha**: 2026-12-03
**Decider**: Felipe Vicencio (Product Owner)
**Supersede a**:
- [ADR-035](./035-auth-universal-rut-clave-numerica.md), **solo** la sección «Recovery flow» (canal único WhatsApp OTP, sin correo de respaldo, endpoints `request-recovery-otp` y `verify-recovery-otp`). El resto de ADR-035 sigue vigente.
**Related**:
- [ADR-093](./093-auth-correo-clave-booster-stakeholder.md) (personal de Booster y stakeholders entran con correo y contraseña; este ADR no los toca)
- Specs: [`.specs/restablecer-clave-panel/spec.md`](../../.specs/restablecer-clave-panel/spec.md), [`.specs/recuperar-clave-correo/spec.md`](../../.specs/recuperar-clave-correo/spec.md)

---

## Contexto

ADR-035 fijó la recuperación de la clave numérica por un único canal, un código por WhatsApp, y descartó el correo. Esa recuperación nunca se construyó. El 2026-12-03 una usuaria de un cliente olvidó su clave y no tuvo cómo volver a entrar: hubo que escribir una clave temporal a mano en la base de producción.

Dos hechos hacen inviable el canal elegido en ADR-035:

1. De las 11 cuentas activas con clave numérica en producción al 2026-12-03, 3 tienen WhatsApp registrado y 8 tienen un correo real. La usuaria del incidente tiene correo y no WhatsApp.
2. Enviar un código por WhatsApp exige una plantilla de autenticación aprobada por Meta. El correo ya lleva los códigos de activación desde el frente 4 (`POST /auth/activar/codigo-nuevo`).

ADR-035 justificó «sin correo» con que el producto es mobile-first. El alta de hoy pide un correo real a cada persona de una empresa, y ese correo ya es el canal de la plataforma con ella.

## Decisión

### 1. El código de recuperación llega por correo

Quien olvidó su clave la recupera sin intervención de Booster: escribe su RUT, recibe un código de un solo uso en el correo de su cuenta y elige una clave nueva. Aplica a las cuentas que entran con RUT y clave numérica (generador de carga, transportista y conductor).

### 2. Condiciones del código

- Seis dígitos, guardado solo como hash, de un solo uso.
- Vence a los 30 minutos.
- Se emite solo a una cuenta con clave, en estado `activo`, con correo real y que no es del personal de Booster.
- Pedirlo responde siempre lo mismo, exista o no la cuenta y tenga o no correo. Usarlo tiene una sola respuesta de rechazo.
- Límites de intentos por RUT y por IP, fail-closed, en el pedido y en el uso.
- Al cambiar la clave se cierran las sesiones abiertas de la cuenta.

### 3. Respaldo: el panel de plataforma

Una cuenta sin correo real, o una persona que no puede leer su correo, recupera la clave con un código que emite un platform-admin desde el panel (`.specs/restablecer-clave-panel`). Es el «reset admin» de ADR-035, que se mantiene.

### 4. WhatsApp queda fuera

La recuperación por WhatsApp de ADR-035 no se construye. Reabrirla exige un ADR nuevo.

## Alternativas consideradas

### Alt 1 — WhatsApp, como ADR-035

**Rechazada por el PO.** Cubre 3 de 11 cuentas, no cubre el caso que originó el pedido y depende de una plantilla de Meta.

### Alt 2 — Correo y WhatsApp

**Rechazada por ahora.** Dos canales duplican la superficie de un flujo sensible para sumar pocas cuentas; las que no tienen correo quedan cubiertas por el panel.

### Alt 3 — Solo el panel

**Rechazada por el PO.** Cada olvido dependería de que alguien de Booster esté disponible.

## Consecuencias

**Positivas.** La persona vuelve a entrar sola en minutos. No se escriben claves a mano en la base. Se reutilizan el envío de correos y las columnas `recovery_otp_hash` y `recovery_otp_expires_at`, sin migración.

**Negativas.** Quien controla el correo de una persona puede cambiar su clave: el correo pasa a ser un factor de recuperación y su seguridad depende del proveedor de la persona. Quien conoce un RUT puede provocar el envío de correos a esa cuenta, acotado por los límites, y con cada pedido deja sin efecto el código anterior.

**Specs.** Contratos y criterios en `.specs/recuperar-clave-correo/spec.md`.
