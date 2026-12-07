# Frente 10 — Un panel de administración que muestra lo pendiente

**Estado**: aceptada (goal del PO del 2026-12-07; frente 10 de `docs/design/rediseno-2026-11-25/FRENTES.md`).
**Se apoya en**: los indicadores del negocio del Inicio (`.specs/una-sola-verdad-por-dato/`), el aviso por correo de cada solicitud nueva (`.specs/frente4-alta-primer-viaje/` §2), el umbral de anonimato de 1 camión ([ADR-096](../../docs/adr/096-umbral-de-anonimato-unico.md)) y la detección de la fuente de combustible (`.specs/combustible-claro/`). Ninguna spec se reemplaza.
**No toca**: el esquema de la base, el envío de correos, las vistas de BigQuery del Observatorio ni las pantallas donde cada pendiente se resuelve.

## Objetivo

Que quien entra al panel de Booster vea primero lo que espera a alguien de Booster y desde cuándo espera, sin abrir cada pantalla para enterarse. Y que una solicitud de acceso nueva llegue a los administradores sin que nadie tenga que entrar a mirar.

## Entradas

- Las solicitudes de acceso sin responder (`solicitudes_registro`, estado `pendiente_aprobacion`).
- Las invitaciones sin usar que vencen dentro de 7 días: enlaces de alta de solicitudes aprobadas, códigos de activación con vencimiento (`usuarios.activacion_vence_en`) e invitaciones por correo (`invitaciones_correo_cuenta`).
- Los camiones no retirados con equipo Teltonika cuyo análisis de combustible no detecta ninguna fuente, o que todavía no tienen análisis.
- Los equipos que se conectaron al gateway y no están asociados a un vehículo (`dispositivos_pendientes`, estado `pendiente`).
- Las solicitudes «Pedir a Booster» abiertas (`solicitudes_booster`).
- Los desistimientos con causa declarada que Booster no ha resuelto (`resolucion = 'pendiente'`).
- Las desviaciones de combustible guardadas, no descartadas, que Booster no ha resuelto.

## Salidas

1. **`GET /admin/plataforma/pendientes`** (solo personal de Booster, solo lectura): `{ calculado_en, pendientes: [...] }` con una entrada por tipo, siempre las siete y en orden fijo. Cada entrada trae `tipo`, `cantidad`, `desde` (cuándo empezó a esperar el más antiguo, o null) y `vence_en` (solo en las invitaciones: el vencimiento más próximo). Las invitaciones traen además `origen_proximo`, que dice dónde se reenvía la que vence primero.
   - El `desde` de un camión sin lectura es, en este orden: cuándo dejó de enviar combustible, cuándo se asoció su equipo, cuándo se creó el camión.
2. **Sección «Por atender» en el Inicio del panel** (`/app/platform-admin`), arriba de los indicadores del negocio: un contador por tipo, con su antigüedad en palabras («La más antigua espera hace 12 días.», «La próxima vence en 2 días.») y un enlace a la pantalla donde se atiende. Un tipo sin pendientes dice «Ninguna.» y «Al día». La primera línea resume cuánto hay por atender.
3. **La sección se actualiza sola cada minuto** mientras el Inicio está abierto: una solicitud nueva aparece en su contador sin recargar la página.
4. **El aviso de una solicitud nueva** sigue saliendo por correo dentro de la misma petición que guarda la solicitud (frente 4 §2); este frente no cambia el envío y le suma la prueba del plazo.
5. **El Observatorio** dice qué falta cuando una sección no tiene datos: «Falta 1 camión con un viaje entregado en esta región.» El umbral ya es 1 en las vistas, en el API y en la pantalla (frente 1); este frente le suma la prueba de la ruta, que no tenía.

## Criterios de éxito

1. Con una fila sembrada de cada tipo en una base real, `GET /admin/plataforma/pendientes` devuelve las siete entradas con su cantidad y su `desde` (o `vence_en`) exactos; lo que no es pendiente (solicitud aprobada, invitación usada o que vence en más de 7 días, camión retirado o que envía combustible, equipo aprobado, solicitud resuelta, desistimiento acreditado, desviación descartada o resuelta) no cuenta. Prueba de integración `pendientes-panel.integration.test.ts`.
2. La ruta responde 401 sin sesión y 403 a quien no es personal de Booster. Prueba de la ruta.
3. El Inicio del panel muestra los siete contadores, cada uno con su antigüedad y su enlace; con cero dice «Al día». Prueba de componente.
4. Una solicitud enviada por `POST /signup-request` deja el aviso en el buzón de cada administrador antes de que la petición responda, y el tiempo medido entre el envío y el aviso es menor que cinco minutos. Prueba de integración contra una base real.
5. Con el Inicio abierto, una solicitud nueva aparece en el contador en menos de cinco minutos sin recargar. Prueba de componente con reloj simulado.
6. De punta a punta por la interfaz: una persona envía el formulario de Solicitar acceso, el aviso llega al buzón en menos de cinco minutos y el Inicio del panel muestra la solicitud en su contador con su antigüedad. E2E `apps/web/e2e-conductor/panel-pendientes.spec.ts`.
7. `GET /admin/observatorio/:region` entrega un grupo con 1 camión y descarta el que no trae camiones; la pantalla lo muestra y, sin datos, dice cuánto falta. Pruebas de la ruta y de componente.
8. `pnpm run ci` en verde y el E2E del PR en verde.

## Fuera de alcance

- **Reintento del aviso por correo**: si el proveedor de correo falla, el aviso no se reenvía (el envío nunca deshace la solicitud; frente 4 §2). En ese caso la solicitud se ve igual en el contador del Inicio, que se actualiza cada minuto. Guardar el estado del envío para reintentar exige una columna nueva y un trabajo programado; se propone aparte.
- **Etiqueta «Atrasadas»** de la maqueta: depende del plazo de respuesta, que fija el PO y sigue sin fijarse.
- **Invitaciones ya vencidas** sin usar: no cuentan como «por vencer».
- **Equipos Teltonika abre con los camiones sin combustible**: el contador «camiones sin lectura de combustible» lleva a Flota del panel, que ya dice qué envía cada equipo. Reordenar la pantalla Teltonika queda propuesto.
- **El estado real en cada pantalla** («terminada sin viajes», «todavía no se aplican») y la comparación de las trece pantallas con sus maquetas: no se revisaron en este frente.
- **Franja fija al entrar como un usuario**: ya existe (`ImpersonationBanner`).
- **Indicadores del negocio**: ya están en el Inicio (frente 1).
