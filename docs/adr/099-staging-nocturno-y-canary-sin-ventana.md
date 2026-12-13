# ADR-099 — Staging despliega de noche, por solicitud de release y a mano, con canary sin ventana

**Estado**: Vigente
**Fecha**: 2026-12-13
**Decider**: Felipe Vicencio (Product Owner). Decisión en el chat del 2026-12-13, sobre tres opciones de recorte de costo de staging (no desplegar en cambios de solo docs, quitar la espera de 30 min del canary en staging, desplegar staging una vez por noche): «El 3 y el 2» y luego «Todos». Agregó que staging debe poder seguir desplegándose a mano y que prod no cambia.
**Supersede parcialmente a**: [ADR-083](./083-staging-gemelo-y-extraccion-con-shadow.md), solo en cuándo despliega staging: la viñeta «Deploy» de §1 («despliega a staging en cada push a `main`») y, en §Consecuencias, «cada push a `main` pasa por staging antes del deploy manual a prod». Sigue vigente todo lo demás de ADR-083, incluido que staging se despliega con la misma `cloudbuild.production.yaml`.
**Related**: [ADR-052](./052-signup-migration-admin-sdk-gate.md) (canary de 30 min en prod, sin cambios), [ADR-076](./076-gobernanza-operador-unico.md), `.specs/costos-diciembre/spec.md`, `docs/audits/costos-2026-12.md`

---

## Contexto

Según la facturación que entregó el PO para los días 1 a 12 de diciembre, staging subió de ~CLP 10.497 a ~CLP 242.427 y su Cloud Build de CLP 7.795 a CLP 110.942; prod quedó casi plano. Cloud Build es casi la mitad del costo de staging. `release-staging.yml` desplegaba cada push a `main` (141 commits en esos 12 días) y cada build pasaba unos 30 min en `canary-sleep` en el worker pool privado.

## Decisión

1. **Cuándo despliega staging** (`.github/workflows/release-staging.yml`):

   | Disparo | Qué hace |
   |---|---|
   | `schedule`, una vez por noche (06:30 UTC) | Despliega la punta de `main`, salvo que ya esté en staging o que desde el último deploy exitoso solo haya cambiado documentación |
   | `push` a `main` que toca `.github/release-requests/**` | Despliega siempre que agregue o modifique una solicitud, con el mismo cálculo que `release-on-request.yml`, que sigue exigiendo el E2E de staging sobre ese commit. Un push que solo borra o renombra solicitudes no despliega |
   | `workflow_dispatch` | Sin `forzar`, la misma regla que la noche; con `forzar`, despliega siempre |

   Documentación es una lista nueva, que no existía en main: `docs/**`, `.specs/**`, `**/*.md`, `playbooks/**`, `references/**` y `audit-outputs/**`. Una solicitud de release no es documentación.

2. **Quién decide**: un job barato (runner de GitHub, sin GCP) lee con la API de Actions las corridas anteriores del workflow, ordenadas por última actualización (relanzar una corrida vieja la deja encima), y toma el último intento en que el job de deploy corrió. Si no terminó en `success`, despliega: staging puede haber quedado a medias. Si terminó bien, compara su commit con la punta usando git. Ante cualquier duda (sin historial, API caída, git que falla, commit que no es ancestro) despliega. El motivo queda en el resumen del run (`scripts/deploy/decidir_deploy_staging.py`).

3. **Canary de staging sin ventana**: staging pasa `_CANARY_WINDOW_SECONDS=0`. La sonda manda sus GET de salud a la revisión nueva de una vez, sin repartirlos en 30 min, y `canary-verify` aplica el mismo gate que prod antes de promover. Prod no pasa la sustitución: queda en 1800 s, y `scripts/deploy/validar_ventana_canary.sh` rechaza la ventana 0 en el proyecto de prod y cualquier valor distinto de 1800 y 0.

## Consecuencias

**Positivas.** A lo más un build de staging por noche más uno por solicitud de release, y cada uno unos 30 min más corto. El cálculo del ahorro está en `docs/audits/costos-2026-12.md`.

**Negativas.**
- Un merge con código llega a staging esa noche o con la siguiente solicitud de release, no minutos después. Para verlo antes: «Deploy staging» a mano.
- Un run que no despliega termina en verde y dispara igual el E2E de staging, con el título del commit de la punta. Ese E2E prueba staging tal como está: el mismo código, porque desde el último deploy solo cambió documentación o nada.
- El canary de staging ya no observa el tráfico durante 30 min: solo la sonda. Prod sigue igual.
- `deploy-staging` sigue con una sola corrida pendiente por grupo de concurrencia: si una corrida de solicitud espera y llega otra, GitHub cancela la que espera. Pasaba también antes, con cada push a `main`; ahora hay muchas menos corridas.

## Validación

- [x] `python3 -m unittest discover -s scripts/deploy -p '*_test.py'` cubre la decisión, la validación de la ventana y la sonda sin ventana.
- [ ] Primera noche tras el merge: el resumen del run dice si desplegó y por qué.
- [ ] Primera solicitud de release tras el merge: staging despliega, el E2E corre sobre ese commit y `release-on-request.yml` llega al gate de prod.
