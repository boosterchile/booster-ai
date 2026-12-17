# Spec: mfa-admin-plataforma

- Author: Felipe Vicencio (PO) + agente
- Date: 2026-12-13
- Status: Pedido del PO en el chat el 2026-12-13 («Resolver el tema de seguridad agregar MFA … Tienes mi autorización para realizar lo que sea necesario hasta su total despliegue en producción»). Decisiones de diseño fijadas por quien integra (§10).
- Linked: `.specs/acceso-panel-plataforma/spec.md` (regla única de acceso al panel), `.specs/auth-correo-clave-booster-stakeholder/spec.md` y ADR-093 (el personal Booster entra con correo + clave), ADR-028 (Firebase IdP; Admin Booster = `es_admin_plataforma`), ADR-035 (RUT + clave numérica), runbook `docs/runbooks/mfa-admin-plataforma.md`.

---

## 1. Problema

Un admin de plataforma entra hoy solo con algo que sabe: correo + clave, o RUT + clave numérica de 6 dígitos (`POST /auth/login-rut`, que no distingue `es_admin_plataforma`). Con esa sesión llega a todas las rutas `/admin/*` y puede impersonar a otros usuarios (`POST /auth/impersonate`). No hay segundo factor. El 2FA por SMS que existía en `/app/perfil` era opcional, ninguna ruta lo exigía, y el SMS tiene costo y riesgo de SMS pumping.

## 2. Qué cambia

1. **Segundo factor TOTP** (app autenticadora) con Firebase / Identity Platform (`TotpMultiFactorGenerator`). Reemplaza al SMS en `/app/perfil`; el código SMS se retira.
2. **Flag del api** `MFA_ADMIN_PLATAFORMA_OBLIGATORIO` (Zod, `booleanFlag(false)`), alimentado por la variable de Terraform `mfa_admin_plataforma_obligatorio` (default `false`). Con el flag en `false` nada cambia. Se enciende cuando todos los admins se enrolaron (runbook).
3. Con el flag en `true`:
   - `requirePlatformAdmin` (la única puerta de todas las rutas admin, incluida la impersonación) exige además que el ID token traiga `firebase.sign_in_second_factor`. Sin él: 403 `{ error: 'mfa_requerido', code: 'mfa_requerido' }`.
   - `POST /auth/login-rut` rechaza a quien tiene acceso al panel (misma regla `tieneAccesoPlataforma`) con 403 `{ error: 'admin_plataforma_usa_correo', code: 'admin_plataforma_usa_correo' }`, **después** de verificar la clave, para no revelar qué RUT es de un admin.
4. **Infra**: `google_identity_platform_config.default` habilita el proveedor TOTP (`mfa.state = ENABLED`, `provider_configs { state = ENABLED, totp_provider_config { adjacent_intervals = 5 } }`). Permite enrolar; no obliga a nadie.
5. **Web**:
   - `/app/perfil`, sección «Verificación en dos pasos», solo para admins de plataforma (`me.user.is_platform_admin`): genera el secreto, muestra el QR y la clave para copiar, pide el código de 6 dígitos y completa el enrolamiento. Desde el 2026-12-16 es un interruptor (SC17): encendido mientras haya algún factor enrolado; apagarlo los quita todos.
   - La re-autenticación del perfil (cambiar o vincular contraseña) también pide el código cuando la cuenta tiene app autenticadora.
   - Login con correo (`LoginUniversal`, y el login legado con correo o Google): ante `auth/multi-factor-auth-required` pide el código de la app y completa el ingreso.
   - `api-client`: un 403 `mfa_requerido` lleva a `/app/platform-admin/perfil?mfa=requerido` (desde el 2026-12-16; antes `/app/perfil`), que explica qué hacer.
   - Login RUT: `admin_plataforma_usa_correo` muestra «Tu cuenta es del personal Booster: entra con tu correo y tu clave.» con un enlace a `/login?tipo=booster` (formulario de correo del tipo Booster). Es un enlace y no un cambio de paso porque el efecto de `?tipo=` revierte el tipo elegido.

