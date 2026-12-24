import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { must } from './helpers.ts';
import {
  M3_CSS_TOKEN_MAP,
  M3_DARK,
  M3_LIGHT,
  M3_SURFACE_LADDER,
  cieLightness,
  contrastRatio,
  type M3ColorScheme,
} from '../src/ui/theme.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TOKENS_CSS = readFileSync(resolve(ROOT, 'src/ui/tokens.css'), 'utf8');
const BASE_ELEMENTS_CSS = readFileSync(
  resolve(ROOT, 'node_modules/material/dist/styles/base-elements.css'),
  'utf8',
);

const ALL_SURFACES = [
  'surfaceLowest',
  'surfaceDim',
  'surface',
  'surfaceLow',
  'surfaceContainer',
  'surfaceHigh',
  'surfaceHighest',
  'surfaceBright',
] as const;

const FOREGROUND_ROLES = [
  'onSurface',
  'onSurfaceVariant',
  'primary',
  'secondary',
  'tertiary',
  'success',
  'warning',
  'error',
] as const;

const PAIRED_ROLES: ReadonlyArray<readonly [keyof M3ColorScheme, keyof M3ColorScheme]> = [
  ['onPrimary', 'primary'],
  ['onPrimaryContainer', 'primaryContainer'],
  ['onSecondary', 'secondary'],
  ['onSecondaryContainer', 'secondaryContainer'],
  ['onTertiary', 'tertiary'],
  ['onTertiaryContainer', 'tertiaryContainer'],
  ['onSuccess', 'success'],
  ['onSuccessContainer', 'successContainer'],
  ['onWarning', 'warning'],
  ['onWarningContainer', 'warningContainer'],
  ['onError', 'error'],
  ['onErrorContainer', 'errorContainer'],
  ['inverseOnSurface', 'inverseSurface'],
  ['inversePrimary', 'inverseSurface'],
];

function extractCssVars(cssBlock: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const match of cssBlock.matchAll(
    /(--(?:mtrl-sys-color|dk-color)-[a-z0-9-]+)\s*:\s*([^;]+);/g,
  )) {
    vars.set(must(match[1]), must(match[2]).trim());
  }
  return vars;
}

function extractSelectorBlock(css: string, selectorPattern: RegExp): string {
  const match = selectorPattern.exec(css);
  assert.ok(match, `Expected CSS block matching ${selectorPattern}`);
  return must(match[1]);
}

test('CIE L* surface ladder is strictly monotonic across 6 core steps with valid dim/bright boundaries', () => {
  const lightCore = M3_SURFACE_LADDER.map((role) => ({ role, l: cieLightness(M3_LIGHT[role]) }));
  for (let i = 1; i < lightCore.length; i++) {
    const prev = must(lightCore[i - 1]);
    const curr = must(lightCore[i]);
    assert.ok(
      prev.l > curr.l,
      `Light ladder must strictly descend: ${prev.role} (${prev.l.toFixed(2)}) > ${curr.role} (${curr.l.toFixed(2)})`,
    );
  }
  assert.ok(
    cieLightness(M3_LIGHT.surfaceDim) < cieLightness(M3_LIGHT.surface),
    'Light surfaceDim must be darker than surface',
  );
  assert.ok(
    cieLightness(M3_LIGHT.surface) <= cieLightness(M3_LIGHT.surfaceBright),
    'Light surface must be <= surfaceBright',
  );

  const darkCore = M3_SURFACE_LADDER.map((role) => ({ role, l: cieLightness(M3_DARK[role]) }));
  for (let i = 1; i < darkCore.length; i++) {
    const prev = must(darkCore[i - 1]);
    const curr = must(darkCore[i]);
    assert.ok(
      prev.l < curr.l,
      `Dark ladder must strictly ascend: ${prev.role} (${prev.l.toFixed(2)}) < ${curr.role} (${curr.l.toFixed(2)})`,
    );
  }
  assert.ok(
    cieLightness(M3_DARK.surfaceDim) <= cieLightness(M3_DARK.surface),
    'Dark surfaceDim must be <= surface',
  );
  assert.ok(
    cieLightness(M3_DARK.surface) <= cieLightness(M3_DARK.surfaceBright),
    'Dark surface must be <= surfaceBright',
  );
  assert.ok(
    cieLightness(M3_DARK.surfaceHighest) <= cieLightness(M3_DARK.surfaceBright),
    'Dark surfaceHighest must be <= surfaceBright',
  );
});

