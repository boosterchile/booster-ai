# Runbook — verificación en dos pasos (TOTP) para admins de plataforma

Spec: [`.specs/mfa-admin-plataforma/spec.md`](../../.specs/mfa-admin-plataforma/spec.md).

**Decisión del PO (2026-12-16): la verificación en dos pasos es opcional.** El flag queda apagado en
staging y prod; cada admin la activa desde «Mi perfil» si quiere. Los pasos 5 y 6 de abajo quedan
para el día en que el PO decida exigirla.

## Qué protege

Con el flag `MFA_ADMIN_PLATAFORMA_OBLIGATORIO=true` en `apps/api`:

- Toda ruta con `requirePlatformAdmin` (todo `/admin/*` e `/auth/impersonate`) exige que el
  ID token traiga `firebase.sign_in_second_factor`. Si no lo trae → **403 `mfa_requerido`**, y la
  PWA lleva al admin a `/app/platform-admin/perfil?mfa=requerido` para configurar su app autenticadora.
- `POST /auth/login-rut` rechaza a un admin de plataforma (marca `isPlatformAdmin` o correo en
  `BOOSTER_PLATFORM_ADMIN_EMAILS`) con **403 `admin_plataforma_usa_correo`**. La PWA muestra
  «Entra con tu correo».

Con el flag apagado (default) nada cambia para nadie: el admin puede igual configurar su app
autenticadora desde el perfil, y si la tiene, Firebase le pide el código al entrar.

El segundo factor es **TOTP de Identity Platform** (Google Authenticator, Microsoft
Authenticator, 1Password, etc.). El 2FA por SMS que existía (no exigido) se retiró de la PWA.

## Orden de activación (no saltarse pasos)

Encender el flag antes de que cada admin tenga su app autenticadora los deja sin panel.

0. **Antes del apply: factores SMS previos.** La sección anterior del perfil ofrecía 2FA por
   SMS. Una cuenta que lo enroló no puede completar el ingreso en la web nueva (solo pide código
   TOTP), y el bloque `mfa` no declara `enabled_providers`: si PHONE_SMS está activo hoy, el plan
   lo quita. Listar esas cuentas con el Admin SDK (ADC de owner, desde `apps/api`):

   ```bash
   cd apps/api
   node --input-type=module -e "
   import { initializeApp, applicationDefault } from 'firebase-admin/app';
   import { getAuth } from 'firebase-admin/auth';
   initializeApp({ credential: applicationDefault(), projectId: 'booster-ai-494222' });
   let token;
   do {
     const page = await getAuth().listUsers(1000, token);
     for (const u of page.users) {
       const sms = (u.multiFactor?.enrolledFactors ?? []).filter((f) => f.factorId === 'phone');
       if (sms.length > 0) console.log(u.uid, u.email, sms.length);
     }
     token = page.pageToken;
   } while (token);
   "
   ```

   Si aparece alguna, avisarle y quitarle los factores (ver «Recuperación»); después se enrola
   con TOTP. Si no aparece ninguna, seguir.
1. **Auth en Identity Platform.** El bloque `mfa` falla con 400 «MFA can only be enabled in GCIP» si el
   proyecto sigue en Firebase Auth. Comprobar `subtype` (debe ser `IDENTITY_PLATFORM`; `P` es el proyecto):

   ```bash
   curl -s -H "Authorization: Bearer $(gcloud auth application-default print-access-token)" \
     -H "x-goog-user-project: $P" \
     "https://identitytoolkit.googleapis.com/admin/v2/projects/$P/config" | jq '.subtype, .mfa'
   ```

   Si dice `FIREBASE_AUTH`: consola de Google Cloud, proyecto correcto, Identity Platform → «Habilitar
   Identity Platform». No tiene vuelta atrás; los usuarios y la configuración se mantienen. Staging y
   prod quedaron actualizados el 2026-12-14.
2. **Terraform apply con el flag apagado.** Habilita TOTP en `google_identity_platform_config`
   (bloque `mfa`) y agrega `MFA_ADMIN_PLATAFORMA_OBLIGATORIO=false` al env de `booster-ai-api`.
   Seguir [`terraform-apply.md`](terraform-apply.md) (plan a archivo → preflight → apply del plan).
   En el plan deben aparecer solo el cambio del bloque `mfa` en
   `google_identity_platform_config.default` y la variable nueva en `module.service_api`.
   Si aparece algo más, acotar con `-target=google_identity_platform_config.default
   -target=module.service_api`.
3. **Deploy** del api y la web de esta rama (el pipeline normal de release).
4. **Cada admin se enrola** (ver «Cómo se enrola un admin»). Confirmar con cada uno que
   puede entrar con correo + clave + código **antes** de seguir.
