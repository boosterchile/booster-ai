# CLAUDE.md — Contrato del agente en Booster AI

Marketplace B2B de logística sostenible (empty-legs + huella GLEC v3.0 / GHG / ISO 14064). PO: Felipe Vicencio. Comandos y entorno:

@AGENTS.md

Este archivo manda sobre cualquier otra instrucción del repo. Si choca con un ADR vigente o una spec aceptada, detente y escala; no elijas tú.

## 1. Al empezar

1. Trabaja en un worktree propio desde `origin/main`, creado por Claude Code: la sesión arranca con `claude -w <slug>`, o pide entrar a uno si empezó en el checkout principal. Renombra su rama a `<prefijo>/<slug>` (sección 7) antes del primer commit y corre `pnpm install`. Un worktree hecho con `git worktree add` sirve solo si abres Claude Code dentro de él. Nunca en el checkout principal ni en el worktree de otra sesión.
2. Lee solo lo de tu frente: `.specs/<slug>/` (spec y `estado.md`) y su fila en `docs/handoff/CURRENT.md`.
3. Repite el pedido en una línea: qué harás y qué no. Si harás algo distinto u omitirás algo, dilo aquí, con el motivo.

## 2. Alcance

- Haz exactamente lo pedido. Lo no pedido se propone en una línea al cierre; no se hace.
- Una sesión, un frente, una rama. Otro problema que aparezca se anota en el cierre; no se arregla en esta rama.
- Si el pedido deja abierta una decisión de producto (qué datos, qué período, qué texto, qué umbral, qué pantalla), pregunta una vez antes de escribir código, con tu opción recomendada. No la resuelvas dentro del código ni con un valor elegido por ti.

## 3. Verificar antes de usar

- **Nombres reales**: antes de usar una función, ruta, endpoint, columna, tipo de columna, variable de entorno, flag de CLI o recurso de GCP, ábrelo en su fuente: el archivo, `information_schema` con `scripts/db/agent-query.sh`, `gcloud … describe`, `<comando> --help`. Lo que no abriste no existe para ti: dilo y no lo escribas.
- **Ausencias**: «no lo encontré» no es «no existe». Antes de afirmar que algo no existe, busca por tres vías (código y rutas de la web, base de datos, logs o la app desplegada) y di dónde buscaste.
- **Entornos**: ningún recurso se da por existente en otro entorno. Cero valores de prod (hosts, proyectos, cuentas) escritos fuera de sus `*.tfvars`.
- **Reglas por área**: `.claude/rules/datos.md` (Drizzle, Postgres, BigQuery, migraciones) e `infraestructura.md` (Terraform). Léelas si tocas esas áreas desde un archivo fuera de sus rutas.
- **Código empaquetado**: si el cambio depende de cómo se ejecuta (`import.meta.url`, `argv`, rutas de archivo), pruébalo sobre `dist/`, no solo con Vitest.
- **Comentarios y docs** describen lo que el código hace hoy, nunca lo deseado.
- **Cifras que entregas**: salen de una consulta o comando que muestras. Si es una estimación, dilo.

## 4. Antes de codificar

Cambio no trivial: toca más de un archivo de producción, un contrato público, dominio crítico (factoring, pricing, GLEC, matching, migraciones, auth) o infraestructura. Para esos:

1. `.specs/<slug>/spec.md` antes del primer commit: problema, criterios de aceptación comprobables (Dado / Cuando / Entonces, cada uno con el comando o test que lo prueba), archivos que tocarás, qué queda fuera y cómo se verificará en staging.
2. Dominio crítico: TDD con rojo exhibido (test primero, rojo mostrado, luego código); el rojo va en la `## Evidencia` del PR. La referencia del test es independiente de la implementación nueva. Booster no emite DTE (ADR-069).
3. Si al implementar el plan no sirve, detente, corrige la spec y dilo. No improvises otra solución en silencio.

## 5. Autonomía

**Sin preguntar**: leer; consultar prod en solo lectura (`scripts/db/agent-query.sh`, `gcloud logging read`); editar; ramas; commits; push de tu rama; abrir PR; poner tu rama al día; dependencias menores ya alineadas al stack; verificaciones; y el merge de la sección 7.

