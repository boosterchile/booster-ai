# Estado — La suscripción de los avisos de seguridad no vence

Actualizado: 2026-12-27.

- **Nivel:** código.
- **Hecho:** `expiration_policy` agregado en `infrastructure/messaging.tf`. Revisión independiente sin hallazgos bloqueantes; los de la spec, corregidos.
- **Falta, en orden:** merge; `apply` de staging (PO). Prod no necesita `apply`: su `plan` da «No changes».
- **Sin verificar:** staging después del `apply` (criterio 3 de la spec).
