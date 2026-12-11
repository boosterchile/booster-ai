# Rediseño, frente 9: el conductor: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** las pantallas del conductor del rediseño, sin nombrar la activación por voz mientras esté apagada.
**Nivel:** main; desplegado en prod el 2026-12-08 (`76611ed9`), sin ver con una cuenta de conductor.
**Siguiente paso:** ver las pantallas en un teléfono con sesión de conductor en prod.
**Te toca:** nada.

## Sin verificar

- «Tu manejo en este viaje» con un mensaje real.
- las pantallas en un teléfono con sesión de conductor en prod.

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

En `main` desde el 2026-12-07 (#1286, #1287, #1288) y **en prod desde el 2026-12-08 13:30 con `76611ed9`** (solicitud `2026-12-07-frente9-conductor.md`, #1289; goal del PO; `.specs/frente9-conductor/`). Solo web; sin migraciones, variables ni cambios en el API.

- **Voz honesta**: con `wake_word_voice_activated` apagada (así está en prod) ninguna pantalla del conductor nombra «Oye Booster». El viaje muestra un micrófono «Toca y dilo con la voz»; los comandos abren la misma confirmación que su botón, nunca confirman solos.
- **Inicio**: saludo primero (cambia con la fase), enseguida el viaje o el estado vacío, aviso de seguridad al pie. Sin viajes: «Antes de salir».
- **«Tu Booster»** (`/app/conductor/configuracion`): letra, color (verde Booster o seis de `conductorPresets`), contraste alto y voz. Vive en `localStorage` (`booster:conductor:preferencias`) y se aplica como atributos de `<html>` solo con una pantalla del conductor montada.
- **Avisos de un toque**: «Voy con demora» y «Falla mecánica» en ruta; incidente de cinco motivos y enlace al 133. **«Tu manejo en este viaje»** usa `GET /assignments/:id/coaching`; sin mensaje, no se muestra.
- **Hecho cuando**: E2E `conductor-voz-honesta.spec.ts` (sin la frase, saludo primero, la letra se conserva al volver a entrar).
- **Fuera**: preferencias en la cuenta, documentos del conductor y del camión, «Avisar a mi oficina», motivo por voz, modo una mano y encender la activación por voz.
- **Falta ver**: «Tu manejo en este viaje» con un mensaje real, y las pantallas en un teléfono con sesión de conductor en prod.