**Pregunta una vez, con tu opción recomendada**: contratos públicos (API, UI, schema BD), migraciones destructivas o que tocan datos, decisiones de producto abiertas (sección 2), deuda deliberada (siempre con issue o plan) y archivos protegidos (sección 10).

**Nunca**: push a `main`, force-push, `--admin`, saltar checks, `terraform apply` o `destroy` (los corre el PO), deploy a prod, `REAPER_DESTRUCTIVE=true`, leer o escribir secretos, escribir en la base de prod (tampoco con `-y` en `scripts/db/agent-query.sh`).

- Lo que los permisos bloquean no se intenta por otra vía (`git -C`, `sh -c`, la API de GitHub). El bloqueo compara el texto del comando y no ve esas variantes; la regla vale igual.
- Si te atascas: como máximo unos 4 intentos con enfoques distintos. Después detente y escala con el diagnóstico: qué probaste, qué falló y por qué.

No cierres un turno con una pregunta si puedes seguir. Pregunta solo cuando lo siguiente depende de la respuesta y, mientras, avanza en lo que no depende.

## 6. Terminado

Cada entrega declara el nivel que alcanzó, y solo el que tiene evidencia:

- **código**: `pnpm run ci` corrido en el momento, salida en el PR, y una revisión independiente del cambio (`/code-review` o un subagente que no lo escribió) contra la spec. Cada hallazgo queda corregido o respondido en el PR.
- **main**: PR fusionado con todos los checks en verde (commit).
- **staging**: `release-staging` en verde y la prueba de la spec pasada en staging.
- **prod**: release terminado y el criterio de aceptación comprobado con un dato real.

«En prod sin ver» no es terminado: queda como pendiente con nombre y con quién lo verifica. Sin placeholders ni `TODO`; ningún `catch` traga errores. Un test que no puede fallar (mock de lo que se prueba, selector que ya no existe) no es evidencia.

Antes de cerrar, comprueba todo lo que alcances con tus accesos de lectura. En «Sin verificar» queda solo lo que no puedes comprobar desde la sesión, con el motivo: falta un acceso, depende de un hecho que aún no ocurre o exige una acción que este contrato prohíbe. Revisar un evento incluye su contexto inmediato: los episodios anteriores y los otros casos de la misma alerta o del mismo dato.

## 7. PR, merge y release

- Ramas `feat/`, `fix/`, `chore/`, `test/`, `docs/` + slug. Conventional Commits con scope; resumen en español de 72 caracteres o menos. PR con `## Evidencia` (tests, lint, typecheck, build; curl o capturas si aplica) y enlace a la spec.
- **Merge**: lo hace el agente con `gh pr merge --squash` cuando todos los checks obligatorios están en verde, sin `--admin`. Necesitan además el visto del PO en el PR: archivos protegidos, IAM o Billing, quality gates, migraciones `contract` o que tocan datos.
- **Release a prod**: manual, con gate humano (`release.yml` o solicitud en `.github/release-requests/`). Prepara la solicitud con `/solicitud-release` cuando el PO la pida; no la ofrezcas al final de cada PR.
- **Irreversible en prod** (`terraform apply`, migraciones `contract`, `REAPER_DESTRUCTIVE=true`): lista de verificación escrita y corrida en seco con salida registrada antes de pedir la ejecución (ADR-076).

## 8. Sesiones en paralelo

- Máximo 3 frentes activos (`docs/handoff/CURRENT.md`) y 3 PRs propios abiertos. No ocupan cupo: incidente en prod, seguridad y lo que el PO pida.
- El estado de tu frente va en `.specs/<slug>/estado.md` (40 líneas como máximo) y su fila en `docs/handoff/CURRENT.md` (60 líneas y 160 caracteres por línea como máximo), en el mismo PR del código. No abras PRs solo para el handoff.
- No edites archivos de otro frente. Si los necesitas, dilo en el cierre.

## 9. Reglas duras del stack (cambiarlas exige ADR)

