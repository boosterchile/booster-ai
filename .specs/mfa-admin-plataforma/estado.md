# MFA obligatorio (TOTP) para admins de plataforma: estado

Actualizado: 2026-12-13 · rama `feat/mfa-admin-plataforma`

**Objetivo:** el panel de Booster exige un segundo factor TOTP a sus admins, detrás de un flag apagado por defecto.
**Nivel:** prod con el flag apagado (#1329); Terraform aplicado en staging el 2026-12-14.
**Siguiente paso:** paso 0 del runbook en prod y `terraform apply` del bloque `mfa` en prod, con el flag en `false`.
**Te toca (PO):** enrolar a cada admin en `/app/perfil` y recién ahí encender `mfa_admin_plataforma_obligatorio`.

## Hecho

- api: `MFA_ADMIN_PLATAFORMA_OBLIGATORIO` (Zod, default false); `requirePlatformAdmin` → 403 `mfa_requerido`.
- api: `login-rut` rechaza admins con 403 `admin_plataforma_usa_correo` tras verificar la clave.
- infra: TOTP habilitado en Identity Platform; variable `mfa_admin_plataforma_obligatorio` (default false) → env del api.
- web: enrolamiento TOTP con QR en `/app/perfil` (reemplaza SMS); código TOTP en el login con correo.
- web: 403 `mfa_requerido` lleva a `/app/perfil?mfa=requerido`.
- web: la sección de dos pasos es solo para admins; cambiar o vincular contraseña pide el código si hay TOTP.
- Revisión independiente hecha; hallazgos aplicados (ver decision log de la spec).
- `pnpm run ci` completo: rc=0.
- runbook: `docs/runbooks/mfa-admin-plataforma.md` (orden de activación y recuperación).

## Sin verificar

- `terraform apply` en prod. Staging aplicado por el PO el 2026-12-14 (TOTP habilitado, flag en `false`).
- Enrolamiento y login TOTP contra Identity Platform real (los tests mockean el SDK de Firebase).
- Que el ID token posterior al enrolamiento traiga `sign_in_second_factor` sin volver a entrar.
- Que «Olvidé mi contraseña» le cree contraseña al admin del bootstrap (cuenta sin contraseña).
- Si hoy hay cuentas con factor SMS o PHONE_SMS activo en Identity Platform.

## Fuera de alcance

- MFA para roles de empresa y stakeholders; códigos de recuperación propios.
