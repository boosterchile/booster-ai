---
paths:
  - "infrastructure/**"
---

# Infraestructura (Terraform)

- La raíz `infrastructure/` es un solo módulo para prod y staging: prod usa el backend por defecto; staging, `-backend-config=environments/staging/backend.hcl` y `-var-file=environments/staging/terraform.tfvars` (ADR-083). Antes de cada `plan`, confirma contra qué state quedó el `init`.
- La evidencia de un cambio de infra es `terraform plan` sin errores en el entorno destino, con la salida en el PR.
- `terraform apply` y `destroy` los corre el PO; Claude Code los bloquea en cualquier entorno (ADR-099). Lo irreversible lleva lista de verificación y corrida en seco antes de pedir la ejecución (CLAUDE.md §7).
- Cero valores de prod (hosts, proyectos, cuentas) escritos fuera de sus `*.tfvars`.
- Todo `.tf` que declare IAM, Billing, service accounts, KMS o firewall es archivo protegido (CLAUDE.md §10).
