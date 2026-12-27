# Estado — La suscripción de los avisos de seguridad no vence

Actualizado: 2026-12-27.

- **Nivel:** código.
- **Hecho:** `expiration_policy` agregado en `infrastructure/messaging.tf`. Revisión independiente sin hallazgos bloqueantes; los de la spec, corregidos.
- **Falta, en orden:** `plan` de prod (PO); merge; `apply` de prod y de staging (PO).
- **Sin verificar:** el vencimiento que tiene hoy la suscripción en prod; lo muestra el `plan`.
