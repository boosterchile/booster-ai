# Estado — Retiro de Memorystore

- Hecho: fase 1 en PR en borrador (código sin depender de Redis, migración 0110, variable `almacen_efimero` en `redis`).
- Hecho: fase 2 en PR en borrador apilado (borra Memorystore del Terraform).
- Falta (PO): visto y merge de la fase 1; release; `almacen_efimero = "postgres"` + apply; validar 24–48 h.
- Falta (PO): merge de la fase 2 y apply. Luego quitar `redis.instances.getAuthString` (iam.tf) y el secret `redis-auth` (security.tf).
- Ahorro: ~USD 50/mes (~CLP 50.000) desde el apply de la fase 2.