## 3. Criterios de aceptación

| # | Dado / Cuando / Entonces | Test |
|---|---|---|
| SC1 | Dado el flag en `false`, cuando un admin sin segundo factor llama una ruta admin, entonces pasa como hoy. | `apps/api/src/middleware/require-platform-admin.test.ts` «flag apagado: admin sin segundo factor pasa» |
| SC2 | Dado el flag en `true`, cuando un admin cuyo ID token no trae `firebase.sign_in_second_factor` llama una ruta admin, entonces recibe 403 `mfa_requerido`. | ídem «flag encendido: admin sin segundo factor → 403 mfa_requerido» (y token malformado) |
| SC3 | Dado el flag en `true`, cuando el ID token trae `sign_in_second_factor: 'totp'`, entonces la ruta admin responde como hoy. | ídem «flag encendido: admin con TOTP pasa» |
| SC4 | Dado el flag en `true`, cuando quien llama no es admin, entonces sigue recibiendo 403 `forbidden_platform_admin` (o 401 sin sesión, o 503 con el kill-switch de la ruta), no `mfa_requerido`. | ídem «no admin», «sin sesión», «kill-switch» |
| SC5 | Dado el flag en `true`, cuando un admin (marca activa o correo de la lista de respaldo) entra por `POST /auth/login-rut` con la clave correcta, entonces 403 `admin_plataforma_usa_correo`, sin custom token ni escritura. | `apps/api/test/unit/auth-universal.test.ts` «MFA admin: login-rut» |
| SC6 | Dado el flag en `true`, cuando la clave es incorrecta, entonces 401 `invalid_credentials` como a cualquiera (sin enumerar admins). | ídem |
| SC7 | Dado el flag en `false`, el admin entra por `login-rut` como hoy; dado el flag en `true`, un usuario no admin entra como hoy. | ídem |
| SC8 | `MFA_ADMIN_PLATAFORMA_OBLIGATORIO` vale `false` sin variable (también en production) y `true` solo con `'true'`. | `apps/api/test/unit/config-flags.test.ts` |
| SC9 | La variable de Terraform existe con default `false` y llega como env var al servicio api; Identity Platform habilita TOTP con el esquema del proveedor. | `terraform fmt -check` + `terraform init -backend=false && terraform validate` en `infrastructure/` |
| SC10 | Web: el usuario genera el secreto, ve el QR y la clave, ingresa el código y queda enrolado; los errores (código inválido, correo sin verificar, sesión antigua) se explican en español. | `apps/web/src/lib/two-factor.test.ts`, `apps/web/src/components/profile/TwoFactorSection.test.tsx` |
| SC11 | Web: con `?mfa=requerido` la sección explica que el panel exige el segundo factor; si ya hay factor pero la sesión no lo usó, pide salir y volver a entrar. | `TwoFactorSection.test.tsx` |
| SC12 | Web: un 403 `mfa_requerido` de cualquier llamada lleva a `/app/platform-admin/perfil?mfa=requerido` (hasta el 2026-12-16, `/app/perfil`); otros 403 no. | `apps/web/src/lib/api-client.test.ts`, `apps/web/src/lib/mfa-requerido.test.ts` |
| SC13 | Web: el login con correo pide el código TOTP ante `auth/multi-factor-auth-required` y completa el ingreso; el código incorrecto se avisa. `admin_plataforma_usa_correo` lleva al formulario de correo. | `apps/web/src/components/login/LoginUniversal.test.tsx`, `apps/web/src/routes/login.test.tsx` |
| SC14 | Web: la sección de dos pasos aparece solo para admins de plataforma; cambiar o vincular contraseña con app autenticadora pide el código y sigue. | `apps/web/src/routes/perfil.test.tsx`, `apps/web/src/components/profile/AuthProvidersSection.test.tsx` |
| SC15 | Web: en la cabecera del panel de Booster, el admin de plataforma registrado ve «Mi perfil» hacia `/app/platform-admin/perfil`, tenga o no empresa y sea cual sea su rol en ella; sin registro, sin ser admin o mientras `/me` carga, no aparece. | `apps/web/src/components/admin/PlatformAdminFrame.test.tsx` «Mi perfil (SC15)» |
| SC16 | Web: `/app/platform-admin/perfil` es una pantalla del panel (su marco, regreso al panel, sin exigir empresa) con «Mi perfil»: datos del admin, formas de ingreso y verificación en dos pasos; `?mfa=requerido` le pasa el aviso; sin `/me` dice que no pudo cargar; a quien no es admin no le monta las secciones. | `apps/web/src/routes/platform-admin-perfil.test.tsx` |
| SC17 | Web: la verificación en dos pasos es un interruptor «Activada / Desactivada». Encenderlo abre el QR y la clave (SC10) y queda deshabilitado mientras se configura; cualquier factor enrolado (TOTP o un SMS anterior) lo muestra encendido; apagarlo pide confirmar, avisa que volver a activarla exige un QR nuevo y quita todos los factores; si falla, sigue encendido y dice si quitó una parte. | `apps/web/src/components/profile/TwoFactorSection.test.tsx` «interruptor (SC17)» y «apagar (SC17)» |

