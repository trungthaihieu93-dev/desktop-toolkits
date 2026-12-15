// Checks WCAG 2.2 contrast for the colour pairs the design system combines, in both themes,
// reading values from src/styles/tokens.css. Exits non-zero if any pair fails.
// Usage: node scripts/design/check-contrast.mjs [--verbose]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const tokensPath = fileURLToPath(new URL("../../src/styles/tokens.css", import.meta.url));
const css = readFileSync(tokensPath, "utf8");

// [foreground token, background token, minimum ratio, what the pair is]
const PAIRS = [
  ["foreground", "background", 4.5, "text on page"],
  ["foreground", "card", 4.5, "text on panel"],
  ["foreground", "sidebar", 4.5, "text on sidebar"],
  ["foreground", "muted", 4.5, "text on quiet fill"],
  ["popover-foreground", "popover", 4.5, "text on overlay"],
  ["muted-foreground", "background", 4.5, "secondary text on page"],
  ["muted-foreground", "card", 4.5, "secondary text on panel"],
  ["muted-foreground", "sidebar", 4.5, "secondary text on sidebar"],
  ["muted-foreground", "muted", 4.5, "secondary text on quiet fill"],
  ["muted-foreground", "popover", 4.5, "secondary text on overlay"],
  ["primary-foreground", "primary", 4.5, "primary button text"],
  ["accent-foreground", "accent", 4.5, "selected item text"],
  ["sidebar-accent-foreground", "sidebar-accent", 4.5, "selected sidebar item text"],
  ["destructive-foreground", "destructive", 4.5, "destructive button text"],
  ["primary", "card", 4.5, "link text on panel"],
  ["destructive", "card", 4.5, "error text on panel"],
  ["warning", "card", 4.5, "warning text on panel"],
  ["success", "card", 4.5, "success text on panel"],
  ["destructive", "popover", 4.5, "error text on overlay"],
  ["input", "card", 3, "control border on panel"],
  ["input", "background", 3, "control border on page"],
  ["ring", "card", 3, "focus ring on panel"],
  ["ring", "background", 3, "focus ring on page"],
  ["ring", "sidebar", 3, "focus ring on sidebar"],
  ["wave", "wave-canvas", 3, "waveform"],
  ["wave-progress", "wave-canvas", 3, "played waveform"],
  ["playhead", "wave-canvas", 3, "playhead"],
  ["marker", "wave-canvas", 3, "marker"],
  ["marker-suggested", "wave-canvas", 3, "suggested marker"],
  ["keyframe", "wave-canvas", 3, "keyframe tick"],
  ["snap-ghost", "wave-canvas", 3, "snapped-cut ghost"],
  ["snap-ghost", "card", 3, "snapped-cut shift chip border"],
  ["video-canvas-foreground", "video-canvas", 4.5, "text on video preview"],
  ["ring", "video-canvas", 3, "focus ring on video preview"],
];

function block(source, startPattern) {
  const start = source.search(startPattern);
  if (start < 0) throw new Error(`No block matching ${startPattern} in ${tokensPath}`);
  let depth = 0;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`Unclosed block ${startPattern}`);
}

function hexVars(text) {
  const vars = {};
  for (const [, name, hex] of text.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    vars[name] = hex;
  }
  return vars;
}

function luminance(hex) {
  const channel = (i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const rootBlock = block(css, /^:root\s*\{/m);
const light = hexVars(rootBlock);
const darkMedia = block(css, /@media\s*\(prefers-color-scheme:\s*dark\)/);
const themes = { light, dark: { ...light, ...hexVars(darkMedia) } };

const verbose = process.argv.includes("--verbose");
let failures = 0;
for (const [theme, vars] of Object.entries(themes)) {
  for (const [fg, bg, min, what] of PAIRS) {
    if (!vars[fg] || !vars[bg]) {
      console.error(`${theme}: missing hex token --${vars[fg] ? bg : fg}`);
      failures++;
      continue;
    }
    const r = ratio(vars[fg], vars[bg]);
    const ok = r >= min;
    if (!ok) failures++;
    if (!ok || verbose) {
      console.log(
        `${theme.padEnd(5)} ${ok ? "ok  " : "FAIL"} ${r.toFixed(2).padStart(5)} >= ${min}  ${what} (--${fg} on --${bg})`,
      );
    }
  }
}
console.log(`${PAIRS.length * 2} pairs checked, ${failures} failed`);
process.exit(failures ? 1 : 0);
