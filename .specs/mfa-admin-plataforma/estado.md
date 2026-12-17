# MFA (TOTP) para admins de plataforma: estado

Actualizado: 2026-12-17

**Objetivo:** segundo factor TOTP para los admins del panel; opcional, y exigible con un flag apagado por defecto.
**Nivel:** prod (#1329); TOTP habilitado el 2026-12-14. Flag en `false` en el api de prod (leído por el PO con gcloud el 12-16 22:02).
**Decisión del PO (2026-12-16):** opcional. El flag `mfa_admin_plataforma_obligatorio` queda apagado.
**Siguiente paso:** release del interruptor de dos pasos (SC17); después, cada admin lo enciende si quiere.
**Te toca (PO):** aprobar el release del interruptor. Para exigirlo algún día: runbook, pasos 4 a 6.

## Hecho

- api: `MFA_ADMIN_PLATAFORMA_OBLIGATORIO` (Zod, default false); `requirePlatformAdmin` → 403 `mfa_requerido`.
- api: `login-rut` rechaza admins con 403 `admin_plataforma_usa_correo` tras verificar la clave.
- infra: TOTP habilitado en Identity Platform; variable `mfa_admin_plataforma_obligatorio` (default false) → env del api.
- web: enrolamiento TOTP con QR en `/app/perfil` (reemplaza SMS); código TOTP en el login con correo.
- web: 403 `mfa_requerido` lleva a `/app/platform-admin/perfil?mfa=requerido` (antes `/app/perfil`).
- web: la sección de dos pasos es solo para admins; cambiar o vincular contraseña pide el código si hay TOTP.
- Revisión independiente hecha; hallazgos aplicados (ver decision log de la spec).
- `pnpm run ci` completo: rc=0.
- web: «Mi perfil» en la cabecera del panel abre una pantalla del panel con datos y dos pasos (SC15-16; en prod desde el 2026-12-16 20:59, solicitud #1348).
- web: la verificación en dos pasos es un interruptor; apagarlo confirma y avisa que reactivarla pide QR nuevo (SC17, 2026-12-16; en main, sin release).
- runbook: `docs/runbooks/mfa-admin-plataforma.md` (orden de activación y recuperación).

## Aplicado (2026-12-14)

- Paso 0 en prod: ninguna cuenta con factor SMS.
- Prod exigió actualizar el Auth a Identity Platform (el apply dio 400 «MFA can only be enabled in GCIP»). El PO lo
  actualizó en la consola y aplicó solo `google_identity_platform_config.default`: `subtype` `IDENTITY_PLATFORM`,
  MFA `ENABLED`, TOTP con `adjacentIntervals` 5. Staging ya estaba actualizado.

## Sin verificar

- Enrolamiento y login TOTP contra Identity Platform real (los tests mockean el SDK de Firebase).
- Que el ID token posterior al enrolamiento traiga `sign_in_second_factor` sin volver a entrar.
- Que «Olvidé mi contraseña» le cree contraseña al admin del bootstrap (cuenta sin contraseña).

## Fuera de alcance

- MFA para roles de empresa y stakeholders; códigos de recuperación propios.
