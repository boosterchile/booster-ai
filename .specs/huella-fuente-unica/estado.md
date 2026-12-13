# Estado — huella-fuente-unica

- Rama: `fix/huella-fuente-unica` desde `acea5057`; worktree `../booster-ai-wt/huella-fuente-unica`.
- Spec: `spec.md` (criterios 1 a 5).
- Nivel alcanzado: código (sin push ni PR; los abre la sesión principal).

## Hecho

- Rojo exhibido de los criterios 1 a 5 antes del código.
- Tarjeta de metodología en `components/certificados/MetodologiaHuella.tsx`, con factores del motor.
- `formatoFactorEmision` acepta la unidad del combustible (m³ para GNC).
- Guardián de factores sueltos sobre el AST de todo el código de producción.
- `redondear()` único en el motor; los cuatro helpers duplicados se fueron.
- Revisión independiente (`/code-review`): 8 nits; 7 aplicados, 1 declarado (pruebas en `test/`).

## Pendiente

- PO: aprobar el texto nuevo de la tarjeta (WTW en vez de la cifra vieja y sin «SEC»).
- Staging: la verificación de `spec.md` §6.
