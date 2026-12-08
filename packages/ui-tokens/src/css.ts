/**
 * Codegen TS → CSS. Fuente ÚNICA de verdad del theme de Tailwind (D1 H3).
 *
 * Antes los tokens vivían duplicados: objetos TS acá + un bloque `@theme`
 * re-declarado a mano en `apps/web/src/styles.css`. Ahora `apps/web` importa el
 * CSS GENERADO por esta función (`theme.css`), y un drift-guard en CI falla si
 * el committeado no coincide con regenerar. Editar un token = editar el TS.
 *
 * Emite:
 *   1. `@theme` con los tokens FIJOS (primary, neutrales cálidos, urgency ámbar,
 *      semánticos, fuentes, radius, shadow) — los mismos valores/escala que
 *      consumía `apps/web`, sin regresión.
 *   2. El acento CUSTOMIZABLE como variables indirectas
 *      (`--color-accent-N: var(--accent-N)`) + un bloque por preset
 *      (`[data-accent="..."]`). Cambiar `data-accent` en runtime re-tematiza en
 *      vivo (D-5), sin rebuild. Solo el acento cambia; la base queda fija.
 */

import { type AccentPresetKey, OPERATOR_DEFAULT, allAccentPresets } from './accent-presets.js';
import { colors } from './colors.js';
import {
  COLOR_CONDUCTOR_KEYS,
  LETRA_CONDUCTOR_KEYS,
  contrasteAltoNeutral,
  letraConductor,
  rampaDeColorConductor,
} from './conductor-personalizacion.js';
import { radius } from './radius.js';
import {
  DENSITY_DEFAULT,
  DENSITY_KEYS,
  REGISTER_DEFAULT,
  REGISTER_KEYS,
  densityScales,
  registerScales,
} from './register.js';
import { shadow } from './shadow.js';
import { fontFamily } from './typography.js';

const ACCENT_STOPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900] as const;

/** Escala de shadow/radius que `apps/web` sobrescribe (no tocar las built-in
 * de Tailwind fuera de este set → evita regresión en rounded-2xl/shadow-2xl). */
const RADIUS_KEYS = ['xs', 'sm', 'md', 'lg', 'xl'] as const;
const SHADOW_KEYS = ['xs', 'sm', 'md', 'lg', 'xl'] as const;

function fontStack(names: readonly string[]): string {
  return names.map((n) => (/\s/.test(n) ? `"${n}"` : n)).join(', ');
}

function colorVars(name: string, ramp: Record<string | number, string>): string[] {
  return Object.entries(ramp).map(([stop, hex]) => `  --color-${name}-${stop}: ${hex};`);
}

