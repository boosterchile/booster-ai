# Runbook — Agent query helper (queries headless contra Cloud SQL prod)

**Audience**: agentes Claude/SDK + operadores humanos debugando lo que el agente reportó.

**Spec**: [`docs/specs/2026-05-17-agent-query-helper.md`](../specs/2026-05-17-agent-query-helper.md)
**Plan**: [`docs/plans/2026-05-17-agent-query-helper.md`](../plans/2026-05-17-agent-query-helper.md)
**ADR**: [`docs/adr/045-agent-query-helper.md`](../adr/045-agent-query-helper.md)

---

## Quick start

Agentes: siempre `-r` (solo lectura). Entra con la cuenta `agente-lectura-db` por IAM database auth: Postgres solo le da SELECT en `public` y `drizzle`, y la sesión corre con `default_transaction_read_only`. No lee el secreto `database-url`. Sin `-r` el script entra como `booster_app`, con escritura.

```bash
# Solo lectura (agentes)
scripts/db/agent-query.sh -r -c "SELECT count(*) FROM viajes"
scripts/db/agent-query.sh -r -f scripts/sql/check-something.sql

# Query inline
scripts/db/agent-query.sh -c "SELECT to_regclass('public.usuarios')"

# Query desde archivo
scripts/db/agent-query.sh -f scripts/sql/check-something.sql

# Si el SQL contiene DML/DDL keywords (UPDATE/DELETE/etc.) y querés saltearlo
scripts/db/agent-query.sh -y -c "..."
```

Output va a stdout. Errors a stderr. Exit code 0 si query exitosa, ≠0 en cualquier error (preconditions, tunnel, SQL).

### Puesta en marcha de `-r` (una vez, PO)

1. `terraform apply` de `infrastructure/db-agente-lectura.tf`: cuenta `agente-lectura-db`, `roles/cloudsql.instanceUser`, `roles/iam.serviceAccountTokenCreator` para los operadores de `local.db_iam_operators` y el usuario IAM en Cloud SQL.
2. Grants como `booster_app`: `scripts/db/agent-query.sh -y -f scripts/sql/2026-12-11-agente-lectura-grants.sql`.
3. Validar: `scripts/db/agent-query.sh -r -c "SELECT count(*) FROM usuarios"` responde, y `scripts/db/agent-query.sh -r -c "CREATE TEMP TABLE x (id int)"` falla con `read-only transaction`.

Error `✗ sin token de agente-lectura-db@…`: falta el paso 1 o el ADC no es de un operador con `serviceAccountTokenCreator`. Error `permission denied for table …`: falta el paso 2, o la tabla está en otro schema.

---

## Cuándo usar

| Caso | Ejemplo |
|---|---|
| Verificar existencia de tabla/columna tras migration | `SELECT to_regclass('public.log_acceso_stakeholder')` |
| Contar registros con condición | `SELECT count(*) FROM viajes WHERE estado='entregado' AND fecha > now() - interval '7 days'` |
| Últimos N timestamps para forensia | `SELECT id, creado_en FROM ofertas ORDER BY creado_en DESC LIMIT 20` |
| Verificar migration aplicada | `SELECT tag, when_ms FROM drizzle.__drizzle_migrations ORDER BY id DESC LIMIT 5` |
| Inspeccionar estado tras incidente | `SELECT estado, count(*) FROM viajes GROUP BY estado` |

---

## Cuándo NO usar

- **Mutations** (UPDATE/INSERT/DELETE/DDL): usar migrations en `apps/api/drizzle/` + Drizzle migrator. El helper avisa con warning + abort si stdin no es TTY.
- **Queries >MB de resultado**: lento + pesado para el bastion VPC connector. Para data export grande usar `gcloud sql export` directamente.
- **Loops automatizados**: el bastion no está dimensionado para alto throughput. Si necesitás >20 queries/min sostenidos, evaluar `booster_query_tool` read-only rol + monitor de tasa.
- **Queries que requieren transacciones multi-statement**: el script ejecuta `psql -c <SQL>` por invocación; cada call abre+cierra sesión.

---

## Comparación con `scripts/db/connect.sh`

