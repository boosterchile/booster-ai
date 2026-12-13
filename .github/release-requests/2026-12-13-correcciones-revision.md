# Release request — despliegue endurecido, MFA de admins, huella y combustible v12

**Fecha**: 2026-12-13 · America/Santiago
**Pedido**: el PO, el 2026-12-13 («Tienes mi autorización para realizar lo que sea necesario hasta su total despliegue en producción»), sobre las cuatro correcciones de la revisión del repo. Lleva también lo que esperaba en `main` desde el release anterior (#1311 y #1315), porque el pedido es dejar todo en producción.

## Qué entra

Desde el último release (`84ae6b96`, Release on request 48434586342, 2026-12-09 22:19, solicitud #1309) hasta la punta de `main` al fusionar esta solicitud:

- #1311 (`092fb57d`): web. El panel y el informe distinguen las desviaciones marcadas.
- #1315 (`9f418bb3`): fuel-deviation. Un ciclo de calibración parte con las primeras lecturas bajo 95 %. **Análisis versión 12.**
- #1327 (`c8f9969a`): el canary de prod se promueve por nombre de revisión (`scripts/deploy/promote_canary_revision.sh`) y el código fuente de Cloud Build va a `gs://<proyecto>_cloudbuild/source`. El resto de #1327 es Terraform (WIF, permisos del deployer, clave de Postgres fuera del state) y **no se aplica con este release**: es un `terraform apply` aparte, según `docs/runbooks/despliegue-endurecido.md`.
- #1328 (`a4b57cb2`): solo CI de staging (nocturno, sin docs, canary sin espera en staging). `scripts/deploy/validar_ventana_canary.sh` rechaza en prod cualquier ventana distinta de 1800 s: prod no cambia.
- #1329 (`fb12e7ae`): MFA TOTP para admins de plataforma, **con el flag `MFA_ADMIN_PLATAFORMA_OBLIGATORIO` apagado**. La web ofrece configurar la app autenticadora en Perfil y retira el 2FA por SMS. `login-rut` sigue igual mientras el flag esté apagado.
- #1330 (`c44a6b21`): web y carbon-calculator. La tarjeta «Cómo calculamos la huella de carbono» toma los factores del motor (diésel 3,24 kg CO₂e/L del pozo a la rueda, ejemplo 140 L × 3,24 = 453,6 kg). Una prueba impide factores sueltos fuera del motor.
- CI y pruebas: #1314, #1318, #1319. Documentación: #1294, #1310, #1312, #1313, #1317, #1320, #1321, #1325, #1326 y esta solicitud.

**Sin migraciones.** `git diff 84ae6b96..origin/main -- apps/api/drizzle` no devuelve nada. Los cambios en `infrastructure/` no se aplican con el release. La variable nueva del api (`MFA_ADMIN_PLATAFORMA_OBLIGATORIO`) vale `false` si no existe.

## Antes de aprobar

Paso 0 del runbook `docs/runbooks/mfa-admin-plataforma.md`: listar las cuentas con 2FA por SMS y quitarles ese factor. La web nueva solo pide código de app autenticadora, así que una cuenta con SMS enrolado no puede entrar hasta que se le quite. Si no hay ninguna, no hay nada que hacer.

## Qué mirar tras el deploy

- Los 8 servicios en la imagen del commit, al 100 % y en su última revisión; `/health` y `/ready` en 200; ningún ERROR nuevo en el api.
- El canary se promovió por nombre: en el log de Cloud Build, el paso de promoción nombra la revisión nueva y el tráfico queda 100 % en ella.
- Combustible v12: hasta la corrida siguiente de `analisis-combustible` (minuto 7 de cada hora) los análisis v11 cuentan como ausentes; en ese rato la ficha no muestra el estado de combustible y el informe responde 409. La corrida siguiente debe terminar en 200, sin fallidos y con los análisis en versión 12.
- `/app/certificados` muestra la tarjeta de metodología con 3,24 kg CO₂e/L y el ejemplo de 453,6 kg.
- Perfil de un admin de plataforma: «Configurar app autenticadora» aparece; el ingreso de un admin sin factores sigue igual.

## Sin comprobar antes del release

- El enrolamiento TOTP contra Identity Platform real: en staging el bloque `mfa` de Terraform no está aplicado. Mientras no se aplique, enrolar puede fallar; no afecta el ingreso con el flag apagado.
- Si alguna cuenta de prod tiene 2FA por SMS (paso 0, arriba).

## Si hay que deshacer

No escribe nada nuevo en la base salvo los análisis v12, que el Scheduler recalcula. Volver a `84ae6b96` lo deshace; los análisis vuelven a v11 en la corrida siguiente.

## Para que no venza

Desde #1318 un merge posterior en `main` no anula la solicitud: el release despliega el commit de esta solicitud, siempre que contenga al último desplegado en prod.

## Gate

Este archivo dispara `Release on request` y `Deploy staging` sobre el mismo commit. El release espera el E2E de staging verde y después la aprobación humana del Environment **production** (ADR-076).
