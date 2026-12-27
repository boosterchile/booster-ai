# Estado — Respaldo por SMS

Actualizado: 2026-12-27.

- **Nivel:** código (PR #1384).
- **Hecho:** la URL del webhook se deriva en Terraform. El plan contra prod muestra un solo cambio (PO, 2026-12-27).
- **Falta, en orden:** merge; `apply` (PO); la misma URL en la consola de Twilio (PO); SMS de prueba.
- **Sin verificar:** la URL que tiene hoy Twilio, si el número recibe SMS desde Chile y el formato real del SMS de los FMC150.
