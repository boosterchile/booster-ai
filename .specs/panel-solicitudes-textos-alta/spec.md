# Panel de Solicitudes: textos del alta al día

**Estado**: aceptada (pedido del PO del 2026-12-05, tras probar el alta en prod).
**Se apoya en**: `.specs/alta-cliente-autocontenida/` (§8: `POST /empresas/onboarding-admin` sin sesión de Firebase y sin exigir el correo verificado) y `.specs/frente4-alta-primer-viaje/` §6 (la empresa del alta con enlace nace `activa`). Ninguna spec se reemplaza.
**No toca**: el API (sigue devolviendo `access_link`), el correo al aprobado ni el flujo del alta.

## Objetivo

Que el panel de Solicitudes (`/app/platform-admin/signup-requests`) describa lo que hace hoy el alta. Dos textos quedaron de antes y pueden llevar a un administrador a hacer un paso que no corresponde:

1. Tras aprobar, el bloque «Paso 1 — enlace de acceso (define su contraseña)» dice que hay que enviar primero ese enlace porque «recién después podrá abrir el enlace de alta». Desde `alta-cliente-autocontenida` el enlace de alta no pide sesión ni correo verificado, y el correo al aprobado trae solo ese enlace.
2. «Alta sin cobro de membresía» dice que la empresa «queda pendiente de verificación hasta que la actives». El alta por exención usa el mismo enlace (`admin_provisioned`), así que nace `activa`.

## Entradas

- La respuesta de aprobar (`access_link` opcional) y el formulario del alta por exención, sin cambios.

## Salidas

- El bloque del enlace de acceso se titula «Enlace para definir contraseña (opcional)» y dice: «No hace falta para el alta: con el enlace de arriba la persona crea su empresa, su RUT y su clave de 6 dígitos.» El enlace y su botón «Copiar enlace de acceso» siguen igual.
- «Alta sin cobro de membresía» termina con «La empresa queda activa al completar el alta.»
- El comentario del componente que explicaba el orden de los dos enlaces se corrige.

## Criterios de éxito

1. Con prueba de componente: tras aprobar con `access_link`, el panel muestra «Enlace para definir contraseña (opcional)» y «No hace falta para el alta», y no muestra «Paso 1» ni «Envíale primero».
2. Con prueba de componente: el formulario del alta por exención dice «La empresa queda activa al completar el alta.» y no dice «pendiente de verificación».
3. `pnpm run ci` en verde.

## Fuera de alcance

- Dejar de generar o de mostrar el enlace de contraseña (`access_link`): cambia el API y lo decide el PO.
