# Estado — gateway Teltonika en VM

Actualizado: 2026-12-30.

- Nivel: código (PR en borrador, sin fusionar).
- Hecho: Terraform de la VM (MIG + Network LB + TLS compartido), `vm-deploy`,
  sonda del canary en Cloud Run Job, `gke-deploy` tolerante a clúster borrado,
  métricas y alertas del gateway para `gce_instance`, TTL y destino del DNS por
  variable.
- Sin aplicar: ningún `terraform apply`. GKE sigue sirviendo el 100 %.
- Te toca (PO): revisar y fusionar; luego los pasos 1 a 6 del plan de corte en
  `spec.md` (`plan` antes de cada `apply`).
- Sin verificar: `terraform plan` (no se corrió); arranque real de la VM en COS
  (cloud-init, certbot con ADC, fluent-bit con JSON); permisos del rol a medida;
  Cloud Run Job con Direct VPC egress llegando al tag del canary.
- Siguiente: PR que borra el clúster, sus IP, cert-manager y Datadog (paso 7).