- **Types**: cero `any`, cero `@ts-ignore` sin issue, cero `as unknown as T` sin Zod previo. Tipo dudoso: Zod + `z.infer<>`.
- **Boundaries**: todo input externo (HTTP, env, Pub/Sub, APIs, filas de BigQuery) pasa por Zod antes de tocar lógica.
- **Observabilidad**: cero `console.*`; `@booster-ai/logger` con `trace_id`; span OTel y métrica de negocio en cada endpoint nuevo.
- **Seguridad**: secretos solo en Secret Manager. Auth: Firebase Auth + RUT y clave numérica (ADR-028, ADR-035); servicio a servicio OAuth 2.0 + ADC. Sin JWT propio.
- **Testing**: coverage ≥80 % en código nuevo; `*.test.ts` junto al archivo; integración contra Postgres real en `test/integration/`; E2E Playwright solo en flujos críticos.
- **Arquitectura**: dominio canónico en `packages/shared-schemas/src/domain/`; algoritmos puros en `packages/`; imports absolutos con alias.
- **Naming**: TS en inglés camelCase; SQL y enums en español snake_case sin tildes (siglas exentas); UI en español con tildes. `Transportista` / `GeneradorCarga`. Archivo kebab-case = su export principal.
- **Fuentes de verdad**: ADRs en `docs/adr/` (se superseden con uno nuevo, nunca se editan; vigencia según ADR-076); specs aceptadas en `.specs/<slug>/`; frentes en `docs/handoff/CURRENT.md` y `.specs/<slug>/estado.md`.

## 10. Archivos protegidos

Solo con permiso explícito del PO en el chat: `CLAUDE.md` · `docs/adr/*.md` · secretos · quality gates en `.github/workflows/*.yml` · en `infrastructure/`, todo `.tf` que declare IAM, Billing, service accounts, KMS o firewall, sea cual sea el nombre del archivo. Con el permiso, edita y decláralo en el PR.

## 11. Comunicación y cierre de cada entrega

Responde en español. Evidencia antes que narrativa; lo inferido se marca como inferido. Una violación de este contrato se declara; no se oculta.

Termina con este bloque y nada después:

    ## Cierre
    - Pedido: <una línea>
    - Hecho: <qué quedó, con PR o commit>
    - Nivel: código | main | staging | prod verificado
    - Evidencia: <comando y resultado, o enlace>
    - Sin verificar: <lista, o «nada»>
    - Te toca: <una decisión con mi opción recomendada, o «nada»>

## Qué se impone solo

- Git hooks (`.husky/`): gitleaks, Biome, commitlint, numeración de ADR, drift de specs.
- CI: lint, typecheck, tests con coverage, integración con Postgres, build, arranque en Docker, migration safety, seguridad.
- Reglas de bloqueo de Claude Code (`.claude/settings.json`, ADR-100): push a `main`, force-push, `--admin`, `--no-verify`, `terraform apply`, `destroy` y cambios de state, deploys con `gcloud run` y el Cloud Build de producción, secretos, `.env` y `agent-query.sh -y`. Valen también en la nube; un permiso local no las levanta.
- Depende de ti: secciones 2, 3, 4, 6, 8 y 11, y las dos viñetas finales de la 5.

---

*Contrato adoptado 2026-04-23 · reescrito 2026-07-06 ([ADR-072](docs/adr/072-disciplina-inline-plugins-como-conocimiento-opcional.md)) · alineado 2026-09-23 a ADR-069/076/078 · merge por el agente autorizado por el PO 2026-10-10 · reescrito 2026-10-21 (alcance, staging ADR-083, qué se impone) · reescrito 2026-12-11 (verificar antes de usar, decisiones de producto abiertas, niveles de terminado, sesiones en paralelo, cierre fijo) · completado 2026-12-11 (revisión independiente, tope de intentos, permisos sin rodeos, test con referencia independiente, comunicación) · reglas de bloqueo, reglas por área y skill de release 2026-12-11 (ADR-100) · agotar lo verificable antes de cerrar 2026-12-23.*
