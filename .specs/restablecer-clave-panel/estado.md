# Restablecer la clave: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** una persona con cuenta activa que olvidó su clave vuelve a entrar sin ayuda de Booster.
**Nivel:** main; desplegado en prod el 2026-12-05 (`769b8afa`), sin ver.
**Siguiente paso:** ver en prod un correo real del autoservicio.
**Te toca:** nada.

## Sin verificar

- un correo real del autoservicio en producción.
- el panel «Restablecer clave» con una cuenta real.

## Decisiones

- 2026-12-06: no obligar el cambio de la clave temporal de la usuaria de TransJavier; caso cerrado (PO).

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

Panel (#1236) y autoservicio por correo (#1237) en prod desde el 2026-12-05 (`769b8afa`), **sin ver** (pedido del PO del 2026-12-03, `.specs/restablecer-clave-panel/`; fuera de slot). Una persona con la cuenta activa que olvidó su clave no tenía cómo volver a entrar: la recuperación por WhatsApp del ADR-035 no está construida y el panel solo reemitía códigos de invitaciones pendientes.

- **Panel** (Empresas → «Restablecer clave»): `POST /admin/usuarios/restablecer-clave` con el RUT emite un código de un solo uso, vigente 24 horas. No toca la clave actual. No se emite a cuentas sin clave, no activas ni del personal de Booster.
- **Persona** (`/restablecer-clave`, enlazada desde `/login`): `POST /auth/restablecer-clave` con RUT, código y clave nueva. Un solo 401 para todo rechazo, límites por RUT e IP, cierra las sesiones abiertas y no entrega sesión. Ruta clasificada `INTENTIONAL-OPEN`.
- **Autoservicio por correo** ([ADR-097](../../docs/adr/097-recuperacion-de-clave-por-correo.md), `.specs/recuperar-clave-correo/`, #1237): `POST /auth/restablecer-clave/codigo` responde siempre 202 y manda al correo de la cuenta un código de 30 minutos; `/restablecer-clave` parte pidiendo el RUT. Reemplaza la sección «Recovery flow» del ADR-035 (WhatsApp queda fuera). El panel es el respaldo de las cuentas sin correo real. **Sin ver**: un correo real en producción.
- Sin migración: usa `recovery_otp_hash` y `recovery_otp_expires_at`, que existían sin uso.
- **Último ingreso en la activación** (#1243, `.specs/activar-registra-ultimo-ingreso/`, en prod desde el 2026-12-06 (`80930de3`)): `POST /auth/activar` entrega sesión sin pasar por `login-rut` y no escribía `ultimo_login_en`, así que el panel mostraba como «nunca entró» a quien sí usaba la plataforma (2 de 11 cuentas activas con clave). Ahora la activación lo escribe en el mismo `UPDATE`. Las cuentas que lo tienen vacío se corrigen en su próximo ingreso con RUT y clave; las renovaciones de sesión de Firebase no pasan por el API y no lo actualizan.
- **Caso que lo originó**: una usuaria de TransJavier. Seguía entrando con la sesión abierta desde su activación; se le emitió una clave temporal que aún no ha usado. Decisión del PO (2026-12-06): no obligar el cambio de clave ni construir nada más; la cambia por correo cuando quiera y la temporal sirve hasta entonces. Caso cerrado.
- **Fuera**: recuperación por WhatsApp, aviso de «tu clave cambió» y listar miembros activos en el panel.