## 4. Contratos

- **Nuevo código** 403 `mfa_requerido` en toda ruta que usa `requirePlatformAdmin`, solo con el flag encendido. Cuerpo `{ error, code }`.
- **Nuevo código** 403 `admin_plataforma_usa_correo` en `POST /auth/login-rut`, solo con el flag encendido.
- **Env** `MFA_ADMIN_PLATAFORMA_OBLIGATORIO` (api). **Terraform** `var.mfa_admin_plataforma_obligatorio` (bool, default `false`).
- `/app/perfil` deja de ofrecer 2FA por SMS.

## 5. Archivos

- api: `src/config.ts`, `src/middleware/require-platform-admin.ts` (+ test), `src/routes/auth-universal.ts`, `src/server.ts`, `test/unit/auth-universal.test.ts`, `test/unit/config-flags.test.ts`.
- web: `src/lib/two-factor.ts` (+ test), `src/components/profile/TwoFactorSection.tsx` (+ test), `src/components/profile/AuthProvidersSection.tsx` (+ test), `src/hooks/use-auth.ts`, `src/lib/mfa-requerido.ts` (+ test), `src/routes/perfil.tsx` (+ test), `src/lib/api-client.ts` (+ test), `src/components/login/CodigoSegundoFactor.tsx`, `src/components/login/LoginUniversal.tsx` (+ test), `src/routes/login.tsx` (+ test), `src/components/admin/PlatformAdminFrame.tsx` (+ test), `src/routes/platform-admin-perfil.tsx` (+ test), `src/router.tsx` (+ test), `package.json` (`qrcode.react`).
- infra: `infrastructure/identity-platform.tf`, `infrastructure/variables.tf`, `infrastructure/compute.tf`.
- docs: `docs/runbooks/mfa-admin-plataforma.md`, `docs/runbooks/README.md`.

## 6. Fuera de alcance

- MFA para roles de empresa o stakeholders.
- Bloquear los otros custom tokens que pueden recibir cuentas del personal (`/auth/activar`, `/auth/driver-activate`): esa sesión entra sin segundo factor y, con el flag encendido, `requirePlatformAdmin` igual la rechaza con `mfa_requerido`.
- Códigos de recuperación propios: la recuperación es apagar el flag o borrar el factor con Admin SDK (runbook).
- Encender el flag en algún entorno: lo hace el PO después del enrolamiento.

## 7. Verificación en staging

