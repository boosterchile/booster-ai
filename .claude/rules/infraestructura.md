---
paths:
  - "infrastructure/**"
---

# Infraestructura (Terraform)

- La raíz `infrastructure/` se aplica solo a prod, con el backend por defecto. Staging (ADR-083) se retiró en dic 2026 (`docs/retiro-staging-2026-12.md`). Antes de cada `plan`, confirma contra qué state quedó el `init`.
- La evidencia de un cambio de infra es `terraform plan` sin errores en el entorno destino, con la salida en el PR.
- `terraform apply` y `destroy` los corre el PO; Claude Code los bloquea en cualquier entorno (ADR-100). Lo irreversible lleva lista de verificación y corrida en seco antes de pedir la ejecución (CLAUDE.md §7).
- Todo `.tf` que declare IAM, Billing, service accounts, KMS o firewall es archivo protegido (CLAUDE.md §10).