/** Bloque `@theme` + presets de acento. Determinista (mismo input → mismo output). */
export function renderThemeCss(): string {
  const lines: string[] = [];
  lines.push('/* GENERADO por @booster-ai/ui-tokens/css.ts — NO editar a mano.');
  lines.push(
    ' * Fuente: packages/ui-tokens/src/. Regenerar: pnpm --filter @booster-ai/ui-tokens gen:css',
  );
  lines.push(' * El drift-guard de CI falla si este archivo no coincide con regenerar. */');
  lines.push('@theme {');

  lines.push('  /* Primary — verde Booster (marca / ambiental) */');
  lines.push(...colorVars('primary', colors.primary));
  lines.push('  /* Neutrales cálidos (base fija) */');
  lines.push(...colorVars('neutral', colors.neutral));
  lines.push('  /* Urgency ámbar (offers expiran, tracking en vivo) */');
  lines.push(...colorVars('urgency', colors.urgency));
  lines.push('  /* Semánticos */');
  lines.push(...colorVars('success', colors.success));
  lines.push(...colorVars('warning', colors.warning));
  lines.push(...colorVars('danger', colors.danger));
  lines.push(...colorVars('info', colors.info));

  lines.push('  /* Acento CUSTOMIZABLE (registro producto) — indirecto para theming');
  lines.push('     en runtime; el valor real lo fija el bloque [data-accent] activo. */');
  for (const stop of ACCENT_STOPS) {
    lines.push(`  --color-accent-${stop}: var(--accent-${stop});`);
  }

  lines.push('  /* Tipografía */');
  lines.push(`  --font-sans: ${fontStack(fontFamily.sans)};`);
  lines.push(`  --font-mono: ${fontStack(fontFamily.mono)};`);

  lines.push('  /* Radius (solo el set que Booster sobrescribe) */');
  for (const k of RADIUS_KEYS) {
    lines.push(`  --radius-${k}: ${radius[k]};`);
  }

  lines.push('  /* Shadow (solo el set que Booster sobrescribe) */');
  for (const k of SHADOW_KEYS) {
    lines.push(`  --shadow-${k}: ${shadow[k]};`);
  }

  lines.push('}');
  lines.push('');

  // Presets de acento (13: operador 6 + conductor LED 7). El default operador
  // (Índigo) se ancla también en :root para que sin `data-accent` haya acento.
  // El hook fija el data-accent correcto por rol en el boot (conductor → Azul
  // LED). Cada rol solo ve su paleta; los bloques CSS de ambas coexisten.
  const keys = Object.keys(allAccentPresets) as AccentPresetKey[];
  for (const key of keys) {
    const ramp = allAccentPresets[key];
    const selector =
      key === OPERATOR_DEFAULT ? `:root,\n[data-accent='${key}']` : `[data-accent='${key}']`;
    lines.push(`${selector} {`);
    for (const stop of ACCENT_STOPS) {
      lines.push(`  --accent-${stop}: ${ramp[stop]};`);
    }
    lines.push('}');
  }
  lines.push('');

  // Registro/densidad — dimensiones CSS-driven (DESIGN.md §4.2), mismos
  // componentes base configurados distinto. Cada [data-register] inlinea su
  // base literal en el calc y deja --density-scale como la única var cruzada;
  // --touch-min es piso de a11y (no lo escala la densidad). El default operador
  // se ancla en :root para que sin data-register haya escala. RegisterProvider
  // co-loca data-register + data-density en el mismo ancestro (invariante del
  // calc). Cambiar el atributo re-cascadea en runtime, sin rebuild.
  for (const key of REGISTER_KEYS) {
    const s = registerScales[key];
    const selector =
      key === REGISTER_DEFAULT ? `:root,\n[data-register='${key}']` : `[data-register='${key}']`;
    lines.push(`${selector} {`);
    lines.push(`  --touch-min: ${s.touchMin};`);
    lines.push(`  --pad-y: calc(${s.padY} * var(--density-scale));`);
    lines.push(`  --pad-x: calc(${s.padX} * var(--density-scale));`);
    lines.push(`  --gap: calc(${s.gap} * var(--density-scale));`);
    lines.push('}');
  }
  for (const key of DENSITY_KEYS) {
    const selector =
      key === DENSITY_DEFAULT ? `:root,\n[data-density='${key}']` : `[data-density='${key}']`;
    lines.push(`${selector} {`);
    lines.push(`  --density-scale: ${densityScales[key]};`);
    lines.push('}');
  }
  lines.push('');

  // Personalización del conductor (DESIGN.md §6; rediseño, frente 9). Los
  // atributos van en <html> solo mientras una pantalla del conductor está
  // montada. `html[...]` gana en especificidad al `:root` del theme.
  for (const key of LETRA_CONDUCTOR_KEYS) {
    if (letraConductor[key] === '100%') {
      continue;
    }
    lines.push(`html[data-letra-conductor='${key}'] {`);
    lines.push(`  font-size: ${letraConductor[key]};`);
    lines.push('}');
  }
  for (const key of COLOR_CONDUCTOR_KEYS) {
    if (key === 'booster') {
      continue;
    }
    const ramp = rampaDeColorConductor(key);
    lines.push(`html[data-color-conductor='${key}'] {`);
    for (const stop of ACCENT_STOPS) {
      lines.push(`  --color-primary-${stop}: ${ramp[stop]};`);
    }
    // La rampa de acento llega hasta 900; el 950 de marca toma su tono más oscuro.
    lines.push(`  --color-primary-950: ${ramp[900]};`);
    lines.push('}');
  }
  lines.push("html[data-contraste-conductor='alto'] {");
  for (const [de, a] of Object.entries(contrasteAltoNeutral)) {
    lines.push(`  --color-neutral-${de}: ${colors.neutral[a]};`);
  }
  lines.push('}');
  lines.push('');

  return lines.join('\n');
}