| Aspecto | `connect.sh` | `agent-query.sh` |
|---|---|---|
| Audience | Operador humano interactivo | Agente headless |
| Auth | `gcloud auth login` (user OAuth) | ADC vía `--access-token-file` |
| Persistencia tunnel | Sesión psql interactiva | Per-invocación (script up + tear-down) |
| Auth mode default | IAM (PGUSER=email) | Password (booster_app via Secret Manager) |
| Funciona headless | NO (`gcloud auth print-access-token` falla si user OAuth expira) | SÍ |
| Local port default | 5433 | 5436 (para coexistir) |
| DML warning | No | Sí (soft + confirmation) |

---

## Pre-requisitos

1. **ADC activo en la laptop**: `gcloud auth application-default login` (corrido al menos 1 vez; persiste). Verificable:
   ```bash
   gcloud auth application-default print-access-token | head -c 20
   # → ya29....
   ```
2. **`psql` instalado**: el script auto-instala con `brew install libpq && brew link --force libpq` si falta.
3. **`dev@boosterchile.com` como Owner del project**: garantiza IAP tunneling transitivo. Verificable:
   ```bash
   gcloud projects get-iam-policy booster-ai-494222 \
     --filter="bindings.members:user:dev@boosterchile.com AND bindings.role:roles/owner" \
     --format=json | head -20
   ```
4. **Bastion `db-bastion` RUNNING** en zona `southamerica-west1-a`. Verificable vía REST con ADC token (gcloud user OAuth opcional):
   ```bash
   TOKEN=$(gcloud auth application-default print-access-token)
   curl -s -H "Authorization: Bearer $TOKEN" \
     "https://compute.googleapis.com/compute/v1/projects/booster-ai-494222/zones/southamerica-west1-a/instances/db-bastion" \
     | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('name'), d.get('status'))"
   # → db-bastion RUNNING
   ```

---

## Env vars (overrides opcionales)

| Var | Default | Cuándo cambiar |
|---|---|---|
| `PROJECT_ID` | `booster-ai-494222` | Otro proyecto (no aplica hoy) |
| `ZONE` | `southamerica-west1-a` | Si bastion se mueve de zona |
| `BASTION_NAME` | `db-bastion` | Si se renombra |
| `LOCAL_PORT` | `5436` | Si 5436 está ocupado (ej. otra sesión del script o `connect.sh`) |
| `DB_NAME` | `booster_ai` | Otra DB del mismo cluster (no aplica hoy) |
| `STATEMENT_TIMEOUT_S` | `30` | Query que legítimamente toma más (ej. análisis sobre tabla grande) |
| `TUNNEL_TIMEOUT_S` | `30` | Red lenta hacia GCP |

---

## Troubleshooting

### 1. "No hay credenciales ADC válidas"

Mensaje exacto: `✗ No hay credenciales ADC válidas. Corré: gcloud auth application-default login`

Causa: ADC nunca configurado en este host, o el refresh token expiró (>90 días sin uso).

Fix: corré `gcloud auth application-default login` una vez. El comando abre browser, una vez authorizado el refresh token persiste localmente en `~/.config/gcloud/application_default_credentials.json`.

### 2. Tunnel no quedó listening tras 30s

Mensaje exacto: `✗ tunnel no quedó listening tras 30s. Log:` seguido del log de gcloud.

Causas posibles + fix:

- **ADC inválido (causa raíz más común)**: verificá primero `gcloud auth application-default print-access-token | head -c 20` — debe imprimir `ya29....`. Si falla, `gcloud auth application-default login` una vez.
- **Bastion DOWN**: verificá con la query del pre-requisito #4. Si status ≠ RUNNING, escalá a SRE — bastion estaba previsto siempre RUNNING desde su instanciación.
- **IAP firewall rule eliminada**: poco probable; la regla `allow-iap` existe en Terraform (`infrastructure/modules/iap-bastion/main.tf`). Si fue eliminada, restaurar via terraform apply.
- **Red local rara**: VPN corporativa puede bloquear IAP TCP (35.235.240.0/20 origin range). Probar desconectando VPN.
- **Increase `TUNNEL_TIMEOUT_S=60`**: red lenta hacia GCP.

### 3. `psql: command not found`

