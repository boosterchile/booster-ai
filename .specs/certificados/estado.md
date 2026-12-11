# Certificados: estado

Actualizado: 2026-12-11 · traspaso desde `docs/handoff/CURRENT.md`

**Objetivo:** certificados con factores versionados y reemisión cuando la distancia no es plausible.
**Nivel:** prod: reemisión cerrada el 2026-11-19; factores versionados desde el 2026-11-20.
**Siguiente paso:** ver un certificado emitido en prod con factores versionados.
**Te toca:** nada.

## Sin verificar

- un certificado emitido en prod con WTW · TTW · WTT y su fuente.

## Detalle (tal cual estaba en `docs/handoff/CURRENT.md` el 2026-12-11)

- **Reemisión por distancia no plausible** (#1031, migración 0087, cerrada el 2026-11-19): cinco certificados en versión 2 firmados con KMS. Observado sin tocar: «—» en la fecha del viaje y una región equivocada en el destino de BOO-KY7G69 (vienen del dato del viaje).
- **Factores versionados** (#877, en prod desde el 2026-11-20): imprime WTW · TTW · WTT con su fuente; sin versión GLEC guardada no se certifica (`version_glec_missing`). **Falta** ver uno emitido en prod.