test('all 8 foreground roles achieve WCAG 2.1 AA >= 4.5:1 on all 8 surfaces in Light and Dark', () => {
  for (const [mode, scheme] of [
    ['Light', M3_LIGHT],
    ['Dark', M3_DARK],
  ] as const) {
    for (const fg of FOREGROUND_ROLES) {
      for (const bg of ALL_SURFACES) {
        const ratio = contrastRatio(scheme[fg], scheme[bg]);
        assert.ok(
          ratio >= 4.5,
          `${mode} ${fg} (${scheme[fg]}) on ${bg} (${scheme[bg]}) contrast ${ratio.toFixed(2)}:1 < 4.5:1`,
        );
      }
    }
  }
});

test('outline achieves >= 3.0:1 non-text contrast on all 6 core surfaces in Light and Dark', () => {
  for (const [mode, scheme] of [
    ['Light', M3_LIGHT],
    ['Dark', M3_DARK],
  ] as const) {
    for (const surface of M3_SURFACE_LADDER) {
      const ratio = contrastRatio(scheme.outline, scheme[surface]);
      assert.ok(
        ratio >= 3.0,
        `${mode} outline (${scheme.outline}) on ${surface} (${scheme[surface]}) contrast ${ratio.toFixed(2)}:1 < 3.0:1`,
      );
    }
  }
});

test('all 14 paired on* / container / inverse roles achieve WCAG 2.1 AA >= 4.5:1 in Light and Dark', () => {
  for (const [mode, scheme] of [
    ['Light', M3_LIGHT],
    ['Dark', M3_DARK],
  ] as const) {
    for (const [fg, bg] of PAIRED_ROLES) {
      const ratio = contrastRatio(scheme[fg], scheme[bg]);
      assert.ok(
        ratio >= 4.5,
        `${mode} ${fg} (${scheme[fg]}) on ${bg} (${scheme[bg]}) contrast ${ratio.toFixed(2)}:1 < 4.5:1`,
      );
    }
  }
});

test('tokens.css matches M3_LIGHT and M3_DARK hex values verbatim in both modes', () => {
  const lightBlock = extractSelectorBlock(
    TOKENS_CSS,
    /:root,\s*:root\[data-theme-mode=['"]light['"]\]\s*\{([^}]+)\}/,
  );
  const darkBlock = extractSelectorBlock(
    TOKENS_CSS,
    /:root\[data-theme-mode=['"]dark['"]\]\s*\{([^}]+)\}/,
  );

  const lightVars = extractCssVars(lightBlock);
  const darkVars = extractCssVars(darkBlock);

  for (const [key, cssVar] of Object.entries(M3_CSS_TOKEN_MAP) as Array<
    [keyof M3ColorScheme, string]
  >) {
    assert.equal(
      lightVars.get(cssVar)?.toUpperCase(),
      M3_LIGHT[key].toUpperCase(),
      `Light CSS token ${cssVar} must match M3_LIGHT.${key}`,
    );
    assert.equal(
      darkVars.get(cssVar)?.toUpperCase(),
      M3_DARK[key].toUpperCase(),
      `Dark CSS token ${cssVar} must match M3_DARK.${key}`,
    );
  }
});

test('tokens.css overrides 100% of --mtrl-sys-color-* tokens declared in material base-elements.css in both modes', () => {
  const baselineVars = [
    ...new Set([...BASE_ELEMENTS_CSS.matchAll(/--mtrl-sys-color-[a-z0-9-]+/g)].map((m) => m[0])),
  ].sort();
  assert.equal(
    baselineVars.length,
    53,
    `Expected 53 baseline --mtrl-sys-color-* tokens, found ${baselineVars.length}`,
  );

  const lightVars = extractCssVars(
    extractSelectorBlock(
      TOKENS_CSS,
      /:root,\s*:root\[data-theme-mode=['"]light['"]\]\s*\{([^}]+)\}/,
    ),
  );
  const darkVars = extractCssVars(
    extractSelectorBlock(TOKENS_CSS, /:root\[data-theme-mode=['"]dark['"]\]\s*\{([^}]+)\}/),
  );

  const missingLight = baselineVars.filter((v) => !lightVars.has(v));
  const missingDark = baselineVars.filter((v) => !darkVars.has(v));

  assert.deepEqual(
    missingLight,
    [],
    `Light mode missing baseline tokens: ${missingLight.join(', ')}`,
  );
  assert.deepEqual(missingDark, [], `Dark mode missing baseline tokens: ${missingDark.join(', ')}`);
});