5. **Encender el flag:** `terraform apply` con `-var=mfa_admin_plataforma_obligatorio=true`
   (o la línea `mfa_admin_plataforma_obligatorio = true` en el tfvars de producción). Cloud Run
   crea una revisión nueva del api con el flag en `true`.
6. **Verificar:**
   - Un admin enrolado entra con correo + clave + código y abre el panel: 200.
   - El mismo admin, con una sesión vieja sin código (o un custom token), recibe 403
     `mfa_requerido` y la PWA lo lleva al perfil.
   - Un admin que intenta RUT + clave ve «Entra con tu correo».
   - Un usuario normal (transporte, generador, conductor) sigue entrando con RUT + clave.

## Cómo se enrola un admin

0. **Contraseña de correo.** El admin creado por el bootstrap
   (`apps/api/src/services/bootstrap-platform-admin.ts`) no tiene contraseña de Firebase: entra
   con RUT + clave numérica, y con el flag encendido esa vía se cierra. Antes de enrolarse, crea
   su contraseña: `/login?legacy=1` → «Olvidé mi contraseña» → abre el enlace del correo y define
   la contraseña. Comprobar que entra con correo + contraseña en `/login?tipo=booster` antes de
   seguir. (No verificado en staging: confirmar ahí que el enlace llega a una cuenta sin
   contraseña.)
1. **Correo verificado.** Identity Platform no deja enrolar un segundo factor si el correo no
   está verificado. Las cuentas creadas por el bootstrap de admin nacen con
   `emailVerified: false` (`apps/api/src/services/bootstrap-platform-admin.ts`). Si la PWA dice
   «Primero verifica tu correo», usar el botón «Enviar correo de verificación» y abrir el enlace.
2. Entrar con **correo y contraseña** en `/login?tipo=booster`. Una sesión abierta con RUT + clave
   (custom token) no puede enrolar: la PWA pide cerrar sesión y volver a entrar con el correo.
   Google como primer factor también sirve.
3. En la cabecera del panel, **Mi perfil** abre la pantalla del panel; ahí, encender el interruptor de
   **Verificación en dos pasos**. Para desactivarla, apagar el mismo interruptor y confirmar; volver a
   activarla pide escanear un QR nuevo, porque Firebase no permite pausar el factor.
4. Escanear el QR con la app (o copiar la clave a mano) y escribir el código de 6 dígitos →
   «Activar».
5. Si la PWA dice que la sesión es antigua, cerrar sesión, volver a entrar y repetir.

## Cómo entra un admin después

`/login?tipo=booster` → correo + clave → la PWA pide **el código de 6 dígitos de la app** →
entra al panel. Por RUT + clave ya no entra (con el flag encendido).

## Recuperación

### Un admin perdió su teléfono o su app autenticadora

Borrar sus factores con el Admin SDK, desde una máquina con credenciales de owner del proyecto
`booster-ai-494222` (ADC: `gcloud auth application-default login`). Desde `apps/api` del repo
(ya trae `firebase-admin`):

```bash
cd apps/api
node --input-type=module -e "
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
initializeApp({ credential: applicationDefault(), projectId: 'booster-ai-494222' });
const auth = getAuth();
const user = await auth.getUserByEmail(process.argv[1]);
await auth.updateUser(user.uid, { multiFactor: { enrolledFactors: null } });
console.log('Factores borrados para', user.uid);
" correo-del-admin@boosterchile.com
```

Confirmar la identidad del admin por un canal independiente antes de hacerlo. Después, el
admin entra con correo + clave (con el flag encendido verá el aviso del perfil) y se enrola de
nuevo con su app nueva.

### Nadie puede entrar al panel (todos los admins bloqueados)

Apagar el flag: `terraform apply` con `-var=mfa_admin_plataforma_obligatorio=false` y esperar
la revisión nueva del api. El panel vuelve a funcionar sin segundo factor; los admins con app
autenticadora siguen pidiendo el código al entrar. Resolver la causa, reenrolar y volver al
paso 5 del orden de activación.

## Límites conocidos

- Las rutas que emiten custom token (`/auth/activar`, `/auth/driver-activate`) no se bloquean
  para admins: el token que emiten no trae segundo factor, así que `requirePlatformAdmin` igual
  rechaza ese token con `mfa_requerido`.
- Solo `api-client.ts` desvía al perfil ante `mfa_requerido`; un `fetch` directo a una ruta de
  admin mostraría el 403 como error genérico.
- No se exige MFA a usuarios que no son admins de plataforma.
