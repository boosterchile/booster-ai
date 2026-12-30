# Estado — Retiro de Memorystore

- Hecho: fase 1 en PR en borrador (código sin depender de Redis, migración 0110, variable `almacen_efimero` en `redis`).
- Hecho: fases 2 (desconectar) y 3 (borrar) en PR en borrador apilados.
- Falta (PO): visto y merge de la fase 1; release; `almacen_efimero = "postgres"` + apply; release; validar 24–48 h.
- Falta (PO): fase 2 → apply → release; fase 3 → apply. Luego quitar `redis.instances.getAuthString` (iam.tf) y el secret `redis-auth` (security.tf).
- Ahorro: ~USD 50/mes (~CLP 50.000) desde el apply de la fase 3.
