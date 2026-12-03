# Spec — restablecer la clave de una persona desde el panel de plataforma

**Slug**: `restablecer-clave-panel` · **Fecha**: 2026-12-03

Pedido del PO (2026-12-03). Implementa el «reset admin» que el ADR-035 prevé
como respaldo de la recuperación por WhatsApp, que no está construida.

## Problema

Una persona con la cuenta activa que olvida su clave numérica no tiene cómo
volver a entrar. Cambiar la clave dentro de la aplicación exige la anterior,
el panel solo reemite códigos de invitaciones pendientes y «Olvidé mi
contraseña» es del ingreso antiguo por correo. Hoy la única salida es escribir
a mano en la base de producción.

## Entradas

- `POST /admin/usuarios/restablecer-clave` con `{ rut }`. Solo
  platform-admin. `rut` pasa por `rutSchema`.
- `POST /auth/restablecer-clave` con `{ rut, codigo, clave_numerica }`.
  Pública: la persona no tiene sesión. Los tres campos se validan igual que
  en `/auth/activar`.
- Panel de plataforma, bloque «Restablecer clave».
- Pantalla pública `/restablecer-clave`, enlazada desde `/login`.

## Salidas

1. **Emisión.** Si el RUT es de una cuenta con clave, en estado `activo` y
   que no es del personal de Booster, el API genera un código de 6 dígitos,
   guarda su hash en `recovery_otp_hash` y su vencimiento (24 horas) en
   `recovery_otp_expires_at`, y responde 200 con `codigo`, `expira_en`,
   `user_id`, `nombre` y `rut`. El código en claro solo existe en esa
   respuesta. Emitir de nuevo reemplaza el anterior.
2. La emisión no toca `clave_numerica_hash`: la clave actual sigue sirviendo
   hasta que la persona use el código. Un código emitido por error vence solo.
3. Rechazos de la emisión, sin escribir:
   - RUT sin cuenta: 404 `usuario_no_encontrado`.
   - Cuenta sin clave (todavía no activada): 409 `cuenta_sin_activar`. Su
     camino es la reemisión del código de activación.
   - Cuenta `suspendido` o `eliminado`, o en cualquier estado distinto de
     `activo`: 409 `cuenta_no_activa`.
   - Cuenta del personal de Booster: 409 con el código y el mensaje que ya
     usa la reemisión (`CODIGO_CUENTA_PERSONAL_BOOSTER`).
   - Sin platform-admin: lo que ya responde `requirePlatformAdmin`.
4. **Uso del código.** Con RUT, código vigente y clave nueva válidos, el API
   reemplaza `clave_numerica_hash`, borra `recovery_otp_hash` y
   `recovery_otp_expires_at`, cierra las sesiones abiertas de esa cuenta en
   el proveedor de identidad y responde 200 `{ ok: true }`. No entrega sesión:
   la persona entra por `/login` con su clave nueva.
5. El código sirve una vez, también en paralelo: la escritura exige que el
   hash guardado siga siendo el verificado.
6. Rechazo único del uso: 401 `invalid_credentials` para RUT inexistente,
   cuenta sin código, código incorrecto, código vencido, cuenta sin clave,
   cuenta que no está `activo` y cuenta del personal de Booster. Sin código
   pendiente se verifica igual contra un hash de relleno. No escribe.
7. Si cerrar las sesiones falla, la clave ya quedó cambiada: se registra el
   error y la respuesta sigue siendo 200.
8. Límites de intentos del uso: los de `createRateLimitPinMiddleware` (5 por
   RUT y 30 por IP cada 15 minutos), con cubos propios y fail-closed.
9. Observabilidad: span de negocio y contador en los dos endpoints; el log de
   la emisión registra quién la hizo y sobre qué cuenta, nunca el código.
10. Panel: el bloque pide el RUT y, al emitir, muestra el nombre de la
    persona, el código, cuándo vence y la dirección `/restablecer-clave`, con
    botones para copiar. Cada rechazo de la salida 3 tiene su mensaje.
11. Pantalla `/restablecer-clave`: RUT, código, clave nueva y su repetición.
    La repetición se valida en la pantalla. Al terminar muestra que la clave
    quedó cambiada y enlaza a `/login`. Un rechazo muestra un solo mensaje,
    sin decir cuál dato falló.
12. `/login`, formulario de RUT y clave: enlace «¿Olvidaste tu clave?» hacia
    `/restablecer-clave`, con el RUT ya tecleado.

## Fuera de alcance

- Recuperación de autoservicio por WhatsApp o correo (ADR-035): no se
  construye aquí.
- Envío del código por correo o WhatsApp: lo entrega quien lo emitió.
- Listar en el panel a los miembros activos de cada empresa.

## Criterios de éxito

- Tests de API en rojo antes de implementar, exhibidos en el PR.
- Tests de API de la emisión: salida 1, que no toca la clave (2), cada
  rechazo de la salida 3 sin escritura.
- Tests de API del uso: salida 4, un solo uso (5), cada caso del rechazo
  único (6) sin escritura, falla al cerrar sesiones (7).
- Tests de web: el bloque del panel muestra el código y los mensajes de
  rechazo; la pantalla valida la repetición, manda el pedido y muestra el
  resultado; `/login` enlaza con el RUT.
- `check-route-default-deny` registra las dos rutas.
- Sin migraciones y sin archivos protegidos.
