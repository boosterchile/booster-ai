# Spec — la activación registra el último ingreso

**Estado**: aceptada (PO, en el chat de la sesión, 2026-12-05)
**Dominio**: auth (TDD con rojo exhibido)

## Problema

`usuarios.ultimo_login_en` se escribe en `POST /auth/login-rut` y en la
activación de conductores, pero no en `POST /auth/activar`. Esa activación
devuelve un custom token: la persona queda con la sesión abierta sin pasar
por `login-rut`. Como Firebase mantiene la sesión abierta en el navegador,
una persona puede usar la plataforma durante semanas con `ultimo_login_en`
vacío, y el panel la muestra como si nunca hubiera entrado.

## Entradas

`POST /auth/activar` con `{ rut, codigo, clave_numerica }` válidos (sin cambios).

## Salidas

- La misma respuesta de hoy (`{ ok, activated, custom_token }`).
- La escritura que activa la cuenta deja además `ultimo_login_en` con la hora
  de la activación, en el mismo `UPDATE`.

## Criterios de éxito

1. Una activación correcta escribe `lastLoginAt` en la fila de la persona.
2. Una activación rechazada (código incorrecto, vencido, cuenta ya activa) no
   escribe nada, igual que hoy.
3. Sin migración ni cambio de contrato: la columna ya existe.

## Fuera de alcance

- Rellenar las cuentas que hoy tienen la columna vacía: quedan así hasta su
  próximo ingreso por RUT y clave.
- Registrar las renovaciones de sesión de Firebase (no pasan por el API).