El script auto-instala con `brew install libpq && brew link --force libpq`. Si brew no está, instalarlo desde [brew.sh](https://brew.sh/).

### 4. `Permission denied for relation X` o similar

El usuario DB es `booster_app` (con full DML/DDL en `public.*` por defecto). Permission denied indica que se está consultando schema fuera de `public.*` o `drizzle.*`. Verificar `current_user` y `current_database()`:

```bash
scripts/db/agent-query.sh -c "SELECT current_user, current_database()"
```

### 5. `bind: Address already in use`

Otro proceso (probablemente sesión previa del helper o `connect.sh` en LOCAL_PORT=5433 → puerto distinto, pero `agent-query.sh` usa 5436 por default) ocupa el puerto.

Fix: cambiar puerto via `LOCAL_PORT=5440 scripts/db/agent-query.sh ...` o matar el proceso (`lsof -iTCP:5436 -sTCP:LISTEN`).

### 6. Query corre y retorna `(0 rows)` cuando esperabas resultados

Verifica que `current_user` y `current_database()` son los esperados (ver troubleshooting #4). El script siempre conecta a `booster_ai` (DB de prod) — si esperabas otra DB, no aplica este helper.

---

## Audit trail (estado real vs aspiracional — verificado 2026-05-17)

**Qué se captura HOY** (verificable contra `infrastructure/data.tf:141-194`):

1. **Cloud Audit Logs** (acceso IAP tunnel):
   - Filtro: `protoPayload.serviceName="iap.googleapis.com"` AND `protoPayload.resourceName=~"db-bastion"`.
   - Captura: timestamp + email del invocador (dev@boosterchile.com via ADC) + IP origen.

2. **Cloud SQL `log_statement=ddl`**:
   - Solo loggea DDLs (CREATE/ALTER/DROP). **SELECT/INSERT/UPDATE/DELETE NO se loggean** a Cloud Logging.
   - Útil si el helper se usa para algo no esperado (ej. DDL), no para audit de queries SELECT.

3. **Cloud SQL Query Insights** (habilitado via `insights_config.query_insights_enabled = true`):
   - Captura SQL con literales **placeholderizados** (ej. `SELECT * FROM users WHERE id = $1`).
   - Identidad capturada: rol DB (`booster_app`), no del invocador IAP.
   - Acceso vía GCP Console → Cloud SQL → Query Insights tab (retención hasta 30 días).
   - Útil para identificar patrones de query a posteriori, NO para reconstruir el SQL exacto con valores.

**Qué NO se captura HOY** (gap conocido):

- **pg_audit (`cloudsql.enable_pgaudit`) NO está habilitado.** Para forensia con SQL crudo + valores, esto se debería encender. Trade-off: mayor volumen de logs (~10x según docs Cloud SQL), costo Cloud Logging proporcional.
- **Identidad real del invocador IAP en el contexto SQL**: requiere migrar a IAM database auth (ADR-013 Capa 2, pendiente).

**Para forensia post-incidente HOY**:
1. Cloud Audit Logs IAP → identifica timestamp + email del invocador.
2. Query Insights → patrones SQL en esa ventana de tiempo (no valores exactos).
3. Si necesitás reconstruir SQL exacto: el agente Claude tiene `~/.claude/projects/<...>/memory/` y session ledger que guarda el SQL textual ejecutado. Cross-reference con timestamp de IAP audit.

**Cómo cerrar el gap** (out-of-scope v1):
- Encender `cloudsql.enable_pgaudit=on` en `infrastructure/data.tf` (requiere reboot de instance, ~5 min downtime, ~10x cost en Cloud Logging).
- Migrar `booster_app` a IAM database auth (ADR-013 Capa 2).

---

## Limitaciones conocidas

| Limitación | Status |
|---|---|
| pg_audit captura como `booster_app`, no per-invocador | ADR-013 Capa 2 pendiente |
| Sin rate limit explícito | OK para uso esperado (pocas queries/sesión). Si subimos, evaluar |
| Soft warning DML, no hard reject | Confiamos en agente + humano review. Si hay incidente, escalar a `booster_query_tool` read-only role |
| Sin caching de tunnel entre invocaciones | Cada call: ~3s setup overhead. Aceptable |
| Solo prod (no dev/staging) | Para dev usar `booster_test_prototype` local |

---

## Cambios futuros (out-of-scope v1)

- `booster_query_tool` read-only role via Terraform (defense in depth si patrón se vuelve frecuente).
- IAM database auth (ADR-013 Capa 2) para audit per-invocador real.
- Wrapper TS si bash script crece >150 LOC.