1. `terraform apply` de staging con el bloque `mfa` → la consola de Identity Platform muestra TOTP habilitado.
2. Deploy con el flag en `false`: un admin entra con correo + clave y ve el panel como hoy.
3. El admin abre «Mi perfil» en la cabecera del panel (`/app/platform-admin/perfil`), enrola TOTP con su app, sale y vuelve a entrar: el login pide el código.
4. Flag en `true` en staging: con TOTP el panel responde 200; una sesión sin segundo factor (`login-rut` de una cuenta no admin, o admin sin enrolar) recibe 403 `mfa_requerido` en `/admin/*` y la web lo lleva a `/app/platform-admin/perfil?mfa=requerido`; `login-rut` de un admin con clave correcta responde 403 `admin_plataforma_usa_correo`.

## 8. Rollout

Orden obligatorio (runbook): 1) `terraform apply` del bloque `mfa` con el flag en `false`; 2) deploy de este código; 3) cada admin se enrola; 4) recién ahí `mfa_admin_plataforma_obligatorio = true` + `terraform apply`. El PO decidió el 2026-12-16 dejarlo opcional: los pasos 1 a 3 están hechos y el 4 no se ejecuta. Rollback: flag en `false` + `terraform apply` (nueva revisión del api, sin redeploy de código).

## 9. Riesgos

- Firebase exige correo verificado para enrolar MFA. Las cuentas del personal invitadas por correo nacen verificadas; la del primer admin (bootstrap) no: la sección ofrece enviar el correo de verificación.
- Un custom token (`signInWithCustomToken`) nunca trae segundo factor: por eso el login RUT de un admin se rechaza con el flag encendido.
- El admin creado por el bootstrap no tiene contraseña de correo (entra por RUT + clave): debe crearla antes de enrolarse (runbook).
- Cuentas con un factor SMS enrolado con la sección anterior no pueden completar el ingreso en la web nueva, y el bloque `mfa` sin `enabled_providers` quita PHONE_SMS si estaba activo: el runbook pide revisarlas y quitarles el factor antes del apply.

## 10. Decision log

- 2026-12-13 — Decisiones fijadas por quien integra, a partir del pedido del PO: TOTP y no SMS (costo y SMS pumping); exigencia detrás de un flag del api en `false` por defecto; `mfa_requerido` en `requirePlatformAdmin`; `login-rut` rechaza a los admins con el flag encendido; TOTP habilitado en Identity Platform con `adjacent_intervals = 5`; runbook con el orden de activación y la recuperación.
- 2026-12-13 — El rechazo de `login-rut` va después de verificar la clave (anti-enumeración, como el resto del endpoint).
- 2026-12-13 — Revisión independiente: la sección de dos pasos queda solo para admins de plataforma; la re-autenticación del perfil maneja el segundo factor; `admin_plataforma_usa_correo` usa una vista con enlace (ver §2); el runbook suma la contraseña del admin del bootstrap y los factores SMS previos.
- 2026-12-16 — El PO no encontró el perfil desde el panel: la cabecera del panel no lo enlazaba (solo el menú de la web de una empresa). Elegió agregar «Mi perfil» a esa cabecera (SC15).
- 2026-12-16 — El PO decidió que la verificación en dos pasos sea opcional: el flag queda apagado y cada admin se enrola si quiere. El código para exigirla queda (SC1 a SC9), sin fecha para encenderlo.
- 2026-12-16 — El PO pidió que el perfil del admin sea una pantalla del panel y no un salto a la web de empresa. «Mi perfil» lleva a `/app/platform-admin/perfil` (SC16), y el 403 `mfa_requerido` también. `/app/perfil` conserva su sección para el admin que llegue por la web de su empresa.
- 2026-12-16 — El PO pidió un selector de encendido y apagado para la verificación en dos pasos. Firebase no permite pausar un factor enrolado: mientras exista, pide el código en cada ingreso, y quitarlo borra la clave. Guardar la clave en Booster para reactivarla sin QR debilitaría la cuenta, así que se descarta. El PO eligió el interruptor sabiendo que encenderlo de nuevo pide un QR nuevo (SC17).
